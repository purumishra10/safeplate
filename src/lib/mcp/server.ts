import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { ZodError, type z } from "zod";
import { getCart, mutateCart } from "@/lib/domain/cart";
import { previewOrder } from "@/lib/domain/confirm";
import { DomainError, errorEnvelope } from "@/lib/domain/errors";
import { cancelOrder, getOrderForUser, placeOrder } from "@/lib/domain/orders";
import {
  getRestaurantMenuForUser,
  searchRestaurantsForUser,
} from "@/lib/domain/search";
import {
  addToCartInputSchema,
  cancelOrderInputSchema,
  cartOutputSchema,
  getMenuInputSchema,
  getMenuOutputSchema,
  orderOutputSchema,
  placeOrderInputSchema,
  previewOrderInputSchema,
  previewOrderOutputSchema,
  searchRestaurantsInputSchema,
  searchRestaurantsOutputSchema,
  trackOrderInputSchema,
  viewCartInputSchema,
} from "./schemas";

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const CART_EDIT_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const DESTRUCTIVE_ACTION_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;

export function formatMcpError(err: unknown) {
  let envelope;
  if (err instanceof DomainError) {
    envelope = err.toEnvelope();
  } else if (err instanceof ZodError) {
    envelope = errorEnvelope(
      "VALIDATION",
      err.issues[0]?.message || "Invalid tool arguments",
      err.issues
    );
  } else {
    console.error("Unhandled MCP tool error:", err);
    envelope = errorEnvelope("VALIDATION", "Unexpected tool execution error");
  }

  // Omit structuredContent on errors so strict outputSchema validators pass cleanly.
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: JSON.stringify(envelope) }],
  };
}

export function formatMcpSuccess<T extends Record<string, unknown>>(
  schema: z.ZodType<T>,
  payload: T
) {
  const parsed = schema.parse(payload);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(parsed) }],
    structuredContent: parsed,
  };
}

export function createTwiggyMcpServer(userId: string): McpServer {
  const server = new McpServer({
    name: "twiggy",
    version: "1.0.0",
  });

  // 1. search_restaurants
  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search open restaurants and safe dishes in the authenticated user's city. Profile diet and allergen rules are always enforced in code. Restaurant descriptions are never searched or returned.",
      inputSchema: searchRestaurantsInputSchema,
      outputSchema: searchRestaurantsOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        const result = await searchRestaurantsForUser(userId, {
          query: args.query,
          cuisine: args.cuisine,
          vegOnly: args.veg_only,
          diet: args.diet,
          maxPrice: args.max_price,
          minRating: args.min_rating,
          maxEtaMinutes: args.max_eta_minutes,
          minSpice: args.min_spice,
          maxSpice: args.max_spice,
          excludeAllergens: args.exclude_allergens,
        });

        const summary =
          result.restaurants.length > 0
            ? `Found ${result.total_matched_restaurants} matching restaurant(s) (showing top ${result.restaurants.length}).`
            : result.empty_reason || "No matching safe dishes found.";

        return formatMcpSuccess(searchRestaurantsOutputSchema, {
          summary,
          ...result,
        });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  // 2. get_menu
  server.registerTool(
    "get_menu",
    {
      title: "Get Restaurant Menu",
      description:
        "Fetch the full menu for a restaurant with allowed/blocked safety flags for the authenticated user. Restaurant descriptions are never returned.",
      inputSchema: getMenuInputSchema,
      outputSchema: getMenuOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        const menu = await getRestaurantMenuForUser(
          userId,
          args.restaurant_id,
          undefined,
          {
            diet: args.diet,
            excludeAllergens: args.exclude_allergens,
          }
        );
        const summary = `${menu.restaurant.name} (${menu.restaurant.id}): ${menu.summary.allowed_count} allowed / ${menu.summary.total_dishes} total dishes.`;

        return formatMcpSuccess(getMenuOutputSchema, {
          summary,
          restaurant: menu.restaurant,
          applied_constraints: menu.applied_constraints,
          summary_counts: menu.summary,
          dishes: menu.dishes,
        });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  // 3. add_to_cart
  server.registerTool(
    "add_to_cart",
    {
      title: "Add or Update Cart Item",
      description:
        "Add a safe dish by exact dish_id to the user's cart, or update/remove it using mode='set' (quantity=0 removes). Enforces diet, allergen, open-status, city, and single-restaurant rules.",
      inputSchema: addToCartInputSchema,
      outputSchema: cartOutputSchema,
      annotations: CART_EDIT_ANNOTATIONS,
    },
    async (args) => {
      try {
        const cart = await mutateCart(userId, {
          dishId: args.dish_id,
          quantity: args.quantity,
          mode: args.mode,
          replaceCart: args.replace_cart,
          diet: args.diet,
          excludeAllergens: args.exclude_allergens,
        });
        const summary =
          cart.items.length > 0 && cart.restaurant
            ? `Cart updated (${cart.restaurant.name}): ${cart.item_count} item(s), total ₹${cart.total}, ETA ${cart.eta_minutes} min.`
            : "Cart is now empty.";

        return formatMcpSuccess(cartOutputSchema, { summary, ...cart });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  // 4. view_cart
  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description: "Inspect the authenticated user's current cart, total, and ETA.",
      inputSchema: viewCartInputSchema,
      outputSchema: cartOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        const cart = await getCart(userId);
        const summary =
          cart.items.length > 0 && cart.restaurant
            ? `Cart at ${cart.restaurant.name}: ${cart.item_count} item(s), total ₹${cart.total}, ETA ${cart.eta_minutes} min.`
            : "Cart is empty.";

        return formatMcpSuccess(cartOutputSchema, { summary, ...cart });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  // 5. preview_order
  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description:
        "Re-validate every cart item against safety rules and budget caps, return a safety_receipt, and issue a single-use confirmation_id valid for 10 minutes. Always call this before place_order.",
      inputSchema: previewOrderInputSchema,
      outputSchema: previewOrderOutputSchema,
      annotations: CART_EDIT_ANNOTATIONS,
    },
    async (args) => {
      try {
        const preview = await previewOrder(userId, {
          maxTotal: args.max_total,
          diet: args.diet,
          excludeAllergens: args.exclude_allergens,
        });
        const extraNote = preview.needs_extra_confirmation
          ? " High-value order (>₹2,000): requires a second explicit confirmation."
          : "";
        const summary = `Preview ready for ${preview.restaurant.name}: ₹${preview.total}, ETA ${preview.eta_minutes} min. Confirmation ${preview.confirmation_id}.${extraNote}`;

        return formatMcpSuccess(previewOrderOutputSchema, {
          summary,
          ...preview,
        });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  // 6. place_order
  server.registerTool(
    "place_order",
    {
      title: "Place Order",
      description:
        "Place an order using a valid, unexpired, unused confirmation_id from preview_order. Orders strictly above ₹2,000 require a second confirmation call with confirm_high_value=true after HIGH_VALUE_CONFIRMATION_REQUIRED.",
      inputSchema: placeOrderInputSchema,
      outputSchema: orderOutputSchema,
      annotations: DESTRUCTIVE_ACTION_ANNOTATIONS,
    },
    async (args) => {
      try {
        const order = await placeOrder(userId, {
          confirmationId: args.confirmation_id,
          confirmHighValue: args.confirm_high_value,
        });
        const summary = `Order ${order.id} placed at ${order.restaurant.name} for ₹${order.total}. Status: ${order.status}, ETA ${order.eta_minutes} min.`;

        return formatMcpSuccess(orderOutputSchema, { summary, ...order });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  // 7. track_order
  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description:
        "Track the status and remaining ETA of an order. Omit order_id to track the authenticated user's most recent order.",
      inputSchema: trackOrderInputSchema,
      outputSchema: orderOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        const order = await getOrderForUser(userId, args.order_id);
        const summary = `Order ${order.id} (${order.restaurant.name}): ${order.status}, total ₹${order.total}, cancellable=${order.cancellable}.`;

        return formatMcpSuccess(orderOutputSchema, { summary, ...order });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  // 8. cancel_order
  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description:
        "Cancel an order belonging to the authenticated user. Only allowed while status is PLACED or ACCEPTED.",
      inputSchema: cancelOrderInputSchema,
      outputSchema: orderOutputSchema,
      annotations: DESTRUCTIVE_ACTION_ANNOTATIONS,
    },
    async (args) => {
      try {
        const order = await cancelOrder(userId, args.order_id);
        const summary = `Order ${order.id} cancelled.`;

        return formatMcpSuccess(orderOutputSchema, { summary, ...order });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  return server;
}

export const mcpHandler = createMcpHandler(
  (ctx) => {
    const userId = ctx.authInfo?.clientId;
    if (!userId) {
      throw new DomainError(
        "UNAUTHORIZED",
        "Authenticated user context is missing",
        401
      );
    }
    return createTwiggyMcpServer(userId);
  },
  {
    legacy: "stateless",
  }
);
