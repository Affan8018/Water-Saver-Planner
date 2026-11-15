// Real photographs hosted by Wikimedia Commons. See public/IMAGE-CREDITS.md for source and licence details.
const commonsPhoto = (file, width = 1100) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=${width}`;

export const PHOTOS = {
  farmers: commonsPhoto("Indian_farmers.jpg", 1400),
  field: commonsPhoto("Farm_field_in_india.jpg", 1200),
  borewell: commonsPhoto("Borewell_pump_and_irrigation_pipes_in_a_Raichur,_India_agricultural_fields_growing_cotton.jpg", 1100),
  canal: commonsPhoto("NRBC_distributary_10_sprinkler_irrigation_fields_Raichur_Karnataka_India.jpg", 1100),
  paddy: commonsPhoto("Flooded_paddy_field_Raichur_Karnataka_India_monsoon_irrigation_July_2025.jpg", 1100),
  pond: commonsPhoto("Farm_pond.jpg", 1100),
  laterite: commonsPhoto("Laterite.jpg", 950),
  redSoil: commonsPhoto("A_red_soil_crop_field.JPG", 950),
  blackSoil: commonsPhoto("Soil_Cracking.jpg", 950),
  sandySoil: commonsPhoto("Sandy_loam.JPG", 950),
  drip: commonsPhoto("Drip_irrigation_and_mulching.jpg", 1100),
  mulching: "https://nbsguide.org/Portals/nbsguide/adam/Content/YOE0M-xKE0u1hvJo-EOxhQ/Image/vecteezy_rows-of-green-plants_1995826.jpg?mode=max&quality=75&scale=both&w=1400",
  fingerMillet: commonsPhoto("Finger_millet_field.jpg", 1100),
  jowar: commonsPhoto("Jowar_field.jpg", 1100),
  bajra: commonsPhoto("देवठाण बाजरी Devathan Bajari.jpg", 1000),
  maize: commonsPhoto("Maize_crop_in_rural_India.jpg", 1100),
  cotton: commonsPhoto("Closeup_image_of_a_cotton_field_in_Raichur_Karnataka.jpg", 1100),
  pulses: commonsPhoto("Tuur_plant_(Pigeon_pea)_leaves.jpg", 1000),
  sugarcane: commonsPhoto("Sugarcane_Field_Srirangapatna_Karnataka_Jul22_R16_06192.jpg", 1100),
  sunflower: commonsPhoto("SunflowerField.jpg", 1100),
  soybean: commonsPhoto("Soyabean_field.jpg", 1100),
  wheat: commonsPhoto("Wheat_Field_in_India.jpg", 1000),
  groundnut: commonsPhoto("Groundnut-crop.jpg", 1000),
  grapes: commonsPhoto("Grapes_in_a_fruit_garden_(orchard)_in_Imphal.jpg", 1000),
  pomegranate: commonsPhoto("Pomegranate fruit sanchore.jpg", 1000),
  vegetables: commonsPhoto("Indian_farms.jpg", 1100),
  coconut: commonsPhoto("Coconut_plantations_in_Bairikatte_near_Vitla.jpg", 1000),
  tobacco: commonsPhoto("Tobacco_in_village_field.jpg", 1000),
  coffee: commonsPhoto("Coffee_plantation_of_Chikkamagaluru.jpg", 1100),
  spices: commonsPhoto("Pepper_plant_01.jpg", 1000),
  arecanut: commonsPhoto("Arecanut_plantation.jpg", 1000),
  cashew: commonsPhoto("Cashew_plantation_Maharashtra.jpg", 1000),
};

export const SOIL_PHOTOS = {
  "Black cotton": PHOTOS.blackSoil,
  Red: PHOTOS.redSoil,
  Laterite: PHOTOS.laterite,
  "Sandy loam": PHOTOS.sandySoil,
};

export const SOURCE_PHOTOS = {
  Borewell: PHOTOS.borewell,
  Canal: PHOTOS.canal,
  "Rain-fed": PHOTOS.field,
  "Farm pond": PHOTOS.pond,
};

export const CROP_PHOTOS = {
  "Jowar (Sorghum)": PHOTOS.jowar,
  "Cotton & Bt Cotton": PHOTOS.cotton,
  "Pulses (Bengal Gram/Tur)": PHOTOS.pulses,
  Sugarcane: PHOTOS.sugarcane,
  Sunflower: PHOTOS.sunflower,
  Soyabean: PHOTOS.soybean,
  Wheat: PHOTOS.wheat,
  Bajra: PHOTOS.bajra,
  "Ragi (Finger Millet)": PHOTOS.fingerMillet,
  Maize: PHOTOS.maize,
  Groundnut: PHOTOS.groundnut,
  Grapes: PHOTOS.grapes,
  Pomegranates: PHOTOS.pomegranate,
  "Vegetables (Capsicum/Tomatoes)": PHOTOS.vegetables,
  "Rice (Paddy)": PHOTOS.paddy,
  Coconut: PHOTOS.coconut,
  Tobacco: PHOTOS.tobacco,
  "Coffee (Arabica & Robusta)": PHOTOS.coffee,
  "Pepper & Cardamom (Spices)": PHOTOS.spices,
  Arecanut: PHOTOS.arecanut,
  "Coastal Paddy": PHOTOS.paddy,
  Cashew: PHOTOS.cashew,
};

export const METHOD_PHOTOS = {
  drip: PHOTOS.drip,
  mulching: PHOTOS.mulching,
  farm_pond: PHOTOS.pond,
  rain_scheduling: PHOTOS.field,
};
