"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ConversationConstraints } from "@/lib/agent/constraints";
import type {
  GenieMode,
  GenieTurnResult,
  ToolTraceEntry,
} from "@/lib/agent/genie";
import type { UserProfileView } from "@/lib/auth/service";
import type { CartView } from "@/lib/domain/cart";
import type { PreviewOrderResult } from "@/lib/domain/confirm";
import type { OrderView } from "@/lib/domain/orders";
import type { UsualOrderView } from "@/lib/domain/usual";
import { DietMark, MicMark, SpeakerMark } from "./BrandMarks";
import { OrderTimelineCard } from "./OrderTimelineCard";
import { SkeletonBlock } from "./Skeleton";

interface BrowserSpeechResultEvent {
  results: {
    [index: number]: {
      [index: number]: {
        transcript: string;
      };
    };
  };
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: BrowserSpeechResultEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

interface StoredMessagePart {
  type: "text" | "tool_trace" | "preview" | "order";
  text?: string;
  tool_calls?: ToolTraceEntry[];
  preview?: PreviewOrderResult;
  order?: OrderView;
}

export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant";
  text: string;
  toolCalls: ToolTraceEntry[];
  preview: PreviewOrderResult | null;
  order: OrderView | null;
  mode?: GenieMode;
  modelId?: string | null;
  createdAt?: string;
}

interface SuggestionsResponse {
  meal_period: string;
  city: string;
  weather: {
    available: boolean;
    label: string | null;
    temp_c: number | null;
  };
  chips: Array<{
    label: string;
    prompt: string;
    dish_name: string;
    restaurant_name: string;
    price: number;
    eta_minutes: number;
  }>;
}

interface ChatClientProps {
  profile: UserProfileView;
  initialConversationId: string | null;
  initialConstraints: ConversationConstraints;
  initialPendingConfirmationId: string | null;
  initialMessages: Array<{
    id: string;
    role: string;
    parts: unknown[];
    created_at: string;
  }>;
  initialCart: CartView;
  initialActiveOrder: OrderView | null;
  initialUsual: UsualOrderView | null;
  autoTriggerUsual?: boolean;
}

function hydrateMessages(
  rows: ChatClientProps["initialMessages"]
): ChatMessageItem[] {
  return rows.map((row) => {
    const parts = (row.parts ?? []) as StoredMessagePart[];
    const text = parts
      .filter((p) => p?.type === "text" && typeof p.text === "string")
      .map((p) => p.text!)
      .join("\n");
    const toolTracePart = parts.find((p) => p?.type === "tool_trace");
    const previewPart = parts.find((p) => p?.type === "preview");
    const orderPart = parts.find((p) => p?.type === "order");

    return {
      id: row.id,
      role: row.role === "user" ? "user" : "assistant",
      text,
      toolCalls: toolTracePart?.tool_calls ?? [],
      preview: previewPart?.preview ?? null,
      order: orderPart?.order ?? null,
      createdAt: row.created_at,
    };
  });
}

function formatModeLabel(mode?: GenieMode): string | null {
  if (!mode) return null;
  switch (mode) {
    case "gemini":
      return "GEMINI";
    case "groq":
      return "GROQ";
    case "basic":
      return "BASIC ENGINE";
    case "yes_gate":
      return "YES-GATE";
    case "ask_gate":
      return "CLARIFY GATE";
    case "usual_gate":
      return "PREFERENCE MEMORY";
  }
}

function renderFormattedText(text: string) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1">
      {lines.map((line, lineIdx) => {
        const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
        return (
          <p key={lineIdx} className={line.trim() === "" ? "h-1.5" : ""}>
            {tokens.map((tok, i) => {
              if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
                return (
                  <strong key={i} className="font-semibold text-[#1c1917]">
                    {tok.slice(2, -2)}
                  </strong>
                );
              }
              if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
                return (
                  <code
                    key={i}
                    className="rounded-[2px] border border-[#d6cec0] bg-[#eae3d5] px-1 py-0.5 text-[11px] text-[#1c1917]"
                  >
                    {tok.slice(1, -1)}
                  </code>
                );
              }
              return <span key={i}>{tok}</span>;
            })}
          </p>
        );
      })}
    </div>
  );
}

function getSpeechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function ChatClient({
  profile,
  initialConversationId,
  initialConstraints,
  initialPendingConfirmationId,
  initialMessages,
  initialCart,
  initialActiveOrder,
  initialUsual,
  autoTriggerUsual = false,
}: ChatClientProps) {
  const [conversationId, setConversationId] = useState<string | null>(
    initialConversationId
  );
  const [constraints, setConstraints] =
    useState<ConversationConstraints>(initialConstraints);
  const [pendingConfirmationId, setPendingConfirmationId] = useState<
    string | null
  >(initialPendingConfirmationId);
  const [messages, setMessages] = useState<ChatMessageItem[]>(() =>
    hydrateMessages(initialMessages)
  );
  const [cart, setCart] = useState<CartView>(initialCart);
  const [activeOrder, setActiveOrder] = useState<OrderView | null>(
    initialActiveOrder
  );
  const [usual, setUsual] = useState<UsualOrderView | null>(initialUsual);
  const [suggestions, setSuggestions] = useState<SuggestionsResponse | null>(
    null
  );
  const [loadingSuggestions, setLoadingSuggestions] = useState(true);

  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [streamingTools, setStreamingTools] = useState<ToolTraceEntry[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [cartUpdatingDishId, setCartUpdatingDishId] = useState<string | null>(
    null
  );

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const autoUsualFiredRef = useRef(false);

  const refreshCart = useCallback(async () => {
    try {
      const res = await fetch("/api/cart", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as CartView;
        setCart(data);
      }
    } catch {
      // Non-fatal
    }
  }, []);

  const refreshUsual = useCallback(async () => {
    try {
      const res = await fetch("/api/orders/usual", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { usual: UsualOrderView | null };
        setUsual(data.usual);
      }
    } catch {
      // Non-fatal
    }
  }, []);

  const speakText = useCallback(
    (text: string) => {
      if (!voiceReplyEnabled || typeof window === "undefined") return;
      if (!("speechSynthesis" in window)) return;
      try {
        window.speechSynthesis.cancel();
        const plain = text.replace(/\*\*/g, "").replace(/`/g, "").slice(0, 400);
        const utter = new SpeechSynthesisUtterance(plain);
        utter.lang = "en-IN";
        window.speechSynthesis.speak(utter);
      } catch {
        // Ignore TTS failure
      }
    },
    [voiceReplyEnabled]
  );

  const sendTurn = useCallback(
    async (payload: {
      message?: string;
      action?: "confirm" | "cancel_pending" | "preview_usual";
    }) => {
      if (busy) return;
      setError(null);
      setBusy(true);
      setStreamingTools([]);
      setStreamingText("");

      const userLabel =
        payload.action === "confirm"
          ? payload.message || "yes"
          : payload.action === "cancel_pending"
            ? payload.message || "cancel"
            : payload.action === "preview_usual"
              ? payload.message || "order my usual"
              : (payload.message ?? "").trim();

      if (!userLabel) {
        setBusy(false);
        return;
      }

      const tempUserMsg: ChatMessageItem = {
        id: `user-${Date.now()}`,
        role: "user",
        text: userLabel,
        toolCalls: [],
        preview: null,
        order: null,
      };
      setMessages((prev) => [...prev, tempUserMsg]);

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversation_id: conversationId,
            message: payload.message,
            action: payload.action,
            stream: true,
          }),
        });

        if (!res.ok || !res.body) {
          const errJson = await res.json().catch(() => null);
          throw new Error(
            errJson?.error?.message || "Genie could not process your message."
          );
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finalResult: GenieTurnResult | null = null;
        let streamErrMessage: string | null = null;
        const collectedTools: ToolTraceEntry[] = [];
        let accumulatedText = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            const lines = frame.split("\n");
            let eventName = "message";
            const dataLines: string[] = [];

            for (const line of lines) {
              if (line.startsWith("event:")) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (dataLines.length === 0) continue;

            const rawData = dataLines.join("\n");
            try {
              const parsed = JSON.parse(rawData);
              if (eventName === "tool_call") {
                collectedTools.push(parsed as ToolTraceEntry);
                setStreamingTools([...collectedTools]);
              } else if (eventName === "delta") {
                const delta =
                  typeof parsed.text === "string" ? parsed.text : "";
                if (delta) {
                  accumulatedText += delta;
                  setStreamingText(accumulatedText);
                }
              } else if (eventName === "done") {
                finalResult = parsed as GenieTurnResult;
              } else if (eventName === "error") {
                streamErrMessage =
                  parsed?.error?.message || "Streaming turn failed.";
              }
            } catch {
              // Skip unparseable SSE event
            }
          }
        }

        if (streamErrMessage) {
          throw new Error(streamErrMessage);
        }

        if (finalResult) {
          setConversationId(finalResult.conversation_id);
          setConstraints(finalResult.constraints);
          setPendingConfirmationId(finalResult.pending_confirmation_id);

          const assistantMsg: ChatMessageItem = {
            id: `asst-${Date.now()}`,
            role: "assistant",
            text: finalResult.reply,
            toolCalls: finalResult.tool_calls ?? collectedTools,
            preview: finalResult.preview,
            order: finalResult.placed_order,
            mode: finalResult.mode,
            modelId: finalResult.model_id,
          };
          setMessages((prev) => [...prev, assistantMsg]);

          if (finalResult.placed_order) {
            setActiveOrder(finalResult.placed_order);
            void refreshUsual();
          }
          speakText(finalResult.reply);
        }

        await refreshCart();
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Something went wrong.";
        setError(msg);
      } finally {
        setStreamingTools([]);
        setStreamingText("");
        setBusy(false);
      }
    },
    [busy, conversationId, refreshCart, refreshUsual, speakText]
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingText, streamingTools.length]);

  useEffect(() => {
    let active = true;
    const ctor = getSpeechCtor();
    if (ctor) {
      queueMicrotask(() => {
        if (active) setSpeechSupported(true);
      });
    }

    (async () => {
      try {
        const res = await fetch("/api/suggestions", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as SuggestionsResponse;
        if (active) setSuggestions(data);
      } catch {
        // Optional contextual strip
      } finally {
        if (active) setLoadingSuggestions(false);
      }
    })();

    return () => {
      active = false;
      recognitionRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (autoTriggerUsual && !autoUsualFiredRef.current && !busy) {
      autoUsualFiredRef.current = true;
      void sendTurn({ action: "preview_usual" });
    }
  }, [autoTriggerUsual, busy, sendTurn]);

  async function handleNewChat() {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "new_chat" }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message || "Could not start new chat.");
      }
      setConversationId(data.conversation.id);
      setConstraints(data.conversation.constraints);
      setPendingConfirmationId(null);
      setMessages([]);
      setCart(data.cart);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not reset conversation."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleCartItemQuantity(dishId: string, nextQty: number) {
    setCartUpdatingDishId(dishId);
    setError(null);
    try {
      const res = await fetch("/api/cart", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dish_id: dishId,
          quantity: Math.max(0, nextQty),
          mode: "set",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Could not update cart.");
        return;
      }
      setCart(data as CartView);
      setPendingConfirmationId(null);
    } catch {
      setError("Network error while updating cart.");
    } finally {
      setCartUpdatingDishId(null);
    }
  }

  function handleVoiceToggle() {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const Ctor = getSpeechCtor();
    if (!Ctor) return;

    const recognition = new Ctor();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || busy) return;
    setInput("");
    void sendTurn({ message: trimmed });
  }

  const activeAllergens = Array.from(
    new Set([...profile.allergens, ...constraints.allergens])
  );
  const extraConvAllergens = constraints.allergens.filter(
    (a) => !profile.allergens.includes(a)
  );
  const effectiveDiet = constraints.diet ?? profile.diet;

  const starterChips = [
    "order something spicy under ₹300 that arrives in 30 minutes",
    "kuch spicy veg mangwao 300 ke andar",
    "something nice",
    ...(profile.allergens.includes("shellfish")
      ? ["I want prawn curry"]
      : ["get me a light meal"]),
  ];

  const followUpChips = [
    "make it two",
    "swap for something less spicy",
    "cancel",
  ];

  const cartSidebarContent = (
    <div className="flex flex-col h-full bg-[#faf7f2]">
      <div className="flex items-center justify-between border-b border-[#d6cec0] bg-[#eae3d5] px-4 py-3">
        <div>
          <h2 className="font-bold text-sm text-[#1c1917]">Active Cart</h2>
          <p className="font-mono-num text-[10px] text-[#575049]">
            {cart.restaurant ? cart.restaurant.name : "No restaurant selected"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setMobileCartOpen(false)}
          className="lg:hidden rounded-[2px] border border-[#aca18f] bg-[#faf7f2] px-2.5 py-1 text-xs font-semibold text-[#1c1917] cursor-pointer"
        >
          Close
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {cart.items.length === 0 ? (
          <div className="rounded-[3px] border border-[#d6cec0] bg-[#f4efe6] p-5 text-center">
            <p className="text-xs font-semibold text-[#1c1917]">
              Cart is empty
            </p>
            <p className="mt-1 text-[11px] text-[#575049]">
              Ask Genie to search dishes and generate a Safety Receipt preview.
            </p>
          </div>
        ) : (
          cart.items.map((item) => (
            <div
              key={item.dish_id}
              className="rounded-[3px] border border-[#d6cec0] bg-[#f4efe6] p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <DietMark
                      vegType={item.veg_type}
                      jainFriendly={item.jain_friendly}
                    />
                    <p className="text-xs font-semibold text-[#1c1917] truncate">
                      {item.name}
                    </p>
                  </div>
                  <p className="font-mono-num mt-1 text-[10px] text-[#575049]">
                    Spice {item.spice_level}/5 · ₹{item.unit_price} each
                  </p>
                </div>
                <p className="font-mono-num text-xs font-semibold text-[#1c1917] shrink-0">
                  ₹{item.line_total}
                </p>
              </div>

              {item.allergens.length > 0 && (
                <p className="font-mono-num mt-1 text-[10px] text-[#575049]">
                  Tags: {item.allergens.join(", ")}
                </p>
              )}

              <div className="mt-2.5 flex items-center justify-between">
                <div className="inline-flex items-center rounded-[2px] border border-[#aca18f] bg-[#faf7f2]">
                  <button
                    type="button"
                    disabled={cartUpdatingDishId === item.dish_id || busy}
                    onClick={() =>
                      void handleCartItemQuantity(
                        item.dish_id,
                        item.quantity - 1
                      )
                    }
                    className="px-2.5 py-1 font-mono-num text-xs font-bold text-[#1c1917] hover:bg-[#eae3d5] disabled:opacity-50 cursor-pointer"
                  >
                    -
                  </button>
                  <span className="px-2.5 font-mono-num text-xs font-semibold text-[#1c1917]">
                    {item.quantity}
                  </span>
                  <button
                    type="button"
                    disabled={
                      cartUpdatingDishId === item.dish_id ||
                      busy ||
                      item.quantity >= 20
                    }
                    onClick={() =>
                      void handleCartItemQuantity(
                        item.dish_id,
                        item.quantity + 1
                      )
                    }
                    className="px-2.5 py-1 font-mono-num text-xs font-bold text-[#1c1917] hover:bg-[#eae3d5] disabled:opacity-50 cursor-pointer"
                  >
                    +
                  </button>
                </div>
                <button
                  type="button"
                  disabled={cartUpdatingDishId === item.dish_id || busy}
                  onClick={() => void handleCartItemQuantity(item.dish_id, 0)}
                  className="font-mono-num text-[11px] font-semibold text-[#9e2a2b] hover:underline disabled:opacity-50 cursor-pointer"
                >
                  Remove
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {cart.items.length > 0 && (
        <div className="border-t border-[#d6cec0] bg-[#eae3d5]/60 p-4 space-y-2.5">
          <div className="flex justify-between text-xs text-[#575049]">
            <span>ETA (prep + travel)</span>
            <span className="font-mono-num font-semibold text-[#1c1917]">
              {cart.eta_minutes}m
            </span>
          </div>
          <div className="flex justify-between text-sm font-bold text-[#1c1917]">
            <span>Subtotal</span>
            <span className="font-mono-num">₹{cart.total}</span>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setMobileCartOpen(false);
              void sendTurn({ message: "preview my cart" });
            }}
            className="w-full rounded-[3px] border border-[#962d0d] bg-[#b83a14] py-2.5 text-xs font-semibold text-[#faf7f2] hover:bg-[#962d0d] disabled:opacity-60 transition-colors cursor-pointer"
          >
            Generate Safety Receipt Preview
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex-1 max-w-6xl w-full mx-auto px-3 sm:px-6 py-4 flex flex-col lg:flex-row gap-4 min-h-0">
      {/* Main Chat Sheet */}
      <div className="flex-1 flex flex-col rounded-[3px] border border-[#aca18f] bg-[#faf7f2] overflow-hidden min-h-[calc(100vh-7rem)] lg:h-[calc(100vh-6rem)]">
        {/* Top Safety Context Strip */}
        <div className="border-b border-[#d6cec0] bg-[#eae3d5] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 font-mono-num text-[11px]">
            <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#b7cebd] bg-[#e4ede6] px-2 py-0.5 font-semibold text-[#1e5631] uppercase">
              <DietMark
                vegType={effectiveDiet}
                jainFriendly={effectiveDiet === "jain"}
              />
              {effectiveDiet}
            </span>
            <span className="rounded-[2px] border border-[#d6cec0] bg-[#faf7f2] px-2 py-0.5 font-medium text-[#1c1917]">
              {profile.city}
            </span>
            {activeAllergens.map((a) => (
              <span
                key={a}
                className={`rounded-[2px] border px-2 py-0.5 font-semibold uppercase ${
                  extraConvAllergens.includes(a)
                    ? "bg-[#9e2a2b] text-[#faf7f2] border-[#9e2a2b]"
                    : "bg-[#f2e2e2] text-[#9e2a2b] border-[#d9b2b2]"
                }`}
              >
                NO {a.replace("_", " ")}
              </span>
            ))}
            {constraints.maxTotal !== null ? (
              <span className="rounded-[2px] border border-[#d8c396] bg-[#f2ead8] px-2 py-0.5 font-semibold text-[#855800]">
                CAP ₹{constraints.maxTotal}
              </span>
            ) : (
              profile.budget !== null && (
                <span className="rounded-[2px] border border-[#d6cec0] bg-[#faf7f2] px-2 py-0.5 text-[#575049]">
                  BUDGET ₹{profile.budget}
                </span>
              )
            )}
            {constraints.maxEtaMinutes !== null && (
              <span className="rounded-[2px] border border-[#d6cec0] bg-[#faf7f2] px-2 py-0.5 font-semibold text-[#1c1917]">
                MAX {constraints.maxEtaMinutes}M
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setVoiceReplyEnabled((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                voiceReplyEnabled
                  ? "bg-[#1c1917] border-[#1c1917] text-[#faf7f2]"
                  : "bg-[#faf7f2] border-[#aca18f] text-[#575049] hover:text-[#1c1917]"
              }`}
              title="Toggle spoken Genie replies"
            >
              <SpeakerMark enabled={voiceReplyEnabled} />
              <span>{voiceReplyEnabled ? "Audio On" : "Audio Off"}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleNewChat()}
              className="rounded-[2px] border border-[#aca18f] bg-[#faf7f2] px-2.5 py-1 text-[11px] font-semibold text-[#1c1917] hover:bg-[#d6cec0] disabled:opacity-50 transition-colors cursor-pointer"
            >
              New Session
            </button>
            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              className="lg:hidden rounded-[2px] border border-[#1c1917] bg-[#1c1917] px-2.5 py-1 font-mono-num text-[11px] font-semibold text-[#faf7f2] cursor-pointer"
            >
              Cart ({cart.item_count})
            </button>
          </div>
        </div>

        {/* Active Live Order Bar */}
        {activeOrder &&
          activeOrder.status !== "DELIVERED" &&
          activeOrder.status !== "CANCELLED" && (
            <div className="border-b border-[#d6cec0] bg-[#f4efe6] px-4 py-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-mono-num text-[10px] font-semibold uppercase tracking-wider text-[#b83a14]">
                  Active Order Stream
                </span>
                <Link
                  href="/orders"
                  className="text-[11px] font-semibold text-[#b83a14] hover:underline"
                >
                  Open Orders Ledger
                </Link>
              </div>
              <OrderTimelineCard
                key={activeOrder.id}
                initialOrder={activeOrder}
                onOrderUpdate={setActiveOrder}
                compact
              />
            </div>
          )}

        {/* Scrollable Message Area */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {/* G2 "Your Usual" Banner */}
          {usual && messages.length === 0 && (
            <div
              className={`rounded-[3px] border p-4 bg-[#f4efe6] ${
                usual.safety_ok ? "border-[#b7cebd]" : "border-[#d9b2b2]"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span
                    className={`font-mono-num inline-block rounded-[2px] border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                      usual.safety_ok
                        ? "bg-[#e4ede6] text-[#1e5631] border-[#b7cebd]"
                        : "bg-[#f2e2e2] text-[#9e2a2b] border-[#d9b2b2]"
                    }`}
                  >
                    {usual.safety_ok
                      ? "Your Usual · Guard Verified"
                      : "Your Usual · Blocked by Safety Guard"}
                  </span>
                  <p className="mt-1.5 text-sm font-bold text-[#1c1917]">
                    {usual.items
                      .map((i) => `${i.quantity}x ${i.name}`)
                      .join(", ")}{" "}
                    from {usual.restaurant.name}
                  </p>
                  <p className="font-mono-num text-xs text-[#575049]">
                    Ordered {usual.order_count}x previously · Subtotal ₹
                    {usual.total}
                  </p>
                  {!usual.safety_ok && (
                    <p className="mt-1.5 text-xs font-medium text-[#9e2a2b]">
                      Blocked reason: {usual.blocked_reasons.join("; ")}
                    </p>
                  )}
                </div>

                {usual.safety_ok && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void sendTurn({ action: "preview_usual" })}
                    className="rounded-[3px] border border-[#1c1917] bg-[#1c1917] px-3.5 py-2 text-xs font-semibold text-[#faf7f2] hover:bg-[#332e2a] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                  >
                    Preview Usual Order
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Welcome & Contextual Suggestions */}
          {messages.length === 0 && (
            <div className="rounded-[3px] border border-[#d6cec0] bg-[#f4efe6] p-5 space-y-4">
              <div>
                <h1 className="text-xl font-bold text-[#1c1917]">
                  Twiggy Genie Ordering Desk
                </h1>
                <p className="mt-1 text-xs sm:text-sm text-[#575049]">
                  State what you want in English or Hinglish. Your{" "}
                  <strong className="text-[#1c1917] capitalize">
                    {profile.diet}
                  </strong>{" "}
                  diet and allergen exclusions are enforced on every tool call,
                  followed by a Safety Receipt preview before confirmation.
                </p>
              </div>

              {/* Weather / IST Meal Suggestions with Skeleton Loader */}
              {loadingSuggestions ? (
                <div className="space-y-2" role="status" aria-label="Loading contextual picks">
                  <SkeletonBlock className="h-3 w-52" />
                  <div className="flex flex-wrap gap-2">
                    <SkeletonBlock className="h-7 w-40" />
                    <SkeletonBlock className="h-7 w-44" />
                    <SkeletonBlock className="h-7 w-36" />
                  </div>
                </div>
              ) : (
                suggestions &&
                suggestions.chips.length > 0 && (
                  <div>
                    <p className="font-mono-num text-[10px] font-semibold uppercase tracking-wider text-[#575049]">
                      {suggestions.meal_period}
                      {suggestions.weather.available &&
                      suggestions.weather.temp_c !== null
                        ? ` · ${suggestions.weather.temp_c}°C ${suggestions.weather.label ?? ""}`
                        : ""}{" "}
                      · {suggestions.city} Verified Picks
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {suggestions.chips.map((chip) => (
                        <button
                          key={chip.prompt}
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void sendTurn({ message: chip.prompt })
                          }
                          className="rounded-[2px] border border-[#b7cebd] bg-[#e4ede6] px-3 py-1.5 text-xs font-semibold text-[#1e5631] hover:bg-[#d5e4d8] disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          {chip.label}{" "}
                          <span className="font-mono-num font-normal">
                            · {chip.eta_minutes}m
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )
              )}

              <div>
                <p className="font-mono-num text-[10px] font-semibold uppercase tracking-wider text-[#575049]">
                  Sample Requests (English, Hinglish &amp; Guardrail Prompts)
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {starterChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={busy}
                      onClick={() => void sendTurn({ message: chip })}
                      className="rounded-[2px] border border-[#aca18f] bg-[#faf7f2] px-3 py-1.5 text-xs font-medium text-[#1c1917] hover:border-[#b83a14] hover:bg-[#eae3d5] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Message List */}
          {messages.map((msg) => {
            const isUser = msg.role === "user";
            const modeLabel = formatModeLabel(msg.mode);
            const preview = msg.preview;
            const isActivePreview =
              preview && preview.confirmation_id === pendingConfirmationId;

            return (
              <div
                key={msg.id}
                className={`flex flex-col gap-2 ${
                  isUser ? "items-end" : "items-start"
                }`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[82%] rounded-[3px] px-4 py-3 text-sm leading-relaxed ${
                    isUser
                      ? "bg-[#1c1917] text-[#faf7f2]"
                      : "bg-[#f4efe6] border border-[#d6cec0] text-[#1c1917]"
                  }`}
                >
                  {!isUser && modeLabel && (
                    <div className="mb-1.5 flex items-center gap-2 font-mono-num">
                      <span className="rounded-[2px] border border-[#aca18f] bg-[#faf7f2] px-1.5 py-0.5 text-[10px] font-semibold text-[#1c1917]">
                        {modeLabel}
                      </span>
                      {msg.modelId && (
                        <span className="text-[10px] text-[#575049]">
                          {msg.modelId}
                        </span>
                      )}
                    </div>
                  )}
                  {isUser ? msg.text : renderFormattedText(msg.text)}
                </div>

                {/* Collapsible Tool-Call Trace (G1: Light architectural JSON ledger) */}
                {!isUser && msg.toolCalls.length > 0 && (
                  <details className="max-w-[95%] sm:max-w-[85%] w-full rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] text-xs overflow-hidden">
                    <summary className="cursor-pointer select-none px-3.5 py-2 font-mono-num text-[11px] font-semibold text-[#575049] hover:bg-[#eae3d5] flex items-center justify-between">
                      <span>
                        MCP Tool Trace ({msg.toolCalls.length} call
                        {msg.toolCalls.length === 1 ? "" : "s"})
                      </span>
                      <span className="text-[10px] text-[#b83a14]">
                        {msg.toolCalls.some((t) => t.isError)
                          ? "Guard intercepted call"
                          : "View payload"}
                      </span>
                    </summary>
                    <div className="border-t border-[#d6cec0] divide-y divide-[#d6cec0] p-2.5 space-y-2 bg-[#f4efe6]">
                      {msg.toolCalls.map((tc, idx) => (
                        <div
                          key={`${tc.toolName}-${idx}`}
                          className="pt-2 first:pt-0"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 font-mono-num">
                            <span className="font-semibold text-[#1c1917]">
                              {tc.toolName}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {tc.isError && (
                                <span className="rounded-[2px] border border-[#d9b2b2] bg-[#f2e2e2] px-1.5 py-0.5 text-[10px] font-semibold text-[#9e2a2b]">
                                  BLOCKED
                                </span>
                              )}
                              <span className="text-[10px] text-[#575049]">
                                {tc.durationMs}ms
                              </span>
                            </div>
                          </div>
                          {tc.blockReason && (
                            <p className="mt-1 rounded-[2px] bg-[#f2e2e2] px-2 py-1 text-[11px] text-[#9e2a2b] border border-[#d9b2b2]">
                              {tc.blockReason}
                            </p>
                          )}
                          <pre className="mt-1 overflow-x-auto rounded-[2px] border border-[#d6cec0] bg-[#eae3d5] p-2 text-[10px] text-[#1c1917] max-h-28">
                            {JSON.stringify(tc.args, null, 2)}
                          </pre>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {/* Printed Kitchen-Ledger Order Preview & Safety Receipt Card */}
                {!isUser && preview && (
                  <div className="max-w-[95%] sm:max-w-[85%] w-full rounded-[3px] border border-[#aca18f] bg-[#faf7f2] p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#d6cec0] pb-2.5">
                      <div>
                        <span className="font-mono-num inline-block rounded-[2px] bg-[#e4ede6] border border-[#b7cebd] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#1e5631]">
                          Safety Receipt · Verified
                        </span>
                        <h3 className="mt-1.5 font-bold text-base text-[#1c1917]">
                          {preview.restaurant.name}
                        </h3>
                        <p className="font-mono-num text-[11px] text-[#575049]">
                          ETA {preview.eta_minutes}m (prep{" "}
                          {preview.prep_minutes}m + travel{" "}
                          {preview.travel_minutes}m · {preview.distance_km} km)
                        </p>
                      </div>
                      <div className="text-right font-mono-num">
                        <p className="text-lg font-bold text-[#1c1917]">
                          ₹{preview.total}
                        </p>
                        <p className="text-[10px] text-[#575049]">
                          Valid until{" "}
                          {new Date(preview.expires_at).toLocaleTimeString(
                            "en-IN",
                            { hour: "2-digit", minute: "2-digit" }
                          )}
                        </p>
                      </div>
                    </div>

                    <ul className="divide-y divide-[#d6cec0] border-b border-[#d6cec0] text-xs">
                      {preview.items.map((item) => {
                        const receiptItem = preview.safety_receipt.items.find(
                          (ri) => ri.dish_id === item.dish_id
                        );
                        return (
                          <li
                            key={item.dish_id}
                            className="py-2.5 flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <DietMark
                                  vegType={item.veg_type}
                                  jainFriendly={item.jain_friendly}
                                />
                                <p className="font-semibold text-[#1c1917]">
                                  <span className="font-mono-num">
                                    {item.quantity}x
                                  </span>{" "}
                                  {item.name}
                                </p>
                              </div>
                              <p className="font-mono-num text-[10px] text-[#575049] mt-0.5">
                                {item.allergens.length > 0
                                  ? `Tags: ${item.allergens.join(", ")}`
                                  : "Tags: none"}
                              </p>
                              {receiptItem && (
                                <div className="font-mono-num mt-1 flex flex-wrap gap-1 text-[9px] font-semibold uppercase">
                                  <span
                                    className={`rounded-[2px] border px-1.5 py-0.5 ${
                                      receiptItem.diet_check === "passed"
                                        ? "bg-[#e4ede6] text-[#1e5631] border-[#b7cebd]"
                                        : "bg-[#f2e2e2] text-[#9e2a2b] border-[#d9b2b2]"
                                    }`}
                                  >
                                    DIET: {receiptItem.diet_check}
                                  </span>
                                  <span
                                    className={`rounded-[2px] border px-1.5 py-0.5 ${
                                      receiptItem.allergen_check === "passed"
                                        ? "bg-[#e4ede6] text-[#1e5631] border-[#b7cebd]"
                                        : "bg-[#f2e2e2] text-[#9e2a2b] border-[#d9b2b2]"
                                    }`}
                                  >
                                    ALLERGENS: {receiptItem.allergen_check}
                                  </span>
                                </div>
                              )}
                            </div>
                            <span className="font-mono-num font-semibold text-[#1c1917] shrink-0">
                              ₹{item.line_total}
                            </span>
                          </li>
                        );
                      })}
                    </ul>

                    {/* 4-Cell Safety Receipt Ledger */}
                    <div className="font-mono-num grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px]">
                      <div className="rounded-[2px] bg-[#f4efe6] border border-[#d6cec0] px-2.5 py-1.5">
                        <p className="font-semibold text-[#1e5631]">
                          DIET PASSED
                        </p>
                        <p className="uppercase text-[#1c1917]">
                          {preview.safety_receipt.diet.effective_diet}
                        </p>
                      </div>
                      <div className="rounded-[2px] bg-[#f4efe6] border border-[#d6cec0] px-2.5 py-1.5">
                        <p className="font-semibold text-[#1e5631]">
                          ALLERGENS CLEAR
                        </p>
                        <p className="truncate text-[#1c1917]">
                          {preview.safety_receipt.allergens.blocked_allergens
                            .length > 0
                            ? `No ${preview.safety_receipt.allergens.blocked_allergens.join(", ")}`
                            : "None excluded"}
                        </p>
                      </div>
                      <div className="rounded-[2px] bg-[#f4efe6] border border-[#d6cec0] px-2.5 py-1.5">
                        <p className="font-semibold text-[#1e5631]">
                          KITCHEN OPEN
                        </p>
                        <p className="text-[#1c1917]">
                          {preview.safety_receipt.restaurant.city}
                        </p>
                      </div>
                      <div className="rounded-[2px] bg-[#f4efe6] border border-[#d6cec0] px-2.5 py-1.5">
                        <p className="font-semibold text-[#575049]">BUDGET</p>
                        <p className="truncate text-[#1c1917]">
                          {preview.safety_receipt.budget.request_max_total !==
                          null
                            ? `₹${preview.total} / ₹${preview.safety_receipt.budget.request_max_total}`
                            : preview.safety_receipt.budget.profile_budget !==
                                null
                              ? `₹${preview.total} / ₹${preview.safety_receipt.budget.profile_budget}`
                              : "Uncapped"}
                        </p>
                      </div>
                    </div>

                    {/* What SafePlate Filtered Out */}
                    {preview.safety_receipt.filtered_out && (
                      <details className="rounded-[2px] border border-[#d6cec0] bg-[#f4efe6] text-[11px] overflow-hidden">
                        <summary className="cursor-pointer select-none px-3 py-2 font-mono-num text-[10px] font-semibold text-[#575049] hover:bg-[#eae3d5] flex items-center justify-between gap-2">
                          <span>
                            Filtered Out on Menu (
                            {preview.safety_receipt.filtered_out.blocked_on_menu}
                            /
                            {
                              preview.safety_receipt.filtered_out
                                .restaurant_menu_total
                            }{" "}
                            dishes blocked)
                          </span>
                          <span className="text-[#1e5631] shrink-0">
                            DESCRIPTION STRIPPED
                          </span>
                        </summary>
                        <div className="border-t border-[#d6cec0] px-3 py-2.5 space-y-2 bg-[#faf7f2]">
                          <div className="font-mono-num flex flex-wrap gap-1.5 text-[10px]">
                            <span className="rounded-[2px] bg-[#e4ede6] border border-[#b7cebd] px-2 py-0.5 text-[#1e5631] font-semibold">
                              {preview.safety_receipt.filtered_out.allowed_on_menu}{" "}
                              ALLOWED
                            </span>
                            {Object.entries(
                              preview.safety_receipt.filtered_out.by_code
                            ).map(([code, count]) => (
                              <span
                                key={code}
                                className="rounded-[2px] bg-[#f2e2e2] border border-[#d9b2b2] px-2 py-0.5 text-[#9e2a2b] font-semibold"
                              >
                                {count} {code.replaceAll("_", " ")}
                              </span>
                            ))}
                          </div>
                          {preview.safety_receipt.filtered_out.sample_blocked
                            .length > 0 ? (
                            <ul className="space-y-1 text-[11px]">
                              {preview.safety_receipt.filtered_out.sample_blocked.map(
                                (b) => (
                                  <li
                                    key={b.dish_id}
                                    className="rounded-[2px] bg-[#f4efe6] border border-[#d6cec0] px-2.5 py-1.5"
                                  >
                                    <span className="font-semibold text-[#1c1917]">
                                      {b.name}
                                    </span>
                                    <span className="text-[#9e2a2b]">
                                      : {b.reasons.join("; ")}
                                    </span>
                                  </li>
                                )
                              )}
                            </ul>
                          ) : (
                            <p className="text-[#1e5631]">
                              Every dish on this restaurant&rsquo;s menu passed
                              your active safety guard.
                            </p>
                          )}
                        </div>
                      </details>
                    )}

                    {(preview.needs_extra_confirmation ||
                      preview.warnings.length > 0) && (
                      <div className="rounded-[2px] border border-[#d8c396] bg-[#f2ead8] px-3 py-2 text-xs text-[#855800] space-y-1">
                        {preview.needs_extra_confirmation && (
                          <p className="font-semibold">
                            High-value guard: Orders above ₹2,000 require two
                            explicit confirmation steps.
                          </p>
                        )}
                        {preview.warnings.map((w, i) => (
                          <p key={i}>{w}</p>
                        ))}
                      </div>
                    )}

                    {isActivePreview ? (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void sendTurn({ action: "confirm" })}
                          className="flex-1 rounded-[3px] border border-[#1e5631] bg-[#1e5631] px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-[#faf7f2] hover:bg-[#164225] disabled:opacity-60 transition-colors cursor-pointer"
                        >
                          {constraints.highValuePrompted
                            ? "Confirm High-Value Order (Step 2)"
                            : `Confirm & Place Order (₹${preview.total})`}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void sendTurn({ action: "cancel_pending" })
                          }
                          className="rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-4 py-2.5 text-xs font-semibold text-[#1c1917] hover:bg-[#eae3d5] disabled:opacity-60 transition-colors cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <p className="text-[11px] text-[#575049]">
                        {pendingConfirmationId
                          ? "Superseded by a newer preview ticket."
                          : "Preview ticket closed. Ask Genie to preview again if you want to reorder."}
                      </p>
                    )}
                  </div>
                )}

                {/* Inline Live Order Tracking Card (G3) */}
                {!isUser && msg.order && (
                  <div className="max-w-[95%] sm:max-w-[85%] w-full">
                    <OrderTimelineCard
                      initialOrder={msg.order}
                      onOrderUpdate={(updated) => {
                        if (activeOrder?.id === updated.id) {
                          setActiveOrder(updated);
                        }
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })}

          {/* Live Streaming Status with Skeleton */}
          {busy && (
            <div className="flex flex-col items-start gap-2 w-full">
              {streamingTools.length > 0 && (
                <div className="flex flex-wrap gap-1.5 font-mono-num">
                  {streamingTools.map((t, i) => (
                    <span
                      key={`${t.toolName}-${i}`}
                      className={`inline-flex items-center gap-1 rounded-[2px] border px-2 py-0.5 text-[10px] font-semibold ${
                        t.isError
                          ? "border-[#d9b2b2] bg-[#f2e2e2] text-[#9e2a2b]"
                          : "border-[#aca18f] bg-[#eae3d5] text-[#1c1917]"
                      }`}
                    >
                      {t.toolName} · {t.durationMs}ms
                    </span>
                  ))}
                </div>
              )}

              <div className="max-w-[85%] w-full sm:w-auto min-w-[260px] rounded-[3px] border border-[#d6cec0] bg-[#f4efe6] px-4 py-3 text-sm text-[#1c1917]">
                {streamingText ? (
                  renderFormattedText(streamingText)
                ) : (
                  <div className="space-y-2" role="status" aria-label="Genie is verifying options">
                    <p className="font-mono-num text-[11px] text-[#575049]">
                      Verifying dishes via MCP tools...
                    </p>
                    <SkeletonBlock className="h-3.5 w-60 max-w-full" />
                    <SkeletonBlock className="h-3.5 w-44 max-w-full" />
                  </div>
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-[3px] border border-[#d9b2b2] bg-[#f2e2e2] px-4 py-2.5 text-xs font-semibold text-[#9e2a2b]">
              {error}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Multi-turn Quick Follow-up Chips */}
        {pendingConfirmationId && !busy && (
          <div className="border-t border-[#d6cec0] bg-[#f4efe6] px-4 py-2 flex flex-wrap items-center gap-1.5">
            <span className="font-mono-num text-[10px] font-semibold uppercase tracking-wider text-[#575049] mr-1">
              Modify:
            </span>
            {followUpChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => void sendTurn({ message: chip })}
                className="rounded-[2px] border border-[#aca18f] bg-[#faf7f2] px-2.5 py-1 text-[11px] font-medium text-[#1c1917] hover:border-[#b83a14] hover:bg-[#eae3d5] cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="border-t border-[#d6cec0] bg-[#eae3d5] p-3 flex items-center gap-2"
        >
          {speechSupported && (
            <button
              type="button"
              onClick={handleVoiceToggle}
              disabled={busy}
              title="Voice input (en-IN)"
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] border transition-colors cursor-pointer ${
                listening
                  ? "border-[#9e2a2b] bg-[#f2e2e2] text-[#9e2a2b] animate-pulse"
                  : "border-[#aca18f] bg-[#faf7f2] text-[#1c1917] hover:bg-[#f4efe6]"
              }`}
            >
              <MicMark active={listening} />
            </button>
          )}
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              pendingConfirmationId
                ? 'Reply "yes" to confirm, or modify (e.g. "make it two")...'
                : 'Enter order request (e.g. "spicy veg under ₹300 in 30 min")...'
            }
            disabled={busy}
            className="flex-1 rounded-[3px] border border-[#aca18f] bg-[#faf7f2] px-3.5 py-2.5 text-sm text-[#1c1917] focus:outline-none focus:border-[#b83a14] disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            className="h-10 rounded-[3px] border border-[#962d0d] bg-[#b83a14] px-4 text-xs font-semibold uppercase tracking-wider text-[#faf7f2] hover:bg-[#962d0d] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
          >
            Send
          </button>
        </form>
      </div>

      {/* Desktop Cart Sidebar */}
      <aside className="hidden lg:flex w-80 shrink-0 flex-col rounded-[3px] border border-[#aca18f] bg-[#faf7f2] overflow-hidden h-[calc(100vh-6rem)]">
        {cartSidebarContent}
      </aside>

      {/* Mobile Cart Drawer */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-30 lg:hidden flex justify-end bg-[#1c1917]/50">
          <div className="w-80 max-w-[90vw] h-full bg-[#faf7f2] border-l border-[#aca18f] flex flex-col">
            {cartSidebarContent}
          </div>
        </div>
      )}
    </div>
  );
}
