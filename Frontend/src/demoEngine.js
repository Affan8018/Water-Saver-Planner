import cropData from "./crops.json";

const METHOD_LIBRARY = [
  {
    priority: 1,
    method_id: "drip",
    method: "Drip irrigation",
    reason: "Deliver water close to the root zone. This can reduce evaporation and runoff compared with less targeted watering.",
    rate: 0.28,
    cost: (acres) => 40000 * acres,
  },
  {
    priority: 2,
    method_id: "mulching",
    method: "Mulching (straw or crop residue)",
    reason: "Cover exposed soil to slow evaporation, reduce surface heating and help the soil hold moisture for longer.",
    rate: 0.15,
    cost: (acres) => 3000 * acres,
  },
  {
    priority: 3,
    method_id: "farm_pond",
    method: "Farm pond (runoff harvesting)",
    reason: "Capture suitable runoff for protective irrigation during dry spells. Site design and local permissions need expert review.",
    rate: 0.08,
    cost: () => 60000,
  },
  {
    priority: 4,
    method_id: "rain_scheduling",
    method: "Check rain before watering",
    reason: "Before watering, check the local rain forecast and feel the soil. If useful rain is expected and the soil is already moist, wait and check again before irrigating.",
    rate: 0.05,
    cost: () => 0,
  },
];

const DEMO_RAIN_PATTERN = [0, 0.6, 2.1, 0, 4.4, 1.2, 0, 0.3, 5.2, 0, 1.7, 0.2];
const round = (value, places = 0) => Number((Number(value) || 0).toFixed(places));
const todayLocal = () => {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  return date;
};
const dateKey = (date) => {
  const copy = new Date(date);
  const offset = copy.getTimezoneOffset() * 60000;
  return new Date(copy.getTime() - offset).toISOString().slice(0, 10);
};

export function estimateBorewellStorageM3(borewell = {}) {
  const diameterIn = Number(borewell.dia);
  const waterDepthFt = Number(borewell.depth);
  const fillRaw = borewell.fill;
  // Do not silently assume a full borewell when the user has not measured its level.
  if (fillRaw == null || String(fillRaw).trim() === "") return 0;
  const fillPercent = Number(fillRaw);
  if (!Number.isFinite(fillPercent) || fillPercent < 0 || fillPercent > 100) return 0;
  const fill = fillPercent / 100;
  if (!(diameterIn > 0) || !(waterDepthFt > 0) || !(fill > 0)) return 0;
  // Standing water in a cylindrical borewell. This is storage volume, not sustainable yield.
  const litres = Math.PI * Math.pow(diameterIn / 24, 2) * waterDepthFt * 28.3168 * fill;
  return litres / 1000;
}

export function estimatePondStorageM3(pond = {}) {
  const lengthFt = Number(pond.len);
  const breadthFt = Number(pond.brd);
  const waterDepthFt = Number(pond.dep);
  // Do not silently assume a full pond when the user has not measured its level.
  if (pond.fill == null || String(pond.fill).trim() === "") return 0;
  const fillPercent = Number(pond.fill);
  if (!Number.isFinite(fillPercent) || fillPercent < 0 || fillPercent > 100) return 0;
  const fill = fillPercent / 100;
  if (!(lengthFt > 0) || !(breadthFt > 0) || !(waterDepthFt > 0) || !(fill > 0)) return 0;
  return (lengthFt * breadthFt * waterDepthFt * fill * 28.3168) / 1000;
}

function makeDemoRain(lat, lng) {
  const start = todayLocal();
  const offset = Math.abs(Math.round((Number(lat) || 0) * 10 + (Number(lng) || 0) * 7)) % DEMO_RAIN_PATTERN.length;
  return Array.from({ length: 12 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const seasonalFactor = (Number(lat) || 16) > 16.5 ? 0.92 : 1.08;
    const rain = round(DEMO_RAIN_PATTERN[(index + offset) % DEMO_RAIN_PATTERN.length] * seasonalFactor, 1);
    return { date: dateKey(date), rain_mm: rain, is_forecast: true };
  });
}

function suggestedSchemes(needsSupport) {
  return [
    {
      name: "Micro-irrigation support",
      description: needsSupport ? "Your scenario includes a water or budget gap. Ask whether currently active central or Karnataka programmes can support eligible drip or sprinkler irrigation equipment." : "Explore whether currently active central or Karnataka programmes can support eligible drip or sprinkler irrigation equipment.",
      eligibility: "Eligibility depends on farmer category, land records, crop, equipment and current programme rules.",
      benefit: "Potential assistance toward eligible micro-irrigation equipment; no subsidy amount is assumed here.",
      url: "https://pmksy.gov.in/",
    },
    {
      name: "Farm pond and water-conservation support",
      description: needsSupport ? "Ask the local Agriculture Department or Raitha Samparka Kendra about current farm-pond, watershed or rainwater-harvesting support." : "Explore locally available farm-pond, watershed or rainwater-harvesting support through the Agriculture Department or Raitha Samparka Kendra.",
      eligibility: "Local availability, application windows and land requirements must be confirmed locally.",
      benefit: "Potential technical or financial support for approved water-conservation works.",
      url: "https://raitamitra.karnataka.gov.in/",
    },
  ];
}

/**
 * Generates an interactive, local demonstration plan. Weather and savings are
 * deliberately labelled illustrative; replace this module with verified data
 * sources or a backend integration when the service is ready.
 */
export function generateLocalPlan(form) {
  const crop = cropData.find((item) => item.crop === form.crop);
  const acres = Math.max(0.1, Number(form.acres) || 1);
  const low = Number(crop?.water_limit_cubic_meters?.min) || 1500;
  const high = Number(crop?.water_limit_cubic_meters?.max) || 2200;
  const need = round(((low + high) / 2) * acres);
  const rainChart = makeDemoRain(form.lat, form.lng);
  const rainNext = round(rainChart.slice(0, 3).reduce((sum, row) => sum + row.rain_mm, 0), 1);
  const totalRain = rainChart.reduce((sum, row) => sum + row.rain_mm, 0);
  const rainCapturePotential = Math.min(round(need * 0.1), round(totalRain * acres * 4.04686 * 0.45));

  const selectedSources = Array.isArray(form.sources) && form.sources.length
    ? form.sources
    : (form.waterSource ? [form.waterSource] : []);
  const borewellStorage = selectedSources.includes("Borewell") ? estimateBorewellStorageM3(form.borewell) : 0;
  const pondStorage = selectedSources.includes("Farm pond") ? estimatePondStorageM3(form.pond) : 0;
  const calculatedStorage = round(borewellStorage + pondStorage);
  const explicitReserve = form.reserveM3 !== "" && form.reserveM3 != null && Number.isFinite(Number(form.reserveM3))
    ? Math.max(0, Number(form.reserveM3))
    : null;
  // Standing storage is displayed separately. Only an explicit seasonal allocation
  // is compared against the full-season crop water requirement.
  const reserve = explicitReserve != null ? round(explicitReserve) : null;
  const budget = Math.max(0, Number(form.budget) || 0);

  // Potential savings are calculated sequentially to avoid adding overlapping percentages.
  // The short 12-day rain scenario is not subtracted from full-season crop need.
  let potentialRemaining = need;
  const potentialSteps = METHOD_LIBRARY.map((method) => {
    const potential = round(potentialRemaining * method.rate);
    potentialRemaining = Math.max(0, potentialRemaining - potential);
    return { ...method, potential_water_saved_m3: potential, total_cost_inr: round(method.cost(acres)) };
  });

  let actualRemaining = need;
  let remainingBudget = budget;
  const affordableSteps = [];
  const notAffordableSteps = [];
  potentialSteps.forEach((step) => {
    const fits = step.total_cost_inr <= remainingBudget;
    const actualSaving = fits ? round(actualRemaining * step.rate) : 0;
    if (fits) {
      remainingBudget -= step.total_cost_inr;
      actualRemaining = Math.max(0, actualRemaining - actualSaving);
      affordableSteps.push({
        priority: step.priority,
        method_id: step.method_id,
        method: step.method,
        reason: step.reason,
        water_saved_m3: actualSaving,
        potential_water_saved_m3: step.potential_water_saved_m3,
        total_cost_inr: step.total_cost_inr,
      });
    } else {
      notAffordableSteps.push({
        priority: step.priority,
        method_id: step.method_id,
        method: step.method,
        reason: step.reason,
        water_saved_m3: 0,
        potential_water_saved_m3: step.potential_water_saved_m3,
        total_cost_inr: step.total_cost_inr,
      });
    }
  });

  const actualSaving = affordableSteps.reduce((sum, step) => sum + step.water_saved_m3, 0);
  const planCost = affordableSteps.reduce((sum, step) => sum + step.total_cost_inr, 0);
  const afterPlan = round(Math.max(0, actualRemaining));
  let verdict = "water_data_needed";
  if (reserve != null) {
    const coverage = afterPlan > 0 ? reserve / afterPlan : 1;
    verdict = coverage >= 1 ? "viable" : coverage >= 0.7 ? "borderline" : "not_viable";
  }
  const needsSupport = (reserve != null && reserve < afterPlan) || notAffordableSteps.some((step) => step.total_cost_inr > 0);
  const currentMaxPerAcre = high;
  const alternative = reserve != null && reserve < afterPlan
    ? [...cropData]
        .filter((item) => item.crop !== form.crop && item.water_limit_cubic_meters.max < currentMaxPerAcre)
        .sort((a, b) => a.water_limit_cubic_meters.max - b.water_limit_cubic_meters.max)[0]
    : null;
  const alternativeCrop = alternative ? {
    name: alternative.crop,
    reason: `The local crop reference lists a lower maximum seasonal water requirement (${alternative.water_limit_cubic_meters.max.toLocaleString("en-IN")} m³ per acre) than ${form.crop}. This is a water-demand comparison only, not a recommendation about yield, market price or soil suitability.`,
  } : null;
  const avgEt0 = round(4.35 + ((Number(form.lat) || 16) % 1) * 1.25, 2);
  const maxRainProbability = Math.min(82, Math.max(18, Math.round(28 + rainNext * 4.7)));
  const reserveText = reserve == null
    ? "No seasonal water allocation was entered. Standing borewell or pond storage, if measured, is shown separately and is not treated as sustainable seasonal supply."
    : `${round(reserve).toLocaleString("en-IN")} m³ was entered as the seasonal water allocation for comparison with the post-plan requirement.`;
  const statusText = verdict === "viable"
    ? "The entered water estimate covers the modelled post-plan requirement. Verify that the reserve is genuinely available for this field and season."
    : verdict === "borderline"
      ? "The entered water estimate is close to the modelled requirement. Review irrigation timing, soil moisture and lower-water options."
      : verdict === "not_viable"
        ? "The entered water estimate is below the modelled post-plan requirement. Review the plan and seek local agronomy advice before committing to the crop."
        : "There is not enough seasonal-allocation information to judge crop viability. Enter a realistic amount you can allocate for the full season; standing storage estimates are shown separately.";
  const summary = `Illustrative planning scenario for ${form.crop} across ${acres} acres. Estimated seasonal crop need is about ${need.toLocaleString("en-IN")} m³. The next 12-day rain scenario suggests about ${rainCapturePotential.toLocaleString("en-IN")} m³ of potential field rain capture; this is not deducted from the full-season requirement. ${reserveText}`;
  return {
    mode: "demo",
    generated_at: new Date().toISOString(),
    forecast_source: "Illustrative demo scenario — not live weather data",
    verdict,
    verdict_message: statusText,
    summary,
    rain: {
      rain_past_mm: null,
      rain_next_mm: rainNext,
      rain_12d_mm: round(totalRain, 1),
      avg_et0_mm: avgEt0,
      max_rain_prob: maxRainProbability,
    },
    water_budget: {
      need_m3: need,
      rain_capture_potential_m3: rainCapturePotential,
      after_plan_m3: afterPlan,
      reserve_m3: reserve,
      estimated_storage_m3: calculatedStorage > 0 ? round(calculatedStorage, 2) : null,
      borewell_storage_m3: round(borewellStorage, 2),
      pond_storage_m3: round(pondStorage, 2),
      budget_inr: budget,
      plan_cost_inr: planCost,
      savings_m3: round(actualSaving),
    },
    rain_chart: rainChart,
    crop: { name: crop?.crop || form.crop, cultivation_cost_inr: null },
    alternative_crop: alternativeCrop,
    affordable_steps: affordableSteps,
    not_affordable_steps: notAffordableSteps,
    needs_support: needsSupport,
    schemes: suggestedSchemes(needsSupport),
    schemes_note: "These are programme categories to investigate, not a confirmation of current eligibility or an active subsidy. Check the official programme portal and your local Raitha Samparka Kendra before applying.",
    demo_disclaimer: "This planning estimate uses crop reference data and illustrative weather and water-saving assumptions. Use it as a guide, and verify local conditions before making irrigation or crop investment decisions.",
    inputs_used: {
      location: { lat: Number(form.lat), lon: Number(form.lng), place: form.place || "Selected map point" },
      crop: form.crop,
      acres,
      soil: form.soil,
      water_sources: selectedSources,
      budget_inr: budget,
    },
  };
}
