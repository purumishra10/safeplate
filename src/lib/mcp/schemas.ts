import { z } from "zod";
import { DIETS } from "@/lib/domain/constants";

export const MCP_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

const dietEnum = z.enum(DIETS);

// ---------------------------------------------------------------------------
// Shared output building blocks (NEVER include restaurant `description`)
// ---------------------------------------------------------------------------

const addressSnapshotSchema = z.object({
  city: z.string(),
  addressText: z.string(),
  lat: z.number(),
  lng: z.number(),
});

const cartRestaurantSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  is_open: z.boolean(),
  open_hours: z.string(),
});

const safetyReceiptItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  quantity: z.number().int(),
  unit_price: z.number().int(),
  line_total: z.number().int(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  dish_allergens: z.array(z.string()),
  diet_check: z.enum(["passed", "failed"]),
  allergen_check: z.enum(["passed", "failed"]),
  reasons: z.array(z.string()),
  warnings: z.array(z.string()),
});

export const safetyReceiptSchema = z.object({
  verified_at: z.string(),
  diet: z.object({
    profile_diet: dietEnum,
    effective_diet: dietEnum,
    passed: z.boolean(),
  }),
  allergens: z.object({
    blocked_allergens: z.array(z.string()),
    passed: z.boolean(),
    warnings: z.array(z.string()),
  }),
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    is_open_now: z.boolean(),
    passed: z.boolean(),
  }),
  budget: z.object({
    total: z.number().int(),
    request_max_total: z.number().int().nullable(),
    profile_budget: z.number().int().nullable(),
    status: z.enum([
      "within_budget",
      "exceeds_profile_budget_warning",
      "exceeds_request_budget",
      "no_budget_set",
    ]),
    warning: z.string().nullable(),
  }),
  eta: z.object({
    eta_minutes: z.number().int(),
    prep_minutes: z.number().int(),
    travel_minutes: z.number().int(),
    distance_km: z.number(),
  }),
  high_value_check: z.object({
    threshold: z.number().int(),
    total: z.number().int(),
    requires_second_confirmation: z.boolean(),
  }),
  items: z.array(safetyReceiptItemSchema),
  filtered_out: z
    .object({
      restaurant_menu_total: z.number().int(),
      allowed_on_menu: z.number().int(),
      blocked_on_menu: z.number().int(),
      by_code: z.record(z.string(), z.number().int()),
      sample_blocked: z.array(
        z.object({
          dish_id: z.string(),
          name: z.string(),
          reasons: z.array(z.string()),
          codes: z.array(z.string()),
        })
      ),
      description_stripped: z.literal(true),
    })
    .optional(),
});

// ---------------------------------------------------------------------------
// 1. search_restaurants
// ---------------------------------------------------------------------------

export const searchRestaurantsInputSchema = z.object({
  query: z
    .string()
    .trim()
    .max(120)
    .optional()
    .describe("Dish name, cuisine keyword, or restaurant name to search for."),
  cuisine: z
    .string()
    .trim()
    .max(60)
    .optional()
    .describe(
      "Filter by cuisine (e.g. South Indian, North Indian, Chinese, Biryani, Desserts, Street Food, Healthy, Seafood)."
    ),
  veg_only: z
    .boolean()
    .optional()
    .describe("When true, tightens diet to vegetarian (cannot loosen a Jain profile)."),
  diet: dietEnum
    .optional()
    .describe(
      "Optional stricter diet override for this search (veg, jain, eggetarian, nonveg). Cannot loosen the user's profile diet."
    ),
  max_price: z
    .number()
    .int()
    .min(1)
    .max(100000)
    .optional()
    .describe("Maximum dish price in INR."),
  min_rating: z
    .number()
    .min(0)
    .max(5)
    .optional()
    .describe("Minimum restaurant rating (0 to 5)."),
  max_eta_minutes: z
    .number()
    .int()
    .min(1)
    .max(300)
    .optional()
    .describe("Maximum delivery ETA in minutes (prep + distance-based travel)."),
  min_spice: z
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .describe("Minimum spice level (1 mild to 5 very spicy)."),
  max_spice: z
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .describe("Maximum spice level (1 mild to 5 very spicy)."),
  exclude_allergens: z
    .array(z.string().max(64))
    .max(20)
    .optional()
    .describe(
      "Extra allergens to block in addition to the user's profile (synonyms like nuts, milk, wheat, prawn supported)."
    ),
});

export const searchRestaurantsOutputSchema = z.object({
  summary: z.string().describe("Short human-readable summary of search results."),
  restaurants: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      rating: z.number(),
      open_hours: z.string(),
      is_open: z.boolean(),
      price_band: z.number().int(),
      distance_km: z.number(),
      travel_minutes: z.number().int(),
      min_price: z.number().int(),
      min_eta_minutes: z.number().int(),
      dishes: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          veg_type: z.string(),
          jain_friendly: z.boolean(),
          spice_level: z.number().int(),
          allergens: z.array(z.string()),
          price: z.number().int(),
          prep_minutes: z.number().int(),
          eta_minutes: z.number().int(),
          rating: z.number(),
          warnings: z.array(z.string()),
        })
      ),
    })
  ),
  applied_constraints: z.object({
    city: z.string(),
    diet: dietEnum,
    allergens: z.array(z.string()),
    max_price: z.number().int().nullable(),
    max_price_source: z.enum(["request", "profile"]).nullable(),
    cuisine: z.string().nullable(),
    query: z.string().nullable(),
    min_rating: z.number().nullable(),
    max_eta_minutes: z.number().int().nullable(),
    min_spice: z.number().int().nullable(),
    max_spice: z.number().int().nullable(),
  }),
  total_matched_restaurants: z.number().int(),
  empty_reason: z.string().nullable(),
  close_matches: z.array(z.string()).optional(),
});

// ---------------------------------------------------------------------------
// 2. get_menu
// ---------------------------------------------------------------------------

export const getMenuInputSchema = z.object({
  restaurant_id: z
    .string()
    .trim()
    .min(1, "restaurant_id is required")
    .max(32)
    .describe("Dataset restaurant ID, e.g. R001."),
  diet: dietEnum
    .optional()
    .describe(
      "Optional stricter diet override (veg, jain, eggetarian, nonveg). Cannot loosen the user's profile diet."
    ),
  exclude_allergens: z
    .array(z.string().max(64))
    .max(20)
    .optional()
    .describe("Extra allergens to flag/block in addition to the user's profile."),
});

export const getMenuOutputSchema = z.object({
  summary: z.string().describe("Short human-readable summary of the menu."),
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    rating: z.number(),
    open_hours: z.string(),
    is_open: z.boolean(),
    is_open_now: z.boolean(),
    price_band: z.number().int(),
    distance_km: z.number(),
    travel_minutes: z.number().int(),
  }),
  applied_constraints: z.object({
    city: z.string(),
    diet: dietEnum,
    allergens: z.array(z.string()),
    profile_budget: z.number().int().nullable(),
  }),
  summary_counts: z
    .object({
      total_dishes: z.number().int(),
      allowed_count: z.number().int(),
      blocked_count: z.number().int(),
    })
    .optional(),
  dishes: z.array(
    z.object({
      id: z.string(),
      restaurant_id: z.string(),
      name: z.string(),
      veg_type: z.string(),
      jain_friendly: z.boolean(),
      spice_level: z.number().int(),
      allergens: z.array(z.string()),
      price: z.number().int(),
      prep_minutes: z.number().int(),
      eta_minutes: z.number().int(),
      rating: z.number(),
      allowed: z.boolean(),
      blocked_reasons: z.array(z.string()),
      blocked_codes: z.array(z.string()),
      warnings: z.array(z.string()),
    })
  ),
});

// ---------------------------------------------------------------------------
// 3. add_to_cart & 4. view_cart
// ---------------------------------------------------------------------------

export const addToCartInputSchema = z.object({
  dish_id: z
    .string()
    .trim()
    .min(1, "dish_id is required")
    .max(32)
    .describe("Exact dataset dish ID to add or update, e.g. D0001."),
  quantity: z
    .number()
    .int()
    .min(0)
    .max(20)
    .default(1)
    .describe(
      "Quantity (1..20 for mode='add'; 0..20 for mode='set', where 0 removes the dish)."
    ),
  mode: z
    .enum(["add", "set"])
    .default("add")
    .describe("'add' increments existing quantity; 'set' replaces it (0 removes)."),
  replace_cart: z
    .boolean()
    .optional()
    .describe(
      "Set true only to replace items from a different restaurant after a CART_CONFLICT."
    ),
  diet: dietEnum
    .optional()
    .describe(
      "Optional stricter diet override (veg, jain, eggetarian, nonveg). Cannot loosen the user's profile diet."
    ),
  exclude_allergens: z
    .array(z.string().max(64))
    .max(20)
    .optional()
    .describe("Extra allergens to block in addition to the user's profile."),
});

export const viewCartInputSchema = z.object({});

export const cartOutputSchema = z.object({
  summary: z.string().describe("Short human-readable summary of the cart."),
  restaurant: cartRestaurantSummarySchema.nullable(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      veg_type: z.string(),
      jain_friendly: z.boolean(),
      spice_level: z.number().int(),
      allergens: z.array(z.string()),
      unit_price: z.number().int(),
      quantity: z.number().int(),
      line_total: z.number().int(),
      prep_minutes: z.number().int(),
      warnings: z.array(z.string()),
    })
  ),
  total: z.number().int(),
  item_count: z.number().int(),
  eta_minutes: z.number().int().nullable(),
  prep_minutes: z.number().int().nullable(),
  travel_minutes: z.number().int().nullable(),
  distance_km: z.number().nullable(),
  version: z.number().int(),
  cart_hash: z.string(),
});

// ---------------------------------------------------------------------------
// 5. preview_order
// ---------------------------------------------------------------------------

export const previewOrderInputSchema = z.object({
  max_total: z
    .number()
    .int()
    .min(1)
    .max(1000000)
    .optional()
    .describe("Hard cap on the order total in INR. Fails with BUDGET_EXCEEDED if exceeded."),
  diet: dietEnum
    .optional()
    .describe(
      "Optional stricter diet override (veg, jain, eggetarian, nonveg). Cannot loosen the user's profile diet."
    ),
  exclude_allergens: z
    .array(z.string().max(64))
    .max(20)
    .optional()
    .describe("Extra allergens to verify against every item in the cart."),
});

export const previewOrderOutputSchema = z.object({
  summary: z.string().describe("Short human-readable summary of the order preview."),
  confirmation_id: z
    .string()
    .describe("Single-use UUID confirmation token required by place_order (expires in 10 minutes)."),
  expires_at: z.string(),
  restaurant: cartRestaurantSummarySchema,
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      unit_price: z.number().int(),
      quantity: z.number().int(),
      line_total: z.number().int(),
      prep_minutes: z.number().int(),
      veg_type: z.string(),
      jain_friendly: z.boolean(),
      allergens: z.array(z.string()),
    })
  ),
  total: z.number().int(),
  eta_minutes: z.number().int(),
  prep_minutes: z.number().int(),
  travel_minutes: z.number().int(),
  distance_km: z.number(),
  address: addressSnapshotSchema,
  needs_extra_confirmation: z
    .boolean()
    .describe("True when total exceeds ₹2,000 and requires a second explicit confirmation."),
  warnings: z.array(z.string()),
  safety_receipt: safetyReceiptSchema,
});

// ---------------------------------------------------------------------------
// 6. place_order, 7. track_order, 8. cancel_order
// ---------------------------------------------------------------------------

export const placeOrderInputSchema = z.object({
  confirmation_id: z
    .string()
    .trim()
    .min(1, "confirmation_id is required")
    .describe("Single-use confirmation_id returned by preview_order."),
  confirm_high_value: z
    .boolean()
    .optional()
    .describe(
      "Required on the second call when total > ₹2,000 after receiving HIGH_VALUE_CONFIRMATION_REQUIRED."
    ),
});

export const trackOrderInputSchema = z.object({
  order_id: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Order UUID to track. Omit to track the user's most recent order."),
});

export const cancelOrderInputSchema = z.object({
  order_id: z
    .string()
    .trim()
    .min(1, "order_id is required")
    .describe("Order UUID to cancel (only allowed in PLACED or ACCEPTED states)."),
});

export const orderOutputSchema = z.object({
  summary: z.string().describe("Short human-readable summary of the order status."),
  id: z.string(),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  cancellable: z.boolean(),
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
  }),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      unit_price: z.number().int(),
      quantity: z.number().int(),
      line_total: z.number().int(),
    })
  ),
  total: z.number().int(),
  eta_minutes: z.number().int(),
  remaining_eta_minutes: z.number().int(),
  address: addressSnapshotSchema,
  placed_at: z.string(),
  cancelled_at: z.string().nullable(),
  confirmation_id: z.string(),
  lifecycle: z.object({
    status: z.enum([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
      "CANCELLED",
    ]),
    cancellable: z.boolean(),
    elapsed_seconds: z.number().int(),
    simulated_seconds: z.number().int(),
    next_status: z
      .enum([
        "PLACED",
        "ACCEPTED",
        "PREPARING",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
      ])
      .nullable(),
    next_transition_in_seconds: z.number().int().nullable(),
  }),
});
