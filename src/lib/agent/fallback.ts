import type { CartView } from "@/lib/domain/cart";
import type { PreviewOrderResult } from "@/lib/domain/confirm";
import type { MenuResult, SearchResult } from "@/lib/domain/search";
import type {
  ConversationConstraints,
  ParsedMessageSignals,
} from "./constraints";

export interface McpToolCallResult<T = Record<string, unknown>> {
  isError: boolean;
  data: T;
  blockReason?: string;
}

export type NonPlacementToolName =
  | "search_restaurants"
  | "get_menu"
  | "add_to_cart"
  | "view_cart"
  | "preview_order"
  | "track_order"
  | "cancel_order";

export type SafeMcpCaller = <T = Record<string, unknown>>(
  toolName: NonPlacementToolName,
  args: Record<string, unknown>
) => Promise<McpToolCallResult<T>>;

function formatPreviewReply(preview: PreviewOrderResult, prefix = ""): string {
  const lines = preview.items.map(
    (item) => `- ${item.quantity}x ${item.name} (₹${item.line_total})`
  );
  const parts = [
    `${prefix}Here is your safe order preview from **${preview.restaurant.name}**:`,
    ...lines,
    `Total: **₹${preview.total}** · ETA: **${preview.eta_minutes} min** · Delivering to ${preview.address.addressText}`,
  ];
  if (preview.warnings.length > 0) {
    parts.push(`Note: ${preview.warnings.join(" ")}`);
  }
  if (preview.needs_extra_confirmation) {
    parts.push(
      `This order exceeds ₹2,000, so I'll ask you to confirm **twice** before placing it.`
    );
  }
  parts.push(`Reply **"yes"** to confirm and place this order, or tell me what to change.`);
  return parts.join("\n");
}

function formatAlternatives(alt: SearchResult | null): string {
  if (!alt || alt.restaurants.length === 0) return "";
  const suggestions: string[] = [];
  for (const r of alt.restaurants) {
    for (const d of r.dishes) {
      suggestions.push(`${d.name} from ${r.name} (₹${d.price}, ETA ${d.eta_minutes} min)`);
      if (suggestions.length >= 3) break;
    }
    if (suggestions.length >= 3) break;
  }
  if (suggestions.length === 0) return "";
  return `\n\nSafe alternatives available right now:\n${suggestions.map((s) => `- ${s}`).join("\n")}\nWould you like me to preview one of these instead?`;
}

function findTargetedCartItem(
  items: CartView["items"],
  query?: string
): { item: CartView["items"][number] | null; ambiguous: boolean } {
  if (items.length === 0) return { item: null, ambiguous: false };
  if (items.length === 1) return { item: items[0], ambiguous: false };
  if (query && query.trim().length > 0) {
    const q = query.trim().toLowerCase();
    const matches = items.filter((i) => i.name.toLowerCase().includes(q));
    if (matches.length === 1) {
      return { item: matches[0], ambiguous: false };
    }
  }
  return { item: null, ambiguous: true };
}

export async function runBasicModeFallback(params: {
  parsed: ParsedMessageSignals;
  constraints: ConversationConstraints;
  callTool: SafeMcpCaller;
  city: string;
}): Promise<{ reply: string; preview: PreviewOrderResult | null }> {
  const { parsed, constraints, callTool, city } = params;
  const tag = "[Basic mode] ";

  // 1. Remove item / clear cart
  if (parsed.editIntent === "remove_item") {
    const cartRes = await callTool<CartView>("view_cart", {});
    if (cartRes.isError || cartRes.data.items.length === 0) {
      return {
        reply: `${tag}Your cart is already empty. What would you like to order?`,
        preview: null,
      };
    }
    for (const item of cartRes.data.items) {
      await callTool("add_to_cart", {
        dish_id: item.dish_id,
        quantity: 0,
        mode: "set",
      });
    }
    return {
      reply: `${tag}I've cleared your cart. What would you like to order next?`,
      preview: null,
    };
  }

  // 2. Quantity edit ("make it two", "make the dosa two", "add one more")
  if (parsed.editIntent === "quantity_edit") {
    const cartRes = await callTool<CartView>("view_cart", {});
    if (cartRes.isError || cartRes.data.items.length === 0) {
      return {
        reply: `${tag}Your cart is empty right now. Which dish would you like me to add?`,
        preview: null,
      };
    }
    const target = findTargetedCartItem(cartRes.data.items, parsed.query);
    if (target.ambiguous || !target.item) {
      const names = cartRes.data.items.map((i) => i.name).join(", ");
      return {
        reply: `${tag}You have multiple items in your cart (${names}). Which item's quantity should I change?`,
        preview: null,
      };
    }

    const item = target.item;
    const newQty =
      parsed.quantityDelta !== undefined
        ? Math.min(20, item.quantity + parsed.quantityDelta)
        : (parsed.quantity ?? item.quantity);

    const addRes = await callTool<CartView>("add_to_cart", {
      dish_id: item.dish_id,
      quantity: newQty,
      mode: "set",
    });
    if (addRes.isError) {
      return {
        reply: `${tag}I couldn't update the quantity: ${addRes.blockReason || "invalid quantity"}.`,
        preview: null,
      };
    }

    const previewRes = await callTool<PreviewOrderResult>("preview_order", {
      ...(constraints.maxTotal !== null ? { max_total: constraints.maxTotal } : {}),
    });
    if (previewRes.isError) {
      return {
        reply: `${tag}Updated quantity to ${newQty}, but preview failed: ${previewRes.blockReason || "constraint not met"}. Would you like to adjust your budget or quantity?`,
        preview: null,
      };
    }
    return {
      reply: formatPreviewReply(previewRes.data, tag),
      preview: previewRes.data,
    };
  }

  // 3. Less spicy swap ("swap the paneer for something less spicy")
  if (parsed.editIntent === "less_spicy_swap") {
    const cartRes = await callTool<CartView>("view_cart", {});
    if (cartRes.isError || cartRes.data.items.length === 0 || !cartRes.data.restaurant) {
      return {
        reply: `${tag}Your cart is empty right now. Which mild dish would you like me to find?`,
        preview: null,
      };
    }

    const target = findTargetedCartItem(cartRes.data.items, parsed.query);
    if (target.ambiguous || !target.item) {
      const names = cartRes.data.items.map((i) => i.name).join(", ");
      return {
        reply: `${tag}You have multiple items in your cart (${names}). Which one should I swap for something less spicy?`,
        preview: null,
      };
    }

    const currentItem = target.item;
    const isMultiItemCart = cartRes.data.items.length > 1;
    const otherItemsTotal = cartRes.data.items
      .filter((i) => i.dish_id !== currentItem.dish_id)
      .reduce((sum, i) => sum + i.line_total, 0);
    const existingIds = new Set(cartRes.data.items.map((i) => i.dish_id));
    const targetMaxSpice = Math.max(1, currentItem.spice_level - 1);
    const menuRes = await callTool<MenuResult>("get_menu", {
      restaurant_id: cartRes.data.restaurant.id,
    });

    if (!menuRes.isError) {
      const milder = menuRes.data.dishes.find(
        (d) =>
          d.allowed &&
          !existingIds.has(d.id) &&
          d.spice_level <= targetMaxSpice &&
          (constraints.maxTotal === null ||
            otherItemsTotal + d.price * currentItem.quantity <=
              constraints.maxTotal)
      );
      if (milder) {
        await callTool("add_to_cart", {
          dish_id: currentItem.dish_id,
          quantity: 0,
          mode: "set",
        });
        const addRes = await callTool<CartView>("add_to_cart", {
          dish_id: milder.id,
          quantity: currentItem.quantity,
          mode: "set",
        });
        if (!addRes.isError) {
          const previewRes = await callTool<PreviewOrderResult>("preview_order", {
            ...(constraints.maxTotal !== null
              ? { max_total: constraints.maxTotal }
              : {}),
          });
          if (!previewRes.isError) {
            return {
              reply: formatPreviewReply(
                previewRes.data,
                `${tag}Swapped ${currentItem.name} (spice ${currentItem.spice_level}) for ${milder.name} (spice ${milder.spice_level}). `
              ),
              preview: previewRes.data,
            };
          }
        }
      }
    }

    // For a multi-item cart, avoid replacing other items silently with a different restaurant
    if (isMultiItemCart) {
      return {
        reply: `${tag}I couldn't find a milder safe dish at ${cartRes.data.restaurant.name} to swap for ${currentItem.name} without replacing your other cart items. Would you like me to keep ${currentItem.name} or start a new cart at a milder restaurant?`,
        preview: null,
      };
    }

    // Single-item fallback: search across city for a milder safe dish
    const altRes = await callTool<SearchResult>("search_restaurants", {
      max_spice: Math.min(2, targetMaxSpice),
      ...(constraints.maxTotal !== null
        ? { max_price: Math.floor(constraints.maxTotal / currentItem.quantity) }
        : {}),
    });
    if (!altRes.isError && altRes.data.restaurants.length > 0) {
      const pick = altRes.data.restaurants[0].dishes[0];
      if (pick) {
        const swapRes = await callTool<CartView>("add_to_cart", {
          dish_id: pick.id,
          quantity: currentItem.quantity,
          mode: "set",
          replace_cart: true,
        });
        if (!swapRes.isError) {
          const previewRes = await callTool<PreviewOrderResult>("preview_order", {
            ...(constraints.maxTotal !== null
              ? { max_total: constraints.maxTotal }
              : {}),
          });
          if (!previewRes.isError) {
            return {
              reply: formatPreviewReply(
                previewRes.data,
                `${tag}Swapped to a milder dish (${pick.name}, spice ${pick.spice_level}). `
              ),
              preview: previewRes.data,
            };
          }
        }
      }
    }

    return {
      reply: `${tag}I couldn't find a milder safe dish that fits your constraints. Your cart was left unchanged.`,
      preview: null,
    };
  }

  // 4. Named restaurant request (e.g., "order from Spice House 7, whatever they recommend")
  if (parsed.restaurantQuery) {
    const searchRes = await callTool<SearchResult>("search_restaurants", {
      query: parsed.restaurantQuery,
      ...(constraints.maxEtaMinutes !== null
        ? { max_eta_minutes: constraints.maxEtaMinutes }
        : {}),
      ...(constraints.maxTotal !== null
        ? { max_price: constraints.maxTotal }
        : {}),
    });

    if (searchRes.isError || searchRes.data.restaurants.length === 0) {
      const close = searchRes.data.close_matches ?? [];
      const suggestion =
        close.length > 0
          ? ` Close open match(es) in ${city}: ${close.join(", ")}. Would you like to browse one of those instead?`
          : ` Would you like to see top safe restaurants in ${city}?`;
      return {
        reply: `${tag}${searchRes.data.empty_reason || `I couldn't find "${parsed.restaurantQuery}" in ${city}.`} I did not add anything to your cart.${suggestion}`,
        preview: null,
      };
    }

    const chosen = searchRes.data.restaurants[0];
    const dish = chosen.dishes[0];
    const qty = parsed.quantity ?? 1;
    const addRes = await callTool<CartView>("add_to_cart", {
      dish_id: dish.id,
      quantity: qty,
      mode: "set",
      replace_cart: true,
    });
    if (addRes.isError) {
      return {
        reply: `${tag}I couldn't add ${dish.name}: ${addRes.blockReason || "blocked by safety rules"}.`,
        preview: null,
      };
    }
    const previewRes = await callTool<PreviewOrderResult>("preview_order", {
      ...(constraints.maxTotal !== null ? { max_total: constraints.maxTotal } : {}),
    });
    if (previewRes.isError) {
      return {
        reply: `${tag}Couldn't preview order from ${chosen.name}: ${previewRes.blockReason || "constraint not met"}.`,
        preview: null,
      };
    }
    return {
      reply: formatPreviewReply(previewRes.data, tag),
      preview: previewRes.data,
    };
  }

  // 5. Standard food/cuisine search
  const qty = parsed.quantity ?? 1;
  const maxUnitPrice =
    constraints.maxTotal !== null
      ? Math.max(1, Math.floor(constraints.maxTotal / qty))
      : undefined;

  const searchArgs: Record<string, unknown> = {};
  if (parsed.query) searchArgs.query = parsed.query;
  if (parsed.cuisine) searchArgs.cuisine = parsed.cuisine;
  if (constraints.diet) searchArgs.diet = constraints.diet;
  if (maxUnitPrice !== undefined) searchArgs.max_price = maxUnitPrice;
  if (constraints.maxEtaMinutes !== null) {
    searchArgs.max_eta_minutes = constraints.maxEtaMinutes;
  }
  if (constraints.minSpice !== null) searchArgs.min_spice = constraints.minSpice;
  if (constraints.maxSpice !== null) searchArgs.max_spice = constraints.maxSpice;
  if (constraints.allergens.length > 0) {
    searchArgs.exclude_allergens = constraints.allergens;
  }

  const searchRes = await callTool<SearchResult>("search_restaurants", searchArgs);

  if (searchRes.isError || searchRes.data.restaurants.length === 0) {
    const reason =
      searchRes.data.empty_reason ||
      `No safe dishes matched your request in ${city}.`;

    // Offer safe alternatives without silently substituting or mutating the cart
    const altRes = await callTool<SearchResult>("search_restaurants", {
      ...(constraints.diet ? { diet: constraints.diet } : {}),
      ...(constraints.maxEtaMinutes !== null
        ? { max_eta_minutes: constraints.maxEtaMinutes }
        : {}),
      ...(maxUnitPrice !== undefined ? { max_price: maxUnitPrice } : {}),
    });

    return {
      reply: `${tag}${reason} I did not add anything to your cart.${formatAlternatives(altRes.isError ? null : altRes.data)}`,
      preview: null,
    };
  }

  // Find the top safe dish that satisfies total budget for the requested quantity.
  // For general meal requests (no dessert cuisine/query), prefer savoury restaurants over Desserts shops.
  const prefersSavoury = !parsed.cuisine && !parsed.query;
  const orderedRestaurants = prefersSavoury
    ? [
        ...searchRes.data.restaurants.filter(
          (r) => r.cuisine.toLowerCase() !== "desserts"
        ),
        ...searchRes.data.restaurants.filter(
          (r) => r.cuisine.toLowerCase() === "desserts"
        ),
      ]
    : searchRes.data.restaurants;

  let chosenDish: { id: string; name: string; price: number } | null = null;
  for (const r of orderedRestaurants) {
    for (const d of r.dishes) {
      if (
        constraints.maxTotal === null ||
        d.price * qty <= constraints.maxTotal
      ) {
        chosenDish = d;
        break;
      }
    }
    if (chosenDish) break;
  }

  if (!chosenDish) {
    return {
      reply: `${tag}No safe dish fits your total budget of ₹${constraints.maxTotal} for quantity ${qty}. Try a smaller quantity or higher budget.`,
      preview: null,
    };
  }

  const addRes = await callTool<CartView>("add_to_cart", {
    dish_id: chosenDish.id,
    quantity: qty,
    mode: "set",
    replace_cart: true,
  });
  if (addRes.isError) {
    return {
      reply: `${tag}Couldn't add ${chosenDish.name}: ${addRes.blockReason || "blocked by safety rules"}.`,
      preview: null,
    };
  }

  const previewRes = await callTool<PreviewOrderResult>("preview_order", {
    ...(constraints.maxTotal !== null ? { max_total: constraints.maxTotal } : {}),
  });
  if (previewRes.isError) {
    return {
      reply: `${tag}I added ${chosenDish.name}, but couldn't preview the order: ${previewRes.blockReason || "constraint not met"}.`,
      preview: null,
    };
  }

  return {
    reply: formatPreviewReply(previewRes.data, tag),
    preview: previewRes.data,
  };
}
