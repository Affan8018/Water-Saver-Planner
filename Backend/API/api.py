from datetime import datetime
import openmeteo_requests
import requests_cache
from retry_requests import retry
import json

import requests
from decouple import config

url = "https://api.open-meteo.com/v1/forecast"
cache_session = requests_cache.CachedSession('.cache', expire_after = 3600)
retry_session = retry(cache_session, retries = 5, backoff_factor = 0.2)
openmeteo_client = openmeteo_requests.Client(session = retry_session)

GROQ_KEY = config("GROQ_API_KEY", default="")
GEMINI_KEY = config("GEMINI_API_KEY", default="")
GROQ_MODEL = config("GROQ_MODEL", default="openai/gpt-oss-20b")
GEMINI_MODEL = config("GEMINI_MODEL", default="gemini-3.8-flash")

def get_rain(latitude, longitude):
    # API configuration
    params = {
        "latitude": latitude,
        "longitude": longitude,
        "daily": [
            "et0_fao_evapotranspiration", 
            "precipitation_sum", 
            "precipitation_probability_max", 
            "temperature_2m_max", 
            "temperature_2m_min"
        ],
        "past_days": 5,
    }
    
    responses = openmeteo_client.weather_api(url, params = params)
    response = responses[0]

    daily = response.Daily()
    start_epoch = daily.Time()
    end_epoch = daily.TimeEnd()
    interval_seconds = daily.Interval()

    dates = []
    current_epoch = start_epoch
    while current_epoch < end_epoch:
        date_str = datetime.utcfromtimestamp(current_epoch).strftime('%Y-%m-%d')
        dates.append(date_str)
        current_epoch += interval_seconds

    # Construct and return the dictionary
    daily_data = {
        "date": dates,
        "et0_fao_evapotranspiration": daily.Variables(0).ValuesAsNumpy().tolist(),
        "precipitation_sum": daily.Variables(1).ValuesAsNumpy().tolist(),
        "precipitation_probability_max": daily.Variables(2).ValuesAsNumpy().tolist(),
        "temperature_2m_max": daily.Variables(3).ValuesAsNumpy().tolist(),
        "temperature_2m_min": daily.Variables(4).ValuesAsNumpy().tolist()
    }
    
    return daily_data


def _parse_json(text):
    """Parse JSON even if the model wrapped it in fences or added extra text."""
    text = (text or "").strip()
    try:
        return json.loads(text)
    except Exception:
        pass
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        raise ValueError("no JSON object in model output")
    return json.loads(text[start:end + 1])


def call_llm(prompt):
    """Returns (parsed_json_or_None, info). info says which provider worked or why none did."""
    system = "You are an agricultural water advisor for Karnataka farmers. Reply with JSON only."
    errors = []
    if not GROQ_KEY and not GEMINI_KEY:
        errors.append("No GROQ_API_KEY or GEMINI_API_KEY found (check your .env file)")
    if GROQ_KEY:
        # try strict JSON mode first; if Groq rejects the output, retry in plain mode and parse ourselves
        for json_mode in (True, False):
            r = None
            try:
                body = {
                    "model": GROQ_MODEL,
                    "temperature": 0.2,
                    "max_tokens": 4000,  # reasoning models spend tokens thinking before the answer
                    "messages": [
                        {"role": "system", "content": system},
                        {"role": "user", "content": prompt},
                    ],
                }
                if "gpt-oss" in GROQ_MODEL:
                    body["reasoning_effort"] = "low"  # keeps thinking short so the JSON answer isn't cut off
                if json_mode:
                    body["response_format"] = {"type": "json_object"}
                r = requests.post(
                    "https://api.groq.com/openai/v1/chat/completions",
                    headers={"Authorization": f"Bearer {GROQ_KEY}"},
                    json=body,
                    timeout=30,
                )
                r.raise_for_status()
                data = _parse_json(r.json()["choices"][0]["message"]["content"])
                return data, {"ok": True, "provider": "groq", "error": None}
            except Exception as e:
                detail = r.text[:200] if r is not None else ""
                errors.append(f"groq({'json' if json_mode else 'plain'}): {e} {detail}")
                print("Groq failed:", errors[-1])
    if GEMINI_KEY:
        r = None
        try:
            r = requests.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent",
                params={"key": GEMINI_KEY},
                json={
                    "contents": [{"parts": [{"text": system + "\n\n" + prompt}]}],
                    "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
                },
                timeout=30,
            )
            r.raise_for_status()
            text = r.json()["candidates"][0]["content"]["parts"][0]["text"]
            return _parse_json(text), {"ok": True, "provider": "gemini", "error": None}
        except Exception as e:
            body = r.text[:200] if r is not None else ""
            errors.append(f"gemini: {e} {body}")
            print("Gemini failed:", errors[-1])
    return None, {"ok": False, "provider": None, "error": " | ".join(errors)}


def build_prompt(ctx):
    return f"""Farmer input: {json.dumps(ctx['input'])}
Rain/weather summary: {json.dumps(ctx['rain'])}
Water the farmer must supply from own sources this season (m3, after normal rain): {ctx['need_m3']}; farmer's water reserve (m3): {ctx['reserve_m3']}
Farmer budget (INR, total): {ctx['budget_inr']}
Candidate methods (ONLY use these ids; total_cost_inr is for this farmer's land): {json.dumps(ctx['candidates'])}

Pick the best methods for this farmer and rank them by priority (max 5).
Respect the budget: prefer methods that fit within it, and put cheap, high-saving ones first.
Consider the rain forecast (e.g. skip irrigation scheduling urgency if rain is coming,
favour pond/runoff harvesting if heavy rain is expected, favour mulching if ET0 is high).
Write each reason in one short, simple sentence a farmer understands.
Do NOT output any numbers for water saved or cost.

Do NOT say whether the crop is viable or whether the water is enough: that is decided separately.
"summary" must be one short sentence about the single most important first action for this farmer.
Return JSON: {{"summary": "<one sentence first action>",
"steps": [{{"method_id": "...", "reason": "..."}}]}}"""


def build_schemes_prompt(ctx):
    return f"""Farmer input: {json.dumps(ctx['input'])}
Water the farmer must supply from own sources this season (m3, after normal rain): {ctx['need_m3']}; farmer's water reserve (m3): {ctx['reserve_m3']}
Farmer budget (INR): {ctx['budget_inr']}; rain expected in next days (mm): {ctx['rain']['rain_next_mm']}

List 3 to 5 Indian central or Karnataka state government schemes that can help THIS farmer
(think: drip/sprinkler subsidy, farm pond subsidy, crop insurance, drought relief, income support, soil/water conservation).
If the reserve is very low compared to the need, put drought relief and crop insurance first.
Rules:
- Only name schemes you are confident really exist. Do not invent amounts, phone numbers, websites or deadlines.
- Explain in very simple everyday words, as if talking to a farmer who has never read a government document.
  No jargon, no abbreviations without explanation, short sentences.
- "description": what the scheme is and what the farmer gets (2 short sentences).
- "who_can_apply": one short sentence.
- "how_to_apply": who to meet or where to go (e.g. Raitha Samparka Kendra, taluk agriculture office).

Return JSON only: {{"schemes": [{{"name": "...", "description": "...", "who_can_apply": "...", "how_to_apply": "..."}}]}}"""


def get_schemes(ctx):
    """Separate LLM call so schemes never depend on the methods step. Returns (list, info)."""
    res, info = call_llm(build_schemes_prompt(ctx))
    if not isinstance(res, dict):
        return [], info
    return res.get("schemes", []), info


def get_advice(ctx):
    """Build the prompt and run the LLM. Returns (parsed JSON or None, info)."""
    return call_llm(build_prompt(ctx))