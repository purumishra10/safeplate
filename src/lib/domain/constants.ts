export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;
export type City = (typeof CITIES)[number];

export const KNOWN_ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
] as const;
export type KnownAllergen = (typeof KNOWN_ALLERGENS)[number];

export const CITY_CENTERS: Record<
  City,
  { lat: number; lng: number; addressText: string }
> = {
  Bengaluru: {
    lat: 12.968,
    lng: 77.587,
    addressText: "MG Road, Bengaluru City Centre",
  },
  Mumbai: {
    lat: 19.059,
    lng: 72.878,
    addressText: "Bandra Kurla Complex, Mumbai City Centre",
  },
  Delhi: {
    lat: 28.623,
    lng: 77.215,
    addressText: "Connaught Place, New Delhi City Centre",
  },
  Hyderabad: {
    lat: 17.389,
    lng: 78.48,
    addressText: "Hussain Sagar Road, Hyderabad City Centre",
  },
  Chennai: {
    lat: 13.069,
    lng: 80.275,
    addressText: "Nungambakkam, Chennai City Centre",
  },
  Pune: {
    lat: 18.512,
    lng: 73.875,
    addressText: "Camp Area, Pune City Centre",
  },
};

const ALLERGEN_SYNONYMS: Record<string, string[]> = {
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  moongfali: ["peanut"],
  "tree nut": ["tree_nut"],
  "tree nuts": ["tree_nut"],
  tree_nut: ["tree_nut"],
  tree_nuts: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  walnut: ["tree_nut"],
  walnuts: ["tree_nut"],
  pistachio: ["tree_nut"],
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  soy: ["soy"],
  soya: ["soy"],
  egg: ["egg"],
  eggs: ["egg"],
  shellfish: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  crab: ["shellfish"],
  shrimp: ["shellfish"],
  fish: ["fish"],
};

export function normalizeAllergens(raw: readonly string[]): string[] {
  const out = new Set<string>();
  for (const entry of raw) {
    const cleaned = entry
      .trim()
      .toLowerCase()
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ");
    if (!cleaned) continue;
    const mapped = ALLERGEN_SYNONYMS[cleaned];
    if (mapped) {
      for (const m of mapped) out.add(m);
    } else {
      out.add(cleaned.replace(/\s+/g, "_"));
    }
  }
  return Array.from(out).sort();
}

export function normalizeCity(raw: string): City | null {
  const lower = raw.trim().toLowerCase();
  if (lower === "bangalore") return "Bengaluru";
  if (lower === "bombay") return "Mumbai";
  if (lower === "new delhi") return "Delhi";
  if (lower === "madras") return "Chennai";
  const match = CITIES.find((c) => c.toLowerCase() === lower);
  return match ?? null;
}

export function normalizeDiet(raw: string): Diet | null {
  const lower = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (lower === "veg" || lower === "vegetarian") return "veg";
  if (lower === "jain") return "jain";
  if (lower === "eggetarian" || lower === "egg") return "eggetarian";
  if (lower === "nonveg" || lower === "nonvegetarian") return "nonveg";
  return null;
}

export interface DemoAccountSpec {
  key: "veg-bengaluru" | "jain-mumbai" | "nonveg-chennai";
  label: string;
  subtitle: string;
  email: string;
  diet: Diet;
  allergens: string[];
  city: City;
  budget: number;
}

export const DEMO_PASSWORD = "SafePlateDemo123!";

export const DEMO_ACCOUNTS: readonly DemoAccountSpec[] = [
  {
    key: "veg-bengaluru",
    label: "Veg + Peanut Allergy",
    subtitle: "Bengaluru · Budget ₹500",
    email: "veg-bengaluru@safeplate.demo",
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 500,
  },
  {
    key: "jain-mumbai",
    label: "Jain Diet",
    subtitle: "Mumbai · Budget ₹600",
    email: "jain-mumbai@safeplate.demo",
    diet: "jain",
    allergens: [],
    city: "Mumbai",
    budget: 600,
  },
  {
    key: "nonveg-chennai",
    label: "Non-Veg + Shellfish Allergy",
    subtitle: "Chennai · Budget ₹700",
    email: "nonveg-chennai@safeplate.demo",
    diet: "nonveg",
    allergens: ["shellfish"],
    city: "Chennai",
    budget: 700,
  },
] as const;
