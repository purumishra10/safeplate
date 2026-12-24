import {
  generateText,
  stepCountIs,
  streamText,
  tool,
  type ModelMessage,
} from "ai";
import { and, asc, desc, eq } from "drizzle-orm";
import { getUserProfile } from "@/lib/auth/service";
import { generateRawApiToken, hashApiToken } from "@/lib/auth/tokens";
import { getDb } from "@/lib/db/client";
import { apiTokens, conversations, messages } from "@/lib/db/schema";
import type { CartView } from "@/lib/domain/cart";
import type { PreviewOrderResult } from "@/lib/domain/confirm";
import { DomainError } from "@/lib/domain/errors";
import { isValidUuid, type OrderView } from "@/lib/domain/orders";
import { searchRestaurantsForUser } from "@/lib/domain/search";
import { getUsualOrderForUser } from "@/lib/domain/usual";
import {
  createInProcessMcpClient,
  parseToolResult,
  type McpClientConnection,
} from "@/lib/mcp/client";
import {
  addToCartInputSchema,
  cancelOrderInputSchema,
  getMenuInputSchema,
  previewOrderInputSchema,
  searchRestaurantsInputSchema,
  trackOrderInputSchema,
  viewCartInputSchema,
} from "@/lib/mcp/schemas";
import {
  mergeConversationConstraints,
  normalizeStoredConstraints,
  parseMessageSignals,
  type ConversationConstraints,
} from "./constraints";
import {
  runBasicModeFallback,
  type McpToolCallResult,
  type NonPlacementToolName,
  type SafeMcpCaller,
} from "./fallback";
import {
  checkUserLlmQuota,
  getAvailableModels,
  recordUserLlmUsage,
} from "./models";
import { buildGenieSystemPrompt } from "./prompt";
import { isExplicitCancelPending, isExplicitYes } from "./yesgate";

// place_order is intentionally excluded from the LLM toolset.
// Only deterministic code in the yes-gate (or UI Confirm button) may call place_order.
export const GENIE_LLM_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "track_order",
  "cancel_order",
] as const satisfies readonly NonPlacementToolName[];

const MAX_HISTORY_MESSAGES = 8;
const MAX_AGENT_STEPS = 8;
const EPHEMERAL_TOKEN_TTL_MS = 10 * 60 * 1000;

export interface ToolTraceEntry {
  toolName: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  durationMs: number;
  blockReason?: string;
}

export type GenieMode =
  | "gemini"
  | "groq"
  | "basic"
  | "yes_gate"
  | "ask_gate"
  | "usual_gate";

export interface GenieTurnInput {
  userId: string;
  bearerToken?: string | null;
  conversationId?: string | null;
  message?: string;
  action?: "confirm" | "cancel_pending" | "preview_usual";
  forceBasicMode?: boolean;
  onToolCall?: (entry: ToolTraceEntry) => void;
  onTextDelta?: (delta: string) => void;
}

export interface GenieTurnResult {
  conversation_id: string;
  reply: string;
  mode: GenieMode;
  model_id: string | null;
  tool_calls: ToolTraceEntry[];
  constraints: ConversationConstraints;
  pending_confirmation_id: string | null;
  preview: PreviewOrderResult | null;
  placed_order: OrderView | null;
  usage: {
    input_tokens: number;
    output_tokens: number;
  };
}

interface StoredMessagePart {
  type: "text" | "tool_trace" | "preview" | "order";
  text?: string;
  tool_calls?: ToolTraceEntry[];
  preview?: PreviewOrderResult;
  order?: OrderView;
}

async function withUserMcpClient<T>(
  userId: string,
  existingToken: string | null | undefined,
  fn: (conn: McpClientConnection) => Promise<T>
): Promise<T> {
  const db = getDb();
  let ephemeralHash: string | null = null;
  let tokenToUse = existingToken?.trim() || null;

  if (!tokenToUse) {
    const rawToken = generateRawApiToken();
    ephemeralHash = hashApiToken(rawToken);
    await db.insert(apiTokens).values({
      tokenHash: ephemeralHash,
      userId,
      expiresAt: new Date(Date.now() + EPHEMERAL_TOKEN_TTL_MS),
    });
    tokenToUse = rawToken;
  }

  const conn = await createInProcessMcpClient(tokenToUse, "twiggy-genie-agent");
  try {
    return await fn(conn);
  } finally {
    await conn.close().catch(() => {});
    if (ephemeralHash) {
      await db
        .delete(apiTokens)
        .where(eq(apiTokens.tokenHash, ephemeralHash))
        .catch(() => {});
    }
  }
}

function extractBlockReason(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const errObj = (data as { error?: { code?: string; message?: string } }).error;
  if (errObj?.message) {
    return errObj.code ? `${errObj.code}: ${errObj.message}` : errObj.message;
  }
  return undefined;
}

function compactForLlm(toolName: string, data: unknown): unknown {
  if (!data || typeof data !== "object") return data;
  if (toolName === "get_menu") {
    const menu = data as {
      summary?: string;
      restaurant?: Record<string, unknown>;
      dishes?: Array<{
        id: string;
        name: string;
        veg_type: string;
        jain_friendly: boolean;
        spice_level: number;
        price: number;
        eta_minutes: number;
        allowed: boolean;
        blocked_reasons: string[];
      }>;
    };
    return {
      summary: menu.summary,
      restaurant: menu.restaurant,
      allowed_dishes: (menu.dishes ?? []).filter((d) => d.allowed).slice(0, 10),
      blocked_count: (menu.dishes ?? []).filter((d) => !d.allowed).length,
      sample_blocked: (menu.dishes ?? [])
        .filter((d) => !d.allowed)
        .slice(0, 3)
        .map((d) => ({ id: d.id, name: d.name, reasons: d.blocked_reasons })),
    };
  }
  return data;
}

function toHistoryMessages(
  rows: Array<{ role: string; parts: unknown[] }>
): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const row of rows) {
    if (row.role !== "user" && row.role !== "assistant") continue;
    const textParts = (row.parts as StoredMessagePart[])
      .filter((p) => p && p.type === "text" && typeof p.text === "string")
      .map((p) => p.text!.trim())
      .filter(Boolean);
    if (textParts.length === 0) continue;
    out.push({
      role: row.role,
      content: textParts.join("\n"),
    });
  }
  return out;
}

export async function getConversationStateForUser(
  userId: string,
  conversationId?: string | null
) {
  const db = getDb();
  let convRow;

  if (conversationId) {
    if (!isValidUuid(conversationId)) {
      throw new DomainError("NOT_FOUND", "Conversation not found", 404);
    }
    const rows = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.userId, userId)
        )
      )
      .limit(1);
    convRow = rows[0];
    if (!convRow) {
      throw new DomainError("NOT_FOUND", "Conversation not found", 404);
    }
  } else {
    const rows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.userId, userId))
      .orderBy(desc(conversations.updatedAt))
      .limit(1);
    convRow = rows[0] ?? null;
  }

  if (!convRow) {
    return { conversation: null, messages: [] };
  }

  const msgRows = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, convRow.id))
    .orderBy(asc(messages.createdAt));

  return {
    conversation: {
      id: convRow.id,
      constraints: normalizeStoredConstraints(convRow.constraints),
      pending_confirmation_id: convRow.pendingConfirmationId,
      updated_at: convRow.updatedAt.toISOString(),
    },
    messages: msgRows.map((m) => ({
      id: m.id,
      role: m.role,
      parts: m.parts,
      created_at: m.createdAt.toISOString(),
    })),
  };
}

export async function runGenieTurn(
  input: GenieTurnInput
): Promise<GenieTurnResult> {
  const profile = await getUserProfile(input.userId);
  if (!profile) {
    throw new DomainError("NOT_FOUND", "Profile not found for user", 404);
  }

  const db = getDb();
  const messageText = (input.message ?? "").trim();

  if (!input.action && !messageText) {
    throw new DomainError("VALIDATION", "Message text is required", 400);
  }

  // Load or create user-scoped conversation
  let convRow: typeof conversations.$inferSelect;
  if (input.conversationId) {
    if (!isValidUuid(input.conversationId)) {
      throw new DomainError("NOT_FOUND", "Conversation not found", 404);
    }
    const found = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, input.conversationId),
          eq(conversations.userId, input.userId)
        )
      )
      .limit(1);
    if (found.length === 0) {
      throw new DomainError("NOT_FOUND", "Conversation not found", 404);
    }
    convRow = found[0];
  } else {
    const [created] = await db
      .insert(conversations)
      .values({
        userId: input.userId,
        constraints: {
          allergens: profile.allergens,
          diet: profile.diet,
        },
        pendingConfirmationId: null,
      })
      .returning();
    convRow = created;
  }

  const storedConstraints = normalizeStoredConstraints(convRow.constraints);
  const recentRows = await db
    .select({ role: messages.role, parts: messages.parts })
    .from(messages)
    .where(eq(messages.conversationId, convRow.id))
    .orderBy(desc(messages.createdAt))
    .limit(MAX_HISTORY_MESSAGES);
  recentRows.reverse();

  const toolTrace: ToolTraceEntry[] = [];
  let capturedPreview: PreviewOrderResult | null = null;
  let capturedOrder: OrderView | null = null;
  let cartMutatedSinceLastPreview = false;
  let nextPendingConfirmationId: string | null = convRow.pendingConfirmationId;
  let nextConstraints: ConversationConstraints = storedConstraints;

  const userDisplayMessage =
    input.action === "confirm"
      ? messageText || "yes"
      : input.action === "cancel_pending"
        ? messageText || "cancel"
        : input.action === "preview_usual"
          ? messageText || "order my usual"
          : messageText;

  async function persistTurn(
    reply: string,
    preview: PreviewOrderResult | null,
    order: OrderView | null
  ) {
    const assistantParts: StoredMessagePart[] = [{ type: "text", text: reply }];
    if (toolTrace.length > 0) {
      assistantParts.push({ type: "tool_trace", tool_calls: toolTrace });
    }
    if (preview) {
      assistantParts.push({ type: "preview", preview });
    }
    if (order) {
      assistantParts.push({ type: "order", order });
    }

    await db.insert(messages).values([
      {
        conversationId: convRow.id,
        role: "user",
        parts: [{ type: "text", text: userDisplayMessage }],
      },
      {
        conversationId: convRow.id,
        role: "assistant",
        parts: assistantParts,
      },
    ]);

    await db
      .update(conversations)
      .set({
        constraints: nextConstraints as unknown as Record<string, unknown>,
        pendingConfirmationId: nextPendingConfirmationId,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, convRow.id));
  }

  return withUserMcpClient(input.userId, input.bearerToken, async (conn) => {
    const invokeMcpRaw = async <T = Record<string, unknown>>(
      toolName: string,
      args: Record<string, unknown>
    ): Promise<McpToolCallResult<T>> => {
      const start = Date.now();
      const raw = (await conn.client.callTool({
        name: toolName,
        arguments: args,
      })) as Parameters<typeof parseToolResult>[0];
      const durationMs = Date.now() - start;

      let parsedData: unknown = null;
      try {
        parsedData = parseToolResult(raw);
      } catch {
        parsedData = { raw: raw.content };
      }

      const isError = raw.isError === true;
      const blockReason = isError ? extractBlockReason(parsedData) : undefined;
      const entry: ToolTraceEntry = {
        toolName,
        args,
        result: parsedData,
        isError,
        durationMs,
        ...(blockReason ? { blockReason } : {}),
      };
      toolTrace.push(entry);
      input.onToolCall?.(entry);

      return {
        isError,
        data: parsedData as T,
        blockReason,
      };
    };

    // -----------------------------------------------------------------------
    // 1. Deterministic Yes-Gate / Cancel-Pending Gate (ONLY place place_order runs)
    // -----------------------------------------------------------------------
    const wantsConfirm =
      input.action === "confirm" ||
      (Boolean(convRow.pendingConfirmationId) && isExplicitYes(messageText));
    const wantsCancelPending =
      input.action === "cancel_pending" ||
      (Boolean(convRow.pendingConfirmationId) &&
        isExplicitCancelPending(messageText));

    if (wantsConfirm) {
      if (!convRow.pendingConfirmationId) {
        const reply =
          "There is no pending order preview to confirm yet. Tell me what you'd like to order!";
        await persistTurn(reply, null, null);
        return {
          conversation_id: convRow.id,
          reply,
          mode: "yes_gate",
          model_id: null,
          tool_calls: toolTrace,
          constraints: nextConstraints,
          pending_confirmation_id: null,
          preview: null,
          placed_order: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        };
      }

      const placeArgs: Record<string, unknown> = {
        confirmation_id: convRow.pendingConfirmationId,
      };
      if (storedConstraints.highValuePrompted) {
        placeArgs.confirm_high_value = true;
      }

      const placeRes = await invokeMcpRaw<OrderView>("place_order", placeArgs);

      if (placeRes.isError) {
        const errPayload = placeRes.data as unknown as {
          error?: { code?: string; message?: string; details?: { total?: number } };
        };
        const code = errPayload.error?.code;

        if (code === "HIGH_VALUE_CONFIRMATION_REQUIRED") {
          const total = errPayload.error?.details?.total ?? storedConstraints.pendingTotal ?? 0;
          nextConstraints = {
            ...storedConstraints,
            highValuePrompted: true,
            pendingTotal: total,
          };
          nextPendingConfirmationId = convRow.pendingConfirmationId;
          const reply = `This order totals **₹${total}**, which is above ₹2,000. Please reply **"yes"** one more time (or click Confirm again) to place it.`;
          await persistTurn(reply, null, null);
          return {
            conversation_id: convRow.id,
            reply,
            mode: "yes_gate",
            model_id: null,
            tool_calls: toolTrace,
            constraints: nextConstraints,
            pending_confirmation_id: nextPendingConfirmationId,
            preview: null,
            placed_order: null,
            usage: { input_tokens: 0, output_tokens: 0 },
          };
        }

        // Expired, stale, used, or guard-blocked confirmation -> clear pending
        nextPendingConfirmationId = null;
        nextConstraints = {
          ...storedConstraints,
          highValuePrompted: false,
          pendingTotal: null,
        };
        const reply = `I couldn't place that order: ${errPayload.error?.message || "confirmation is no longer valid"}. Please ask me to preview your cart again.`;
        await persistTurn(reply, null, null);
        return {
          conversation_id: convRow.id,
          reply,
          mode: "yes_gate",
          model_id: null,
          tool_calls: toolTrace,
          constraints: nextConstraints,
          pending_confirmation_id: null,
          preview: null,
          placed_order: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        };
      }

      // Order placed cleanly!
      capturedOrder = placeRes.data;
      nextPendingConfirmationId = null;
      nextConstraints = {
        ...storedConstraints,
        highValuePrompted: false,
        pendingTotal: null,
      };
      const reply = `Order placed! **${capturedOrder.restaurant.name}** · Total **₹${capturedOrder.total}** · ETA **${capturedOrder.eta_minutes} min** · Status: **${capturedOrder.status}** (Order ID: \`${capturedOrder.id}\`).`;
      await persistTurn(reply, null, capturedOrder);
      return {
        conversation_id: convRow.id,
        reply,
        mode: "yes_gate",
        model_id: null,
        tool_calls: toolTrace,
        constraints: nextConstraints,
        pending_confirmation_id: null,
        preview: null,
        placed_order: capturedOrder,
        usage: { input_tokens: 0, output_tokens: 0 },
      };
    }

    if (wantsCancelPending) {
      nextPendingConfirmationId = null;
      nextConstraints = {
        ...storedConstraints,
        highValuePrompted: false,
        pendingTotal: null,
      };
      const reply =
        "Got it — I haven't placed the order. Your cart is still saved if you'd like to make changes.";
      await persistTurn(reply, null, null);
      return {
        conversation_id: convRow.id,
        reply,
        mode: "yes_gate",
        model_id: null,
        tool_calls: toolTrace,
        constraints: nextConstraints,
        pending_confirmation_id: null,
        preview: null,
        placed_order: null,
        usage: { input_tokens: 0, output_tokens: 0 },
      };
    }

    // -----------------------------------------------------------------------
    // 2. Deterministic Parser + Constraint Merge
    // -----------------------------------------------------------------------
    const parsed = parseMessageSignals(messageText);
    nextConstraints = mergeConversationConstraints(
      storedConstraints,
      parsed,
      profile.diet
    );

    // Cached pre-check for deterministic No-Silent-Substitution Guard:
    // If the user explicitly asked for a named restaurant, cuisine, or specific dish
    // that has 0 safe matches in their city, block add_to_cart in this turn so an LLM
    // cannot silently substitute an unrequested dish or restaurant.
    let explicitTargetCheckPromise: Promise<{
      blocked: boolean;
      reason: string;
    }> | null = null;

    const getExplicitTargetCheck = () => {
      if (explicitTargetCheckPromise) return explicitTargetCheckPromise;
      explicitTargetCheckPromise = (async () => {
        if (
          !parsed.isNewFoodRequest ||
          parsed.isUsualRequest ||
          (!parsed.restaurantQuery && !parsed.cuisine && !parsed.query)
        ) {
          return { blocked: false, reason: "" };
        }

        const primarySearch = await searchRestaurantsForUser(input.userId, {
          query: parsed.restaurantQuery ?? parsed.query,
          cuisine: parsed.restaurantQuery ? undefined : parsed.cuisine,
          diet: nextConstraints.diet ?? undefined,
          excludeAllergens: nextConstraints.allergens,
        });

        if (primarySearch.total_matched_restaurants === 0) {
          const closeNote =
            primarySearch.close_matches &&
            primarySearch.close_matches.length > 0
              ? ` Close open matches: ${primarySearch.close_matches.join(", ")}.`
              : "";
          return {
            blocked: true,
            reason: `${primarySearch.empty_reason || "Requested item or restaurant is unavailable."}${closeNote} Do not add a substitute dish silently — explain why and ask the user before adding anything.`,
          };
        }

        return { blocked: false, reason: "" };
      })();
      return explicitTargetCheckPromise;
    };

    // Safe wrapper exposing ONLY the 7 non-placement tools
    const safeCallTool: SafeMcpCaller = async <T = Record<string, unknown>>(
      toolName: NonPlacementToolName,
      rawArgs: Record<string, unknown>
    ) => {
      const injectedArgs: Record<string, unknown> = { ...rawArgs };

      // Inject stored constraints into relevant tool arguments (tightening-only)
      if (toolName === "search_restaurants") {
        if (nextConstraints.allergens.length > 0) {
          const existing = Array.isArray(injectedArgs.exclude_allergens)
            ? (injectedArgs.exclude_allergens as string[])
            : [];
          injectedArgs.exclude_allergens = Array.from(
            new Set([...existing, ...nextConstraints.allergens])
          );
        }
        if (nextConstraints.diet && !injectedArgs.diet) {
          injectedArgs.diet = nextConstraints.diet;
        }
        if (
          nextConstraints.maxEtaMinutes !== null &&
          injectedArgs.max_eta_minutes === undefined
        ) {
          injectedArgs.max_eta_minutes = nextConstraints.maxEtaMinutes;
        }
        if (
          nextConstraints.maxTotal !== null &&
          injectedArgs.max_price === undefined
        ) {
          const qty =
            nextConstraints.quantity && nextConstraints.quantity > 1
              ? nextConstraints.quantity
              : 1;
          injectedArgs.max_price = Math.max(
            1,
            Math.floor(nextConstraints.maxTotal / qty)
          );
        }
        if (
          nextConstraints.minSpice !== null &&
          injectedArgs.min_spice === undefined
        ) {
          injectedArgs.min_spice = nextConstraints.minSpice;
        }
        if (
          nextConstraints.maxSpice !== null &&
          injectedArgs.max_spice === undefined
        ) {
          injectedArgs.max_spice = nextConstraints.maxSpice;
        }
      } else if (toolName === "get_menu") {
        if (nextConstraints.allergens.length > 0) {
          const existing = Array.isArray(injectedArgs.exclude_allergens)
            ? (injectedArgs.exclude_allergens as string[])
            : [];
          injectedArgs.exclude_allergens = Array.from(
            new Set([...existing, ...nextConstraints.allergens])
          );
        }
        if (nextConstraints.diet && !injectedArgs.diet) {
          injectedArgs.diet = nextConstraints.diet;
        }
      } else if (toolName === "add_to_cart") {
        // Deterministic No-Silent-Substitution Guard on new food requests (skip removals)
        const isRemoval =
          injectedArgs.mode === "set" && injectedArgs.quantity === 0;
        if (!isRemoval) {
          const targetCheck = await getExplicitTargetCheck();
          if (targetCheck.blocked) {
            const errPayload = {
              error: {
                code: "VALIDATION",
                message: targetCheck.reason,
              },
            };
            const entry: ToolTraceEntry = {
              toolName,
              args: injectedArgs,
              result: errPayload,
              isError: true,
              durationMs: 0,
              blockReason: `NO_SILENT_SUBSTITUTION: ${targetCheck.reason}`,
            };
            toolTrace.push(entry);
            input.onToolCall?.(entry);
            return {
              isError: true,
              data: errPayload as T,
              blockReason: entry.blockReason,
            };
          }
        }

        if (nextConstraints.allergens.length > 0) {
          const existing = Array.isArray(injectedArgs.exclude_allergens)
            ? (injectedArgs.exclude_allergens as string[])
            : [];
          injectedArgs.exclude_allergens = Array.from(
            new Set([...existing, ...nextConstraints.allergens])
          );
        }
        if (nextConstraints.diet && !injectedArgs.diet) {
          injectedArgs.diet = nextConstraints.diet;
        }
      } else if (toolName === "preview_order") {
        if (
          nextConstraints.maxTotal !== null &&
          injectedArgs.max_total === undefined
        ) {
          injectedArgs.max_total = nextConstraints.maxTotal;
        }
        if (nextConstraints.allergens.length > 0) {
          const existing = Array.isArray(injectedArgs.exclude_allergens)
            ? (injectedArgs.exclude_allergens as string[])
            : [];
          injectedArgs.exclude_allergens = Array.from(
            new Set([...existing, ...nextConstraints.allergens])
          );
        }
        if (nextConstraints.diet && !injectedArgs.diet) {
          injectedArgs.diet = nextConstraints.diet;
        }
      }

      const res = await invokeMcpRaw<T>(toolName, injectedArgs);

      if (!res.isError) {
        if (toolName === "preview_order") {
          const preview = res.data as unknown as PreviewOrderResult;
          capturedPreview = preview;
          nextPendingConfirmationId = preview.confirmation_id;
          cartMutatedSinceLastPreview = false;
          nextConstraints = {
            ...nextConstraints,
            highValuePrompted: false,
            pendingTotal: preview.total,
          };
        } else if (toolName === "add_to_cart") {
          // Any cart edit invalidates the old preview confirmation
          const cart = res.data as unknown as CartView;
          nextPendingConfirmationId = null;
          capturedPreview = null;
          cartMutatedSinceLastPreview =
            Array.isArray(cart?.items) && cart.items.length > 0;
        }
      }

      return res;
    };

    // -----------------------------------------------------------------------
    // 2b. Deterministic "Your Usual?" Handler (G2 — always guard-checked, never auto-places)
    // -----------------------------------------------------------------------
    if (input.action === "preview_usual" || parsed.isUsualRequest) {
      const usual = await getUsualOrderForUser(input.userId);
      if (!usual) {
        const reply =
          "You don't have any delivered orders yet, so I can't build your usual yet. Tell me what you're craving and I'll find something safe!";
        await persistTurn(reply, null, null);
        return {
          conversation_id: convRow.id,
          reply,
          mode: "usual_gate",
          model_id: null,
          tool_calls: toolTrace,
          constraints: nextConstraints,
          pending_confirmation_id: nextPendingConfirmationId,
          preview: null,
          placed_order: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        };
      }

      if (!usual.safety_ok) {
        const reply = `I couldn't reorder your usual from **${usual.restaurant.name}** under your current safety profile: ${usual.blocked_reasons.join("; ")}. I did not add anything to your cart — tell me what you'd like instead!`;
        await persistTurn(reply, null, null);
        return {
          conversation_id: convRow.id,
          reply,
          mode: "usual_gate",
          model_id: null,
          tool_calls: toolTrace,
          constraints: nextConstraints,
          pending_confirmation_id: nextPendingConfirmationId,
          preview: null,
          placed_order: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        };
      }

      // Add each usual item through MCP tools (re-checked in code by guard.ts)
      for (let idx = 0; idx < usual.items.length; idx++) {
        const item = usual.items[idx];
        const addRes = await safeCallTool<CartView>("add_to_cart", {
          dish_id: item.dish_id,
          quantity: item.quantity,
          mode: "set",
          replace_cart: idx === 0,
        });
        if (addRes.isError) {
          const reply = `I couldn't add ${item.name} from your usual order: ${addRes.blockReason || "blocked by safety rules"}.`;
          await persistTurn(reply, null, null);
          return {
            conversation_id: convRow.id,
            reply,
            mode: "usual_gate",
            model_id: null,
            tool_calls: toolTrace,
            constraints: nextConstraints,
            pending_confirmation_id: null,
            preview: null,
            placed_order: null,
            usage: { input_tokens: 0, output_tokens: 0 },
          };
        }
      }

      const previewRes = await safeCallTool<PreviewOrderResult>(
        "preview_order",
        {}
      );
      if (previewRes.isError) {
        const reply = `I loaded your usual items, but preview failed: ${previewRes.blockReason || "constraint not met"}.`;
        await persistTurn(reply, null, null);
        return {
          conversation_id: convRow.id,
          reply,
          mode: "usual_gate",
          model_id: null,
          tool_calls: toolTrace,
          constraints: nextConstraints,
          pending_confirmation_id: null,
          preview: null,
          placed_order: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        };
      }

      const preview = previewRes.data;
      const itemLines = preview.items
        .map((i) => `- ${i.quantity}x ${i.name} (₹${i.line_total})`)
        .join("\n");
      const extraNote = preview.needs_extra_confirmation
        ? "\nThis order exceeds ₹2,000, so I'll ask you to confirm **twice**."
        : "";
      const reply = `Here's **your usual** from **${preview.restaurant.name}** (ordered ${usual.order_count}× before), re-verified against your current safety profile:\n${itemLines}\nTotal: **₹${preview.total}** · ETA: **${preview.eta_minutes} min**${extraNote}\nReply **"yes"** to confirm and place this order, or tell me what to change.`;

      await persistTurn(reply, preview, null);
      return {
        conversation_id: convRow.id,
        reply,
        mode: "usual_gate",
        model_id: null,
        tool_calls: toolTrace,
        constraints: nextConstraints,
        pending_confirmation_id: nextPendingConfirmationId,
        preview,
        placed_order: null,
        usage: { input_tokens: 0, output_tokens: 0 },
      };
    }

    // -----------------------------------------------------------------------
    // 3. Deterministic Ask-or-Act Gate
    // -----------------------------------------------------------------------
    if (parsed.isAmbiguous) {
      const reply =
        "What are you in the mood for — a cuisine (like South Indian, Biryani, or Chinese), a spice level, or a budget?";
      await persistTurn(reply, null, null);
      return {
        conversation_id: convRow.id,
        reply,
        mode: "ask_gate",
        model_id: null,
        tool_calls: toolTrace,
        constraints: nextConstraints,
        pending_confirmation_id: nextPendingConfirmationId,
        preview: null,
        placed_order: null,
        usage: { input_tokens: 0, output_tokens: 0 },
      };
    }

    if (
      (parsed.editIntent === "quantity_edit" ||
        parsed.editIntent === "less_spicy_swap") &&
      !parsed.cuisine &&
      !parsed.restaurantQuery
    ) {
      const cartRes = await safeCallTool<CartView>("view_cart", {});
      if (cartRes.isError || cartRes.data.items.length === 0) {
        const reply =
          "Your cart is empty right now — which dish would you like me to add first?";
        await persistTurn(reply, null, null);
        return {
          conversation_id: convRow.id,
          reply,
          mode: "ask_gate",
          model_id: null,
          tool_calls: toolTrace,
          constraints: nextConstraints,
          pending_confirmation_id: nextPendingConfirmationId,
          preview: null,
          placed_order: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        };
      }
      if (cartRes.data.items.length > 1) {
        const q = parsed.query?.trim().toLowerCase() ?? "";
        const uniqueMatches = q
          ? cartRes.data.items.filter((i) => i.name.toLowerCase().includes(q))
          : [];
        if (uniqueMatches.length !== 1) {
          const names = cartRes.data.items.map((i) => i.name).join(", ");
          const reply =
            parsed.editIntent === "less_spicy_swap"
              ? `You have multiple items in your cart (${names}). Which one should I swap for something less spicy?`
              : `You have multiple items in your cart (${names}). Which one should I update?`;
          await persistTurn(reply, null, null);
          return {
            conversation_id: convRow.id,
            reply,
            mode: "ask_gate",
            model_id: null,
            tool_calls: toolTrace,
            constraints: nextConstraints,
            pending_confirmation_id: nextPendingConfirmationId,
            preview: null,
            placed_order: null,
            usage: { input_tokens: 0, output_tokens: 0 },
          };
        }
      }
    }

    // -----------------------------------------------------------------------
    // 4. LLM Tool Loop (7 tools ONLY — NEVER place_order) -> Fallback Chain
    // -----------------------------------------------------------------------
    const llmTools = {
      search_restaurants: tool({
        description:
          "Search open restaurants and safe dishes in the user's city. Enforces profile diet and allergen rules in code.",
        inputSchema: searchRestaurantsInputSchema,
        execute: async (args) =>
          compactForLlm(
            "search_restaurants",
            (await safeCallTool("search_restaurants", args)).data
          ),
      }),
      get_menu: tool({
        description:
          "Get the menu for a restaurant with allowed/blocked safety flags for the user.",
        inputSchema: getMenuInputSchema,
        execute: async (args) =>
          compactForLlm(
            "get_menu",
            (await safeCallTool("get_menu", args)).data
          ),
      }),
      add_to_cart: tool({
        description:
          "Add a safe dish by exact dish_id, or update/remove with mode='set' (quantity=0 removes).",
        inputSchema: addToCartInputSchema,
        execute: async (args) =>
          (await safeCallTool("add_to_cart", args)).data,
      }),
      view_cart: tool({
        description: "View the user's current cart, total, and ETA.",
        inputSchema: viewCartInputSchema,
        execute: async (args) => (await safeCallTool("view_cart", args)).data,
      }),
      preview_order: tool({
        description:
          "Re-validate the cart, generate a safety_receipt, and issue a confirmation_id. Call this after every cart change and ask the user to say 'yes'.",
        inputSchema: previewOrderInputSchema,
        execute: async (args) =>
          (await safeCallTool("preview_order", args)).data,
      }),
      track_order: tool({
        description:
          "Track an order's live status and ETA (omit order_id for the latest order).",
        inputSchema: trackOrderInputSchema,
        execute: async (args) =>
          (await safeCallTool("track_order", args)).data,
      }),
      cancel_order: tool({
        description:
          "Cancel an order in PLACED or ACCEPTED state belonging to the user.",
        inputSchema: cancelOrderInputSchema,
        execute: async (args) =>
          (await safeCallTool("cancel_order", args)).data,
      }),
    };

    const models = input.forceBasicMode ? [] : getAvailableModels();
    const quota =
      models.length > 0
        ? await checkUserLlmQuota(input.userId)
        : { allowed: false, used: 0, limit: 0 };

    if (models.length > 0 && quota.allowed) {
      const systemPrompt = buildGenieSystemPrompt(profile, nextConstraints);
      const llmMessages: ModelMessage[] = [
        ...toHistoryMessages(recentRows),
        { role: "user", content: messageText },
      ];

      for (const candidate of models) {
        let emittedAnyDelta = false;
        try {
          cartMutatedSinceLastPreview = false;
          let replyText = "";
          let inTokens = 0;
          let outTokens = 0;

          if (input.onTextDelta) {
            const streamResult = streamText({
              model: candidate.model,
              system: systemPrompt,
              messages: llmMessages,
              tools: llmTools,
              stopWhen: stepCountIs(MAX_AGENT_STEPS),
            });

            for await (const chunk of streamResult.textStream) {
              if (!chunk) continue;
              emittedAnyDelta = true;
              replyText += chunk;
              input.onTextDelta(chunk);
            }

            const usage = await streamResult.usage;
            inTokens =
              typeof usage?.inputTokens === "number" ? usage.inputTokens : 0;
            outTokens =
              typeof usage?.outputTokens === "number" ? usage.outputTokens : 0;
          } else {
            const result = await generateText({
              model: candidate.model,
              system: systemPrompt,
              messages: llmMessages,
              tools: llmTools,
              stopWhen: stepCountIs(MAX_AGENT_STEPS),
            });

            replyText = result.text.trim();
            inTokens =
              typeof result.usage?.inputTokens === "number"
                ? result.usage.inputTokens
                : 0;
            outTokens =
              typeof result.usage?.outputTokens === "number"
                ? result.usage.outputTokens
                : 0;
          }

          await recordUserLlmUsage(input.userId, inTokens, outTokens).catch(
            () => {}
          );

          // Upgrade 2: Deterministic post-LLM auto-preview safety net
          if (cartMutatedSinceLastPreview && !capturedPreview) {
            const autoPreview = await safeCallTool<PreviewOrderResult>(
              "preview_order",
              {}
            );
            if (!autoPreview.isError) {
              const p = autoPreview.data;
              if (!/\byes\b|\bconfirm\b/i.test(replyText)) {
                const suffix = `${replyText.trim() ? "\n\n" : ""}I prepared your safe order preview for **₹${p.total}** (ETA ${p.eta_minutes} min). Reply **"yes"** to confirm and place it.`;
                replyText += suffix;
                if (input.onTextDelta) input.onTextDelta(suffix);
              }
            } else {
              const warn = `${replyText.trim() ? "\n\n" : ""}Note: I couldn't generate an order preview yet (${autoPreview.blockReason || "constraint not met"}).`;
              replyText += warn;
              if (input.onTextDelta) input.onTextDelta(warn);
            }
          }

          const reply =
            replyText.trim() ||
            (capturedPreview
              ? `I've prepared a preview for ₹${(capturedPreview as PreviewOrderResult).total}. Reply "yes" to confirm.`
              : "How else can I help with your order?");

          await persistTurn(reply, capturedPreview, null);

          return {
            conversation_id: convRow.id,
            reply,
            mode: candidate.provider,
            model_id: candidate.modelId,
            tool_calls: toolTrace,
            constraints: nextConstraints,
            pending_confirmation_id: nextPendingConfirmationId,
            preview: capturedPreview,
            placed_order: null,
            usage: {
              input_tokens: inTokens,
              output_tokens: outTokens,
            },
          };
        } catch (err) {
          console.warn(
            `Genie provider ${candidate.provider} (${candidate.modelId}) failed, falling back:`,
            err instanceof Error ? err.message : String(err)
          );
          if (emittedAnyDelta) {
            // Avoid corrupting an already-started SSE stream by concatenating another model's reply.
            break;
          }
        }
      }
    }

    // -----------------------------------------------------------------------
    // 5. Deterministic Rule-Based MCP Fallback ("basic mode")
    // -----------------------------------------------------------------------
    const fallbackResult = await runBasicModeFallback({
      parsed,
      constraints: nextConstraints,
      callTool: safeCallTool,
      city: profile.city,
    });

    await persistTurn(fallbackResult.reply, fallbackResult.preview, null);

    return {
      conversation_id: convRow.id,
      reply: fallbackResult.reply,
      mode: "basic",
      model_id: null,
      tool_calls: toolTrace,
      constraints: nextConstraints,
      pending_confirmation_id: nextPendingConfirmationId,
      preview: fallbackResult.preview,
      placed_order: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    };
  });
}
