import json
import math
from datetime import date
from pathlib import Path
from statistics import mean

from rest_framework.decorators import api_view
from rest_framework.response import Response

from .api import get_advice, get_rain, get_schemes  # get_rain returns the Open-Meteo "daily" dict

DATA_DIR = Path(__file__).parent / "data"


@api_view(["GET"])
def health_check(request):
    return Response({"status": "ok"})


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


_CROP_LABELS = {
    "jowar (sorghum)": "Jowar (Sorghum)",
    "cotton & bt cotton": "Cotton & Bt Cotton",
    "pulses (bengal gram/tur)": "Pulses (Bengal Gram/Tur)",
    "sugarcane": "Sugarcane",
    "sunflower": "Sunflower",
    "soyabean": "Soyabean",
    "wheat": "Wheat",
    "bajra": "Bajra",
    "ragi (finger millet)": "Ragi (Finger Millet)",
    "maize": "Maize",
    "groundnut": "Groundnut",
    "grapes": "Grapes",
    "pomegranates": "Pomegranates",
    "vegetables (capsicum/tomatoes)": "Vegetables (Capsicum/Tomatoes)",
    "rice (paddy)": "Rice (Paddy)",
    "coconut": "Coconut",
    "tobacco": "Tobacco",
    "coffee (arabica & robusta)": "Coffee (Arabica & Robusta)",
    "pepper & cardamom (spices)": "Pepper & Cardamom (Spices)",
    "arecanut": "Arecanut",
    "coastal paddy": "Coastal Paddy",
    "cashew": "Cashew",
}


def _finite_number(value, field, *, required=False, minimum=None):
    if value in (None, ""):
        if required:
            raise ValueError(f"{field} is required")
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{field} must be a number") from None
    if not math.isfinite(number):
        raise ValueError(f"{field} must be a finite number")
    if minimum is not None and number < minimum:
        raise ValueError(f"{field} must be at least {minimum}")
    return number


def _storage_estimates(data):
    borewell = data.get("borewell") or {}
    pond = data.get("pond") or {}
    sources = {str(source).strip().lower() for source in data.get("sources", [])}

    def fill_fraction(value):
        fill = _finite_number(value, "fill percentage", minimum=0)
        if fill is None:
            return 0
        if fill > 100:
            raise ValueError("fill percentage must not exceed 100")
        return fill / 100

    borewell_storage = 0
    if "borewell" in sources:
        diameter = _finite_number(borewell.get("dia"), "borewell diameter", minimum=0)
        depth = _finite_number(borewell.get("depth"), "borewell water depth", minimum=0)
        fill = fill_fraction(borewell.get("fill"))
        if diameter and depth and fill:
            borewell_storage = math.pi * (diameter / 24) ** 2 * depth * 28.3168 * fill / 1000

    pond_storage = 0
    if "farm pond" in sources:
        length = _finite_number(pond.get("len"), "pond length", minimum=0)
        breadth = _finite_number(pond.get("brd"), "pond breadth", minimum=0)
        depth = _finite_number(pond.get("dep"), "pond water depth", minimum=0)
        fill = fill_fraction(pond.get("fill"))
        if length and breadth and depth and fill:
            pond_storage = length * breadth * depth * 28.3168 * fill / 1000
    return borewell_storage, pond_storage


def _crop_categories(crop):
    categories = {crop}
    aliases = {
        "rice (paddy)": {"paddy"},
        "coastal paddy": {"paddy"},
        "pulses (bengal gram/tur)": {"pulses"},
        "ragi (finger millet)": {"ragi"},
        "jowar (sorghum)": {"jowar"},
    }
    categories.update(aliases.get(crop, set()))
    return categories


def _soil_categories(soil):
    if "black" in soil:
        return {"black"}
    if "red" in soil:
        return {"red"}
    if "laterite" in soil:
        return {"laterite"}
    if "sand" in soil:
        return {"sandy", "loamy"}
    return {soil}


def _method_matches(method, crop, soil, sources):
    for field, categories in (
        ("crops", _crop_categories(crop)),
        ("soils", _soil_categories(soil)),
        ("water_sources", sources),
    ):
        allowed = {str(value).strip().lower() for value in method.get(field, [])}
        if allowed and "all" not in allowed and not allowed.intersection(categories):
            return False
    return True


def _scheme_suggestions():
    return [
        {
            "name": "Micro-irrigation support",
            "description": "Ask whether current government programmes support eligible drip or sprinkler equipment. Assistance and availability depend on current rules.",
            "who_can_apply": "Eligibility depends on the farmer, crop, land records and the programme rules.",
            "how_to_apply": "Check with your Raitha Samparka Kendra or taluk agriculture office before buying equipment.",
            "url": "https://pmksy.gov.in/",
        },
        {
            "name": "Farm pond and water-conservation support",
            "description": "Ask about current support for farm ponds, watershed work or rainwater harvesting. Local availability and approval requirements can vary.",
            "who_can_apply": "Eligibility depends on the local programme and the proposed work.",
            "how_to_apply": "Ask your Raitha Samparka Kendra or taluk agriculture office about active programmes.",
            "url": "https://raitamitra.karnataka.gov.in/",
        },
    ]


@api_view(["GET"])
def planner_catalog(request):
    """Return the crop references and unit costs used by the planner."""
    crops = []
    for crop, values in _RAW_WATER.items():
        crops.append({
            "crop": _CROP_LABELS.get(crop, crop.title()),
            "water_limit_cubic_meters": values["water_limit_cubic_meters"],
            "water_limit_mm": values.get("water_limit_mm"),
            "cultivation_cost_inr_per_acre": CROP_COST.get(crop),
        })
    return Response({"crops": crops})


@api_view(["POST"])
def planner_plan(request):
    """Generate a reference-based water budget and use an LLM to rank actions."""
    data = request.data
    try:
        crop = str(data.get("crop") or "").strip().lower()
        if crop not in CROP_WATER:
            raise ValueError(f"Unknown crop '{data.get('crop', '')}'")

        acres = _finite_number(data.get("acres"), "acres", required=True, minimum=0.1)
        budget = _finite_number(data.get("budget"), "budget", minimum=0)
        reserve = _finite_number(data.get("reserve_m3"), "reserve_m3", minimum=0)
        soil = str(data.get("soil") or "").strip().lower()
        if not soil:
            raise ValueError("soil is required")

        selected_sources = data.get("sources")
        if not isinstance(selected_sources, list):
            selected_sources = [data.get("water_source")] if data.get("water_source") else []
        sources = {str(source).strip().lower() for source in selected_sources if str(source).strip()}
        if not sources:
            raise ValueError("At least one water source is required")
        if not all(source in {"borewell", "canal", "rain-fed", "farm pond"} for source in sources):
            raise ValueError("One or more water sources are not supported")

        borewell_storage, pond_storage = _storage_estimates({**data, "sources": sources})
    except ValueError as error:
        return Response({"error": str(error)}, status=400)

    need = CROP_WATER[crop] * acres
    methods = [
        method for method in METHODS
        if _method_matches(method, crop, soil, sources)
    ]
    methods.sort(key=lambda method: method.get("saving_pct", 0), reverse=True)

    advisor_info = {
        "ok": False,
        "provider": None,
        "model": None,
        "error": "No eligible actions matched the farm details",
        "failures": [],
    }
    advised_methods = []
    if methods:
        context = {
            "input": {
                "crop": _CROP_LABELS.get(crop, crop.title()),
                "acres": acres,
                "soil": soil,
                "water_sources": sorted(sources),
            },
            "rain": {"rain_next_mm": None},
            "need_m3": round(need),
            "reserve_m3": reserve,
            "budget_inr": budget,
            "candidates": [
                {
                    "id": method["id"],
                    "name": method["name"],
                    "saving_pct": method["saving_pct"],
                    "total_cost_inr": round(method["cost_per_acre_inr"] * acres),
                }
                for method in methods
            ],
        }
        advice, advisor_info = get_advice(context)
        if isinstance(advice, dict) and isinstance(advice.get("steps"), list):
            method_by_id = {method["id"]: method for method in methods}
            seen = set()
            for step in advice["steps"]:
                if not isinstance(step, dict):
                    continue
                method = method_by_id.get(step.get("method_id"))
                if method and method["id"] not in seen:
                    advised_methods.append((method, str(step.get("reason") or method.get("description", ""))))
                    seen.add(method["id"])
                    if len(advised_methods) == 5:
                        break
        if advisor_info.get("ok") and advised_methods:
            print(f"Planner used: provider={advisor_info['provider']} model={advisor_info['model']}")
        elif advisor_info.get("ok"):
            advisor_info["used_for_actions"] = False
            advisor_info["error"] = "The model returned no valid actions; reference-based ranking was used"
            print(f"Planner fallback: provider={advisor_info['provider']} model={advisor_info['model']} returned no valid actions")
        else:
            print(f"Planner fallback: LLM unavailable; {advisor_info.get('error') or 'no model succeeded'}")
    if not advised_methods:
        advised_methods = [(method, method.get("description", "")) for method in methods[:5]]
    advisor_info["used_for_actions"] = bool(advisor_info.get("ok") and advised_methods and not advisor_info.get("error"))

    remaining = need
    remaining_budget = budget
    affordable_steps, not_affordable_steps = [], []
    for priority, (method, reason) in enumerate(advised_methods, 1):
        cost = round(method["cost_per_acre_inr"] * acres)
        affordable = budget is None or cost <= remaining_budget
        potential_saving = remaining * method["saving_pct"] / 100
        saved = potential_saving if affordable else 0
        if affordable:
            remaining -= saved
            if remaining_budget is not None:
                remaining_budget -= cost
        step = {
            "priority": priority,
            "method_id": method["id"],
            "method": method["name"],
            "reason": reason,
            "water_saved_m3": round(saved),
            "potential_water_saved_m3": round(potential_saving),
            "total_cost_inr": cost,
        }
        (affordable_steps if affordable else not_affordable_steps).append(step)

    after_plan = round(remaining)
    verdict = "water_data_needed" if reserve is None else (
        "viable" if reserve >= after_plan else
        "borderline" if reserve >= after_plan * 0.7 else
        "not_viable"
    )
    alternative = None
    if reserve is not None and reserve < after_plan:
        lighter_crops = [
            (name, water) for name, water in CROP_WATER.items()
            if name != crop and water < CROP_WATER[crop]
        ]
        if lighter_crops:
            name, water = min(lighter_crops, key=lambda item: item[1])
            alternative = {
                "name": _CROP_LABELS.get(name, name.title()),
                "reason": (
                    "The crop reference shows a lower seasonal water requirement. "
                    "This comparison does not account for soil, season, yield or market price."
                ),
            }

    status_messages = {
        "viable": "The entered seasonal allocation covers the modelled post-plan water requirement. Confirm the reserve is available for this field and season.",
        "borderline": "The entered seasonal allocation is close to the modelled post-plan requirement. Review the plan with a local agriculture advisor.",
        "not_viable": "The modelled post-plan requirement is higher than the entered seasonal allocation. Consider lower-water options and seek local advice.",
        "water_data_needed": "Enter a realistic seasonal water allocation to assess viability. Measured standing storage is shown separately.",
    }
    spent = sum(step["total_cost_inr"] for step in affordable_steps)
    cultivation_cost = CROP_COST.get(crop)
    crop_name = _CROP_LABELS.get(crop, crop.title())
    water_budget = {
        "need_m3": round(need),
        "after_plan_m3": after_plan,
        "plan_cost_inr": spent,
        "savings_m3": round(need - remaining),
    }
    if reserve is not None:
        water_budget["reserve_m3"] = reserve
    if budget is not None:
        water_budget["budget_inr"] = budget
    if borewell_storage + pond_storage > 0:
        water_budget["estimated_storage_m3"] = round(borewell_storage + pond_storage, 2)
    if borewell_storage > 0:
        water_budget["borewell_storage_m3"] = round(borewell_storage, 2)
    if pond_storage > 0:
        water_budget["pond_storage_m3"] = round(pond_storage, 2)

    return Response({
        "mode": "backend",
        "generated_at": date.today().isoformat(),
        "verdict": verdict,
        "verdict_message": status_messages[verdict],
        "summary": (
            f"Backend planning estimate for {crop_name} across {acres:g} acres. "
            f"Seasonal crop-water reference need is about {round(need):,} m³. "
            "Weather and rain-capture data are shown separately."
        ),
        "rain": {},
        "rain_chart": [],
        "crop": {
            "name": crop_name,
            "cultivation_cost_inr": round(cultivation_cost * acres) if cultivation_cost is not None else None,
        },
        "water_budget": water_budget,
        "affordable_steps": affordable_steps,
        "not_affordable_steps": not_affordable_steps,
        **({"alternative_crop": alternative} if alternative is not None else {}),
        "advisor": advisor_info,
        "needs_support": verdict == "not_viable" or bool(not_affordable_steps),
        "schemes": _scheme_suggestions(),
        "schemes_note": (
            "These are programme areas to investigate, not confirmation of current eligibility "
            "or an active subsidy. Confirm current details with the official portal or local agriculture office."
        ),
        "demo_disclaimer": (
            "Crop-water references, method costs and savings are planning estimates from the "
            "backend reference data, not verified field measurements or guaranteed outcomes. "
            "Confirm local conditions and costs before making decisions."
        ),
        "inputs_used": {
            "crop": crop_name,
            "acres": acres,
            "soil": soil,
            "water_sources": sorted(sources),
            "budget_inr": budget,
        },
    })