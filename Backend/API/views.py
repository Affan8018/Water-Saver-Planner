import json
from datetime import date
from pathlib import Path
from statistics import mean

from rest_framework.decorators import api_view
from rest_framework.response import Response

from .api import get_advice, get_rain, get_schemes  # get_rain returns the Open-Meteo "daily" dict

DATA_DIR = Path(__file__).parent / "data"

M3_PER_MM_PER_ACRE = 4.047
RAIN_EFFICIENCY = 0.7  # not all forecast rain is usable by the crop
# Crop water need already includes what normal season rain supplies, so only the rest
# must come from the farmer's own water. Rough assumptions (tune these):
SEASON_EFFECTIVE_RAIN_MM = 200   # usable rain in a typical North Karnataka season
MAX_RAIN_SHARE = 0.4             # rain never covers more than this share of the crop need


def _load(name):
    with open(DATA_DIR / name, encoding="utf-8") as f:
        return json.load(f)


_RAW_WATER = _load("crop_water.json")  # {crop: {water_limit_cubic_meters: {min, max}, ...}}
# total crop water requirement per acre per season (m3): midpoint of the min-max range
CROP_WATER = {
    c: (d["water_limit_cubic_meters"]["min"] + d["water_limit_cubic_meters"]["max"]) / 2
    for c, d in _RAW_WATER.items()
}
CROP_COST = _load("crop_cost.json")    # {"ragi": 18000, ...} cultivation cost INR per acre
METHODS = _load("methods.json")        # list of method dicts (see notes)


# ---------- helpers ----------
def _match(allowed, value):
    """Empty list / 'all' means the row applies to everything."""
    if not allowed or "all" in allowed:
        return True
    return value in [a.lower() for a in allowed]


def summarize_rain(daily):
    today = date.today().isoformat()
    past, future = [], []
    for d, p in zip(daily["date"], daily["precipitation_sum"]):
        (past if d < today else future).append(p or 0)
    return {
        "rain_past_mm": round(sum(past), 1),
        "rain_next_mm": round(sum(future), 1),
        "avg_et0_mm": round(mean(daily["et0_fao_evapotranspiration"]), 2),
        "max_rain_prob": max(daily["precipitation_probability_max"]),
    }


def rain_chart(daily):
    today = date.today().isoformat()
    return [
        {"date": d, "rain_mm": round(p or 0, 1), "is_forecast": d >= today}
        for d, p in zip(daily["date"], daily["precipitation_sum"])
    ]


def crop_cost(crop, acres):
    per_acre = CROP_COST.get(crop)
    return round(per_acre * acres) if per_acre is not None else None


def clean_schemes(raw):
    out = []
    for s in raw or []:
        if isinstance(s, dict) and s.get("name") and s.get("description"):
            out.append({
                "name": str(s["name"]),
                "description": str(s["description"]),
                "who_can_apply": str(s.get("who_can_apply", "")),
                "how_to_apply": str(s.get("how_to_apply", "")),
            })
    return out[:5]


def filter_methods(crop, soil, source):
    return [
        m for m in METHODS
        if _match(m.get("crops"), crop)
        and _match(m.get("soils"), soil)
        and _match(m.get("water_sources"), source)
    ]


def suggest_alternative(crop, acres, available_m3, factor=1.0):
    """Returns (crop_name, fits_available_water). fits is None when no reserve was given."""
    lighter = {c: w for c, w in CROP_WATER.items() if w < CROP_WATER[crop]}
    if not lighter:
        return None, None
    if available_m3 is None:
        # no reserve known: suggest the thirstiest crop that needs at least 20% less water
        saving = {c: w for c, w in lighter.items() if w <= 0.8 * CROP_WATER[crop]}
        pool = saving or lighter
        return (max(pool, key=pool.get) if saving else min(pool, key=pool.get)), None
    fits = {c: w for c, w in lighter.items() if w * acres * factor <= available_m3}
    if fits:
        return max(fits, key=fits.get), True
    return min(lighter, key=lighter.get), False


def fallback_summary(verdict, crop, rain, spent, after_plan, reserve, n_steps):
    rain_txt = f"{rain['rain_next_mm']} mm rain is expected in the next days"
    if n_steps == 0:
        plan_txt = "No water-saving method fits your soil, water source and budget"
    else:
        plan_txt = f"Following the plan (cost about Rs {round(spent)}) brings the water need to about {after_plan} m3"
    verdicts = {
        "viable": f"Your {crop} is viable with this plan.",
        "at_risk": f"Your {crop} is at risk: water is tight even with the plan.",
        "not_viable": f"Your {crop} is not viable with the water you have; consider a lighter crop.",
        "unknown": f"Enter your water reserve to check if {crop} is viable.",
    }
    return f"{verdicts[verdict]} {plan_txt}. {rain_txt}."


# ---------- view ----------
@api_view(["POST"])
def core(request):
    data = request.data
    location = data["location"]
    latitude = location["lat"]
    longitude = location["lon"]
    crop = str(data["crop"]).lower()
    land_size = float(data["land_size"])
    soil_type = str(data["soil_type"]).lower()
    water_source = str(data.get("water_source") or "").lower()
    reserve_m3 = data.get("reserve_m3")
    reserve_m3 = float(reserve_m3) if reserve_m3 not in (None, "") else None
    if reserve_m3 is not None and str(data.get("reserve_unit", "m3")).lower() in ("l", "litre", "litres", "liters"):
        reserve_m3 /= 1000  # 1 m3 = 1000 litres
    budget_inr = data.get("budget_inr")
    budget_inr = float(budget_inr) if budget_inr not in (None, "") else None

    if crop not in CROP_WATER:
        return Response({"error": f"Unknown crop '{crop}'"}, status=400)

    # 1. tool call: rainfall
    daily = get_rain(latitude, longitude)
    rain = summarize_rain(daily)

    # 2. water math (python, not the LLM)
    need_m3 = CROP_WATER[crop] * land_size
    forecast_credit = rain["rain_next_mm"] * M3_PER_MM_PER_ACRE * land_size * RAIN_EFFICIENCY
    season_credit = SEASON_EFFECTIVE_RAIN_MM * M3_PER_MM_PER_ACRE * land_size
    rain_credit = min(season_credit + forecast_credit, MAX_RAIN_SHARE * need_m3)
    net_need = max(need_m3 - rain_credit, 0)

    candidates = filter_methods(crop, soil_type, water_source)
    candidates.sort(key=lambda m: m.get("saving_pct", 0), reverse=True)
    by_id = {m["id"]: m for m in candidates}

    # 3. LLM reasoning step
    ctx = {
        "input": {"crop": crop, "acres": land_size, "soil": soil_type, "source": water_source},
        "rain": rain,
        "need_m3": round(net_need),  # irrigation need (after normal rain), not the full crop need
        "reserve_m3": reserve_m3,
        "budget_inr": budget_inr,
        "candidates": [
            {
                "id": m["id"],
                "name": m["name"],
                "saving_pct": m["saving_pct"],
                "total_cost_inr": round(m["cost_per_acre_inr"] * land_size),
            }
            for m in candidates
        ],
    }
    if candidates:
        llm, llm_info = get_advice(ctx)
    else:
        llm, llm_info = None, {"ok": False, "provider": None, "error": "no methods matched crop/soil/water source"}
    schemes_raw, schemes_info = get_schemes(ctx)  # always asked, independent of methods
    schemes = clean_schemes(schemes_raw)

    chosen = []
    if llm:
        for s in llm.get("steps", []):
            m = by_id.get(s.get("method_id"))  # drops hallucinated ids
            if m and m["id"] not in [c[0]["id"] for c in chosen]:
                chosen.append((m, s.get("reason", "")))
    if not chosen:  # fallback if LLM failed: rank by saving
        chosen = [(m, m.get("description", "")) for m in candidates[:5]]
    llm_summary = (llm or {}).get("summary", "")

    # 4. numbers come from our tables, never from the LLM
    remaining = net_need
    spent = 0
    affordable_steps, not_affordable_steps = [], []
    for i, (m, reason) in enumerate(chosen, 1):
        cost = round(m["cost_per_acre_inr"] * land_size)
        affordable = budget_inr is None or spent + cost <= budget_inr
        remaining_before = remaining
        saved = 0
        if affordable:  # only affordable steps count toward the water math
            saved = remaining * m["saving_pct"] / 100
            remaining -= saved
            spent += cost
        step = {
            "priority": i,
            "method_id": m["id"],
            "method": m["name"],
            "reason": reason,
            "water_saved_m3": round(saved),
            "potential_water_saved_m3": round(remaining_before * m["saving_pct"] / 100),
            "total_cost_inr": cost,
        }
        (affordable_steps if affordable else not_affordable_steps).append(step)
    after_plan = round(remaining)

    # 5. viability
    if reserve_m3 is None:
        verdict = "unknown"
    elif after_plan <= reserve_m3:
        verdict = "viable"
    elif after_plan <= reserve_m3 * 1.3:
        verdict = "at_risk"
    else:
        verdict = "not_viable"

    factor = (after_plan / need_m3) if need_m3 else 1.0
    alt_name, alt_fits = suggest_alternative(crop, land_size, reserve_m3, factor)
    summary = fallback_summary(  # verdict is always decided by the numbers, never by the LLM
        verdict, crop, rain, spent, after_plan, reserve_m3, len(affordable_steps)
    )
    if llm_summary:
        summary += " First step: " + llm_summary
    needs_support = verdict == "not_viable" or (reserve_m3 is not None and reserve_m3 < 0.5 * after_plan)

    a = {
        "verdict": verdict,
        "summary": summary,
        "rain": rain,
        "water_budget": {
            "need_m3": round(need_m3),
            "rain_credit_m3": round(rain_credit),
            "irrigation_need_m3": round(net_need),
            "after_plan_m3": after_plan,
            "reserve_m3": reserve_m3,
            "budget_inr": budget_inr,
            "plan_cost_inr": round(spent),
        },
        "rain_chart": rain_chart(daily),
        "crop": {
            "name": crop,
            "cultivation_cost_inr": crop_cost(crop, land_size),
        },
        "alternative_crop": {
            "name": alt_name,
            "cultivation_cost_inr": crop_cost(alt_name, land_size),
            "water_need_m3": round(CROP_WATER[alt_name] * land_size),
            "fits_reserve": alt_fits,
            "recommended": verdict in ("at_risk", "not_viable"),
        } if alt_name else None,
        "affordable_steps": affordable_steps,
        "not_affordable_steps": not_affordable_steps,
        "needs_support": needs_support,
        "schemes": schemes,
        "debug": {
            "n_candidate_methods": len(candidates),
            "methods_llm": llm_info,
            "schemes_llm": schemes_info,
        },
        "schemes_note": "AI-generated suggestions. Please confirm details at your nearest Raitha Samparka Kendra or agriculture office.",
    }
    return Response(a)