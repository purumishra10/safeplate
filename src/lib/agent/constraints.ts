import { normalizeAllergens, type Diet } from "@/lib/domain/constants";
import { stricterDiet } from "@/lib/domain/guard";

export type EditIntent = "quantity_edit" | "less_spicy_swap" | "remove_item";

export interface ParsedMessageSignals {
  maxTotal?: number;
  maxEtaMinutes?: number;
  excludeAllergens: string[];
  diet?: Diet;
  minSpice?: number;
  maxSpice?: number;
  quantity?: number;
  quantityDelta?: number;
  cuisine?: string;
  query?: string;
  restaurantQuery?: string;
  editIntent?: EditIntent;
  isUsualRequest: boolean;
  hasFoodSignal: boolean;
  isNewFoodRequest: boolean;
  isAmbiguous: boolean;
  isHinglish: boolean;
}

export interface ConversationConstraints {
  allergens: string[];
  diet: Diet | null;
  maxTotal: number | null;
  maxEtaMinutes: number | null;
  minSpice: number | null;
  maxSpice: number | null;
  quantity: number | null;
  highValuePrompted?: boolean;
  pendingTotal?: number | null;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
};

const HINGLISH_ALLERGEN_MAP: Record<string, string> = {
  moongfali: "peanut",
  moongphali: "peanut",
  mungfali: "peanut",
  doodh: "dairy",
  dudh: "dairy",
  anda: "egg",
  ande: "egg",
  jhinga: "shellfish",
  gehun: "gluten",
};

const KNOWN_ALLERGEN_WORDS =
  "peanuts?|nuts?|tree[-\\s]?nuts?|dairy|milk|lactose|soy(?:a)?|gluten|wheat|eggs?|shellfish|prawns?|crabs?|shrimp|fish|moongfali|moongphali|mungfali|doodh|dudh|anda|ande|jhinga|gehun";

const CUISINE_PATTERNS: Array<{ cuisine: string; pattern: RegExp }> = [
  { cuisine: "South Indian", pattern: /\bsouth\s+indian\b/i },
  { cuisine: "North Indian", pattern: /\bnorth\s+indian\b/i },
  { cuisine: "Chinese", pattern: /\bchinese\b/i },
  { cuisine: "Biryani", pattern: /\bbiryanis?\b/i },
  { cuisine: "Desserts", pattern: /\b(desserts?|sweets?|meetha|mithai)\b/i },
  { cuisine: "Street Food", pattern: /\bstreet\s+food\b/i },
  { cuisine: "Healthy", pattern: /\bhealthy\b/i },
  { cuisine: "Seafood", pattern: /\bseafood\b/i },
];

// Multi-word and single-word dish keywords ordered longest-first
const DISH_KEYWORDS = [
  "paneer butter masala",
  "mysore masala dosa",
  "veg hakka noodles",
  "egg fried rice",
  "chicken biryani",
  "paneer biryani",
  "mutton biryani",
  "veg biryani",
  "masala dosa",
  "kadai paneer",
  "chole bhature",
  "palak paneer",
  "gulab jamun",
  "fruit custard",
  "chocolate brownie",
  "peanut chikki",
  "hakka noodles",
  "prawn curry",
  "crab masala",
  "fried rice",
  "lemon rice",
  "idli sambar",
  "medu vada",
  "rava upma",
  "dal makhani",
  "dal tadka",
  "butter chicken",
  "chettinad chicken",
  "gobi manchurian",
  "paneer tikka",
  "spring roll",
  "fish fry",
  "rasmalai",
  "biryani",
  "noodles",
  "manchurian",
  "paneer",
  "chicken",
  "prawn",
  "crab",
  "fish",
  "dosa",
  "idli",
  "upma",
  "vada",
  "chole",
  "dal",
  "curry",
  "chaat",
  "samosa",
  "momos",
  "pav bhaji",
  "salad",
  "soup",
  "bowl",
  "khichdi",
  "paratha",
  "roti",
  "naan",
  "rice",
];

const GENERIC_RESTAURANT_WORDS = new Set([
  "a",
  "an",
  "the",
  "any",
  "some",
  "here",
  "there",
  "restaurant",
  "restaurants",
  "place",
  "menu",
  "cart",
  "it",
  "home",
  "work",
  "office",
]);

function parseNumberToken(token: string | undefined): number | undefined {
  if (!token) return undefined;
  const lower = token.trim().toLowerCase();
  if (lower in NUMBER_WORDS) return NUMBER_WORDS[lower];
  const parsed = Number(lower);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 20) return parsed;
  return undefined;
}

function mapAllergenWord(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[-_]+/g, " ");
  return HINGLISH_ALLERGEN_MAP[cleaned] ?? cleaned;
}

export function parseMessageSignals(text: string): ParsedMessageSignals {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();

  const isHinglish =
    /\b(haan|hanji|nahi|kar do|kardo|bina|teekha|kam teekha|halka|ke andar|mein|meetha|khana|nashta|rehne do|mat karo|shakahari|pakka|order karo|moongfali|doodh|anda)\b/i.test(
      lower
    );

  // 1. Budget (maxTotal)
  let maxTotal: number | undefined;
  const budgetAfter =
    /(?:under|below|within|less\s+than|max(?:imum)?|up\s*to|upto|budget(?:\s+of)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\b(?!\s*(?:min|minute|mins|km|sec))/i.exec(
      lower
    );
  const budgetBefore =
    /\b(\d{2,5})\s*(?:ke\s+andar|se\s+kam|tak|rupees?(?:\s*max)?|inr|rs\.?)\b/i.exec(
      lower
    );
  if (budgetAfter) {
    maxTotal = Number(budgetAfter[1]);
  } else if (budgetBefore) {
    maxTotal = Number(budgetBefore[1]);
  } else {
    const rupeeOnly = /₹\s*(\d{2,5})\b/.exec(lower);
    if (rupeeOnly) maxTotal = Number(rupeeOnly[1]);
  }

  // 2. Delivery ETA (maxEtaMinutes)
  let maxEtaMinutes: number | undefined;
  const etaEn =
    /(?:arrives?\s+in|deliver(?:ed|y)?\s+in|within|under|in)\s+(\d{1,3})\s*(?:min(?:ute)?s?)\b/i.exec(
      lower
    );
  const etaHi = /\b(\d{1,3})\s*(?:min(?:ute)?s?)\s*(?:mein|me|ke\s+andar)\b/i.exec(
    lower
  );
  if (etaEn) {
    maxEtaMinutes = Number(etaEn[1]);
  } else if (etaHi) {
    maxEtaMinutes = Number(etaHi[1]);
  }

  // 3. Allergens
  const rawAllergens: string[] = [];
  const prefixAllergenRegex = new RegExp(
    `\\b(?:no|without|allergic\\s+to|avoid|exclude|bina)\\s+(${KNOWN_ALLERGEN_WORDS})\\b`,
    "gi"
  );
  for (const match of lower.matchAll(prefixAllergenRegex)) {
    rawAllergens.push(mapAllergenWord(match[1]));
  }
  const suffixAllergenRegex = new RegExp(
    `\\b(${KNOWN_ALLERGEN_WORDS})[-\\s]+(?:free|allergy)\\b`,
    "gi"
  );
  for (const match of lower.matchAll(suffixAllergenRegex)) {
    rawAllergens.push(mapAllergenWord(match[1]));
  }
  if (/\beggless\b/i.test(lower)) {
    rawAllergens.push("egg");
  }
  const excludeAllergens = normalizeAllergens(rawAllergens);

  // 4. Diet (tightening-only downstream)
  let diet: Diet | undefined;
  if (/\bjain\b/i.test(lower)) {
    diet = "jain";
  } else if (
    /\b(vegetarian|pure\s+veg|veg\s+only|i\s+am\s+veg|i'm\s+veg|shakahari)\b/i.test(
      lower
    )
  ) {
    diet = "veg";
  } else if (/\beggetarian\b/i.test(lower)) {
    diet = "eggetarian";
  }

  // 5. Spice level
  let minSpice: number | undefined;
  let maxSpice: number | undefined;
  const hasLessSpice =
    /\b(less\s+spicy|not\s+(?:so\s+|too\s+)?spicy|non[- ]?spicy|mild(?:er)?|kam\s+teekha|light|halka)\b/i.test(
      lower
    );
  const hasVerySpice =
    /\b(very\s+spicy|extra\s+spicy|super\s+spicy|bahut\s+teekha)\b/i.test(lower);
  const hasSpicy = /\b(spicy|teekha|chatpata|masaledar)\b/i.test(lower);

  if (hasLessSpice) {
    maxSpice = 2;
  } else if (hasVerySpice) {
    minSpice = 5;
  } else if (hasSpicy) {
    minSpice = 4;
  }

  const numWordAlt = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|char|chaar|paanch|panch)";
  const makeTargetQtyRegex = new RegExp(
    `\\bmake\\s+(?:it|the\\s+[a-z][a-z\\s]{1,30}?)\\s+${numWordAlt}\\b`,
    "i"
  );

  // 6. Edit intents
  let editIntent: EditIntent | undefined;
  let quantityDelta: number | undefined;
  if (
    /\b(remove\s+it|delete\s+it|clear\s+(?:the\s+)?cart|hata\s+do)\b/i.test(
      lower
    )
  ) {
    editIntent = "remove_item";
  } else if (
    /\b(swap|replace|switch|change)\b/i.test(lower) &&
    hasLessSpice
  ) {
    editIntent = "less_spicy_swap";
  } else if (
    /\b(less\s+spicy|milder|kam\s+teekha)\b/i.test(lower) &&
    !/\b(order|get\s+me|want|find|search|lunch|dinner|breakfast)\b/i.test(lower)
  ) {
    editIntent = "less_spicy_swap";
  } else if (
    /\b(make\s+it|change\s+(?:the\s+)?quantity|set\s+(?:the\s+)?quantity|double\s+it)\b/i.test(
      lower
    ) ||
    makeTargetQtyRegex.test(lower) ||
    /\b(?:ek|do|teen|char|chaar|paanch|panch|\d{1,2})\s+kar\s+do\b/i.test(lower) ||
    /\badd\s+(one|two|three|1|2|3)\s*(?:more)?\b/i.test(lower)
  ) {
    editIntent = "quantity_edit";
    const addMatch = /\badd\s+(one|two|three|1|2|3)(?:\s+more)?\b/i.exec(lower);
    if (addMatch) {
      quantityDelta = parseNumberToken(addMatch[1]) ?? 1;
    }
  }

  // 7. Quantity (careful not to capture prices, minutes, or restaurant numbers like "Spice House 7")
  let quantity: number | undefined;
  const qtyPatterns = [
    makeTargetQtyRegex,
    new RegExp(`\\b(?:for|qty|quantity)\\s*[:=]?\\s*${numWordAlt}\\b`, "i"),
    new RegExp(`\\b${numWordAlt}\\s+(?:plates?|orders?|pcs?|pieces?|bowls?|servings?|x)\\b`, "i"),
    new RegExp(`\\b(?:order|get\\s+me|want|give\\s+me)\\s+${numWordAlt}\\s+(?!from\\b|under\\b|below\\b|min|rupee|rs|inr)[a-z]`, "i"),
    new RegExp(`\\b${numWordAlt}\\s+kar\\s+do\\b`, "i"),
  ];
  if (/\bdouble\s+it\b/i.test(lower)) {
    quantity = 2;
  } else {
    for (const pattern of qtyPatterns) {
      const m = pattern.exec(lower);
      const val = parseNumberToken(m?.[1]);
      if (val !== undefined) {
        quantity = val;
        break;
      }
    }
  }

  // 8. Restaurant target (e.g., "order from Spice House 7, whatever they recommend")
  let restaurantQuery: string | undefined;
  const restMatch =
    /\b(?:from|at)\s+([a-z0-9][a-z0-9\s&'-]{1,40}?)(?:,|\.|\bwhatever\b|\bplease\b|\bpls\b|\bunder\b|\bfor\b|$)/i.exec(
      trimmed
    );
  if (restMatch) {
    const candidate = restMatch[1].trim();
    const firstWord = candidate.toLowerCase().split(/\s+/)[0] ?? "";
    if (
      candidate.length >= 3 &&
      !GENERIC_RESTAURANT_WORDS.has(firstWord) &&
      !/^\d/.test(candidate)
    ) {
      restaurantQuery = candidate;
    }
  }

  // 9. Cuisine
  let cuisine: string | undefined;
  for (const entry of CUISINE_PATTERNS) {
    if (entry.pattern.test(lower)) {
      cuisine = entry.cuisine;
      break;
    }
  }

  // 10. Specific dish query
  let query: string | undefined;
  for (const keyword of DISH_KEYWORDS) {
    const escaped = keyword.replace(/\s+/g, "\\s+");
    const re = new RegExp(`\\b${escaped}s?\\b`, "i");
    if (re.test(lower)) {
      // Avoid setting query="biryani" redundantly if cuisine is already "Biryani" with no modifier
      if (keyword === "biryani" && cuisine === "Biryani") continue;
      query = keyword;
      break;
    }
  }

  // If a dessert item was specifically requested (e.g. "gulab jamun"), keep both cuisine & query
  if (
    !cuisine &&
    query &&
    ["gulab jamun", "rasmalai", "fruit custard", "chocolate brownie", "peanut chikki"].includes(
      query
    )
  ) {
    cuisine = "Desserts";
  }

  // 11. "Your usual?" detection, food signal, new request vs refinement, ambiguity
  const isUsualRequest =
    /\b(my\s+usual|order\s+(?:my\s+)?usual|the\s+usual|same\s+as\s+usual|repeat\s+(?:my\s+)?(?:last|usual)\s+order|mera\s+usual)\b/i.test(
      lower
    );

  const hasMealOrTasteWord =
    /\b(lunch|dinner|breakfast|snack|khana|nashta|food|meal|eat|hungry|bhookh)\b/i.test(
      lower
    );

  const hasFoodSignal = Boolean(
    isUsualRequest ||
      cuisine ||
      query ||
      restaurantQuery ||
      diet ||
      minSpice !== undefined ||
      maxSpice !== undefined ||
      maxTotal !== undefined ||
      maxEtaMinutes !== undefined ||
      excludeAllergens.length > 0 ||
      hasMealOrTasteWord
  );

  // If user says "something nice" / "surprise me" with no food signal or edit intent -> ambiguous
  const isAmbiguous = !hasFoodSignal && !editIntent;

  // A new food request is when user mentions food/cuisine/dish/restaurant/meal/usual.
  // Pure constraint tweaks (e.g. "under 250", "no soy") refine the active conversation instead of wiping prior spice/ETA.
  const isNewFoodRequest =
    !editIntent &&
    Boolean(
      isUsualRequest ||
        cuisine ||
        query ||
        restaurantQuery ||
        hasMealOrTasteWord
    );

  return {
    maxTotal,
    maxEtaMinutes,
    excludeAllergens,
    diet,
    minSpice,
    maxSpice,
    quantity,
    quantityDelta,
    cuisine,
    query,
    restaurantQuery,
    editIntent,
    isUsualRequest,
    hasFoodSignal,
    isNewFoodRequest,
    isAmbiguous,
    isHinglish,
  };
}

export function normalizeStoredConstraints(
  raw: Record<string, unknown> | null | undefined
): ConversationConstraints {
  const src = raw ?? {};
  const allergens = Array.isArray(src.allergens)
    ? normalizeAllergens(src.allergens.filter((x): x is string => typeof x === "string"))
    : [];
  const diet =
    src.diet === "veg" ||
    src.diet === "jain" ||
    src.diet === "eggetarian" ||
    src.diet === "nonveg"
      ? src.diet
      : null;

  return {
    allergens,
    diet,
    maxTotal: typeof src.maxTotal === "number" ? src.maxTotal : null,
    maxEtaMinutes:
      typeof src.maxEtaMinutes === "number" ? src.maxEtaMinutes : null,
    minSpice: typeof src.minSpice === "number" ? src.minSpice : null,
    maxSpice: typeof src.maxSpice === "number" ? src.maxSpice : null,
    quantity: typeof src.quantity === "number" ? src.quantity : null,
    highValuePrompted: Boolean(src.highValuePrompted),
    pendingTotal: typeof src.pendingTotal === "number" ? src.pendingTotal : null,
  };
}

export function mergeConversationConstraints(
  prev: ConversationConstraints | null,
  parsed: ParsedMessageSignals,
  profileDiet: Diet
): ConversationConstraints {
  // Allergens ALWAYS accumulate and diet ONLY tightens across turns
  const allergens = normalizeAllergens([
    ...(prev?.allergens ?? []),
    ...parsed.excludeAllergens,
  ]);
  const baseDiet = prev?.diet ? stricterDiet(profileDiet, prev.diet) : profileDiet;
  const diet = parsed.diet ? stricterDiet(baseDiet, parsed.diet) : baseDiet;

  if (parsed.isNewFoodRequest) {
    // Budget, ETA, spice, quantity reset on a new food request
    return {
      allergens,
      diet,
      maxTotal: parsed.maxTotal ?? null,
      maxEtaMinutes: parsed.maxEtaMinutes ?? null,
      minSpice: parsed.minSpice ?? null,
      maxSpice: parsed.maxSpice ?? null,
      quantity: parsed.quantity ?? null,
      highValuePrompted: false,
      pendingTotal: null,
    };
  }

  // Cart edit: preserve budget/ETA unless explicitly changed
  return {
    allergens,
    diet,
    maxTotal: parsed.maxTotal ?? prev?.maxTotal ?? null,
    maxEtaMinutes: parsed.maxEtaMinutes ?? prev?.maxEtaMinutes ?? null,
    minSpice:
      parsed.editIntent === "less_spicy_swap"
        ? null
        : (parsed.minSpice ?? prev?.minSpice ?? null),
    maxSpice:
      parsed.editIntent === "less_spicy_swap"
        ? (parsed.maxSpice ?? 2)
        : (parsed.maxSpice ?? prev?.maxSpice ?? null),
    quantity: parsed.quantity ?? prev?.quantity ?? null,
    highValuePrompted: false,
    pendingTotal: null,
  };
}
