"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ConversationConstraints } from "@/lib/agent/constraints";
import type { GenieMode, GenieTurnResult, ToolTraceEntry } from "@/lib/agent/genie";
import type { UserProfileView } from "@/lib/auth/service";
import type { CartView } from "@/lib/domain/cart";
import type { PreviewOrderResult } from "@/lib/domain/confirm";
import type { OrderView } from "@/lib/domain/orders";
import type { UsualOrderView } from "@/lib/domain/usual";
import { OrderTimelineCard } from "./OrderTimelineCard";

// Minimal typed Web Speech API interface (avoids `any`)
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

function formatModeBadge(mode?: GenieMode): { label: string; className: string } | null {
  if (!mode) return null;
  switch (mode) {
    case "gemini":
      return {
        label: "Gemini",
        className: "bg-sky-50 text-sky-800 border-sky-200",
      };
    case "groq":
      return {
        label: "Groq",
        className: "bg-indigo-50 text-indigo-800 border-indigo-200",
      };
    case "basic":
      return {
        label: "Basic Mode",
        className: "bg-amber-50 text-amber-800 border-amber-200",
      };
    case "yes_gate":
      return {
        label: "Yes-Gate",
        className: "bg-emerald-50 text-emerald-800 border-emerald-200",
      };
    case "ask_gate":
      return {
        label: "Clarify",
        className: "bg-orange-50 text-orange-800 border-orange-200",
      };
    case "usual_gate":
      return {
        label: "Your Usual",
        className: "bg-violet-50 text-violet-800 border-violet-200",
      };
  }
}

function renderFormattedText(text: string) {
  // Simple safe inline renderer supporting **bold** and `code` without dangerouslySetInnerHTML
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
                  <strong key={i} className="font-semibold text-[#1f1a17]">
                    {tok.slice(2, -2)}
                  </strong>
                );
              }
              if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
                return (
                  <code
                    key={i}
                    className="rounded bg-orange-50 px-1 py-0.5 text-[11px] font-mono text-[#1f1a17]"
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
      // Non-fatal UI refresh failure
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
      // Cart edit invalidates any old confirmation ID preview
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

  // Merge active profile allergens with any conversation-added allergens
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
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between border-b border-[#efe5dc] px-4 py-3.5">
        <div>
          <h2 className="font-bold text-sm text-[#1f1a17]">Your Cart</h2>
          <p className="text-[11px] text-[#6b5e54]">
            {cart.restaurant ? cart.restaurant.name : "No restaurant selected"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setMobileCartOpen(false)}
          className="lg:hidden rounded-lg border border-[#efe5dc] px-2.5 py-1 text-xs font-medium text-[#6b5e54] cursor-pointer"
        >
          Close
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {cart.items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#e5d8cc] bg-[#fffaf5] p-5 text-center">
            <p className="text-xs font-semibold text-[#1f1a17]">
              Cart is empty
            </p>
            <p className="mt-1 text-[11px] text-[#6b5e54]">
              Ask Genie to search safe dishes and preview your order.
            </p>
          </div>
        ) : (
          cart.items.map((item) => (
            <div
              key={item.dish_id}
              className="rounded-xl border border-[#efe5dc] bg-[#fffaf5] p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#1f1a17] truncate">
                    {item.name}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize ${
                        item.veg_type === "veg"
                          ? "bg-emerald-100 text-emerald-800"
                          : item.veg_type === "egg"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-red-100 text-red-800"
                      }`}
                    >
                      {item.veg_type}
                    </span>
                    {item.jain_friendly && (
                      <span className="rounded bg-lime-100 px-1.5 py-0.5 text-[10px] font-semibold text-lime-800">
                        Jain
                      </span>
                    )}
                    <span className="rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-medium text-orange-800">
                      Spice {item.spice_level}/5
                    </span>
                  </div>
                </div>
                <p className="text-xs font-bold text-[#1f1a17] shrink-0">
                  ₹{item.line_total}
                </p>
              </div>

              {item.allergens.length > 0 && (
                <p className="mt-1.5 text-[10px] text-[#6b5e54]">
                  Contains: {item.allergens.join(", ")}
                </p>
              )}

              <div className="mt-2.5 flex items-center justify-between">
                <div className="inline-flex items-center rounded-lg border border-[#e5d8cc] bg-white">
                  <button
                    type="button"
                    disabled={cartUpdatingDishId === item.dish_id || busy}
                    onClick={() =>
                      void handleCartItemQuantity(
                        item.dish_id,
                        item.quantity - 1
                      )
                    }
                    className="px-2.5 py-1 text-xs font-bold text-[#1f1a17] hover:bg-orange-50 rounded-l-lg disabled:opacity-50 cursor-pointer"
                  >
                    −
                  </button>
                  <span className="px-2.5 text-xs font-semibold text-[#1f1a17]">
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
                    className="px-2.5 py-1 text-xs font-bold text-[#1f1a17] hover:bg-orange-50 rounded-r-lg disabled:opacity-50 cursor-pointer"
                  >
                    +
                  </button>
                </div>
                <button
                  type="button"
                  disabled={cartUpdatingDishId === item.dish_id || busy}
                  onClick={() => void handleCartItemQuantity(item.dish_id, 0)}
                  className="text-[11px] font-medium text-red-600 hover:underline disabled:opacity-50 cursor-pointer"
                >
                  Remove
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {cart.items.length > 0 && (
        <div className="border-t border-[#efe5dc] bg-white p-4 space-y-2.5">
          <div className="flex justify-between text-xs text-[#6b5e54]">
            <span>ETA (prep + travel)</span>
            <span className="font-medium text-[#1f1a17]">
              {cart.eta_minutes} min
            </span>
          </div>
          <div className="flex justify-between text-sm font-bold text-[#1f1a17]">
            <span>Total</span>
            <span>₹{cart.total}</span>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setMobileCartOpen(false);
              void sendTurn({ message: "preview my cart" });
            }}
            className="w-full rounded-xl bg-[#ea580c] py-2.5 text-xs font-semibold text-white hover:bg-[#c2410c] disabled:opacity-60 transition cursor-pointer"
          >
            Preview & Verify Safety Receipt
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex-1 max-w-6xl w-full mx-auto px-3 sm:px-6 py-4 flex flex-col lg:flex-row gap-4 min-h-0">
      {/* Main Chat Column */}
      <div className="flex-1 flex flex-col rounded-2xl border border-[#efe5dc] bg-white shadow-xs overflow-hidden min-h-[calc(100vh-7rem)] lg:h-[calc(100vh-6rem)]">
        {/* Top Safety Context Strip */}
        <div className="border-b border-[#efe5dc] bg-[#fffaf5] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 px-2.5 py-0.5 font-semibold capitalize">
              {effectiveDiet}
            </span>
            <span className="rounded-full bg-white text-[#1f1a17] border border-[#e5d8cc] px-2.5 py-0.5 font-medium">
              {profile.city}
            </span>
            {activeAllergens.map((a) => (
              <span
                key={a}
                className={`rounded-full px-2.5 py-0.5 font-semibold border ${
                  extraConvAllergens.includes(a)
                    ? "bg-red-600 text-white border-red-600"
                    : "bg-red-50 text-red-700 border-red-200"
                }`}
              >
                No {a.replace("_", " ")}
              </span>
            ))}
            {constraints.maxTotal !== null ? (
              <span className="rounded-full bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-0.5 font-semibold">
                Cap ₹{constraints.maxTotal}
              </span>
            ) : (
              profile.budget !== null && (
                <span className="rounded-full bg-white text-[#6b5e54] border border-[#e5d8cc] px-2.5 py-0.5">
                  Budget ₹{profile.budget}
                </span>
              )
            )}
            {constraints.maxEtaMinutes !== null && (
              <span className="rounded-full bg-sky-50 text-sky-800 border border-sky-200 px-2.5 py-0.5 font-semibold">
                ≤{constraints.maxEtaMinutes} min
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setVoiceReplyEnabled((v) => !v)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                voiceReplyEnabled
                  ? "bg-orange-100 border-[#ea580c] text-[#c2410c]"
                  : "bg-white border-[#e5d8cc] text-[#6b5e54] hover:bg-orange-50"
              }`}
              title="Toggle spoken Genie replies"
            >
              {voiceReplyEnabled ? "Voice On" : "Voice Off"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleNewChat()}
              className="rounded-lg border border-[#e5d8cc] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1f1a17] hover:bg-orange-50 disabled:opacity-50 transition cursor-pointer"
            >
              New Chat
            </button>
            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              className="lg:hidden rounded-lg bg-[#1f1a17] px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
            >
              Cart ({cart.item_count})
            </button>
          </div>
        </div>

        {/* Active Live Order Bar (if user reloads while an order is in progress) */}
        {activeOrder &&
          activeOrder.status !== "DELIVERED" &&
          activeOrder.status !== "CANCELLED" && (
            <div className="border-b border-orange-200 bg-orange-50/60 px-4 py-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#c2410c]">
                  Live Order Tracking
                </span>
                <Link
                  href="/orders"
                  className="text-[11px] font-semibold text-[#ea580c] hover:underline"
                >
                  View all orders →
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
          {/* G2 "Your Usual?" Banner */}
          {usual && messages.length === 0 && (
            <div
              className={`rounded-2xl border p-4 ${
                usual.safety_ok
                  ? "border-violet-200 bg-violet-50/70"
                  : "border-red-200 bg-red-50/70"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span
                    className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                      usual.safety_ok
                        ? "bg-violet-200/80 text-violet-900"
                        : "bg-red-200 text-red-900"
                    }`}
                  >
                    {usual.safety_ok
                      ? "Your Usual · Guard-Verified"
                      : "Your Usual · Blocked by Safety Guard"}
                  </span>
                  <p className="mt-1.5 text-sm font-bold text-[#1f1a17]">
                    {usual.items
                      .map((i) => `${i.quantity}× ${i.name}`)
                      .join(", ")}{" "}
                    from {usual.restaurant.name}
                  </p>
                  <p className="text-xs text-[#6b5e54]">
                    Ordered {usual.order_count}× before · Current total ₹
                    {usual.total}
                  </p>
                  {!usual.safety_ok && (
                    <p className="mt-1.5 text-xs font-medium text-red-700">
                      Blocked reason: {usual.blocked_reasons.join("; ")}
                    </p>
                  )}
                </div>

                {usual.safety_ok && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void sendTurn({ action: "preview_usual" })}
                    className="rounded-xl bg-[#1f1a17] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#3a322d] disabled:opacity-50 transition cursor-pointer shrink-0"
                  >
                    Preview Your Usual →
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Welcome & Contextual Suggestions */}
          {messages.length === 0 && (
            <div className="rounded-2xl border border-[#efe5dc] bg-[#fffaf5] p-5 space-y-4">
              <div>
                <h1 className="text-lg font-extrabold text-[#1f1a17]">
                  Hi! I&rsquo;m Twiggy Genie.
                </h1>
                <p className="mt-1 text-xs sm:text-sm text-[#6b5e54]">
                  Tell me what you&rsquo;re craving in English or Hinglish. I
                  enforce your{" "}
                  <strong className="text-[#1f1a17] capitalize">
                    {profile.diet}
                  </strong>{" "}
                  diet and allergen rules in code, always show a Safety Receipt
                  preview, and wait for your{" "}
                  <strong className="text-[#1f1a17]">&ldquo;yes&rdquo;</strong>.
                </p>
              </div>

              {/* Weather / IST Meal Suggestions */}
              {suggestions && suggestions.chips.length > 0 && (
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#6b5e54]">
                    {suggestions.meal_period}
                    {suggestions.weather.available &&
                    suggestions.weather.temp_c !== null
                      ? ` · ${suggestions.weather.temp_c}°C ${suggestions.weather.label ?? ""}`
                      : ""}{" "}
                    in {suggestions.city} — Safe Picks
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {suggestions.chips.map((chip) => (
                      <button
                        key={chip.prompt}
                        type="button"
                        disabled={busy}
                        onClick={() => void sendTurn({ message: chip.prompt })}
                        className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 transition cursor-pointer"
                      >
                        {chip.label}{" "}
                        <span className="font-normal text-emerald-700">
                          · {chip.eta_minutes}m
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#6b5e54]">
                  Try Asking (English, Hinglish &amp; Traps)
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {starterChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={busy}
                      onClick={() => void sendTurn({ message: chip })}
                      className="rounded-full border border-[#e5d8cc] bg-white px-3 py-1.5 text-xs font-medium text-[#1f1a17] hover:border-[#ea580c] hover:bg-orange-50 disabled:opacity-50 transition cursor-pointer"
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
            const badge = formatModeBadge(msg.mode);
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
                  className={`max-w-[92%] sm:max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    isUser
                      ? "bg-[#ea580c] text-white rounded-br-md"
                      : "bg-[#fffaf5] border border-[#efe5dc] text-[#1f1a17] rounded-bl-md"
                  }`}
                >
                  {!isUser && badge && (
                    <div className="mb-1.5 flex items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      {msg.modelId && (
                        <span className="text-[10px] text-[#6b5e54]">
                          {msg.modelId}
                        </span>
                      )}
                    </div>
                  )}
                  {isUser ? msg.text : renderFormattedText(msg.text)}
                </div>

                {/* Collapsible Tool-Call Trace (G1) */}
                {!isUser && msg.toolCalls.length > 0 && (
                  <details className="max-w-[95%] sm:max-w-[85%] w-full rounded-xl border border-[#efe5dc] bg-white text-xs overflow-hidden">
                    <summary className="cursor-pointer select-none px-3.5 py-2 font-semibold text-[#6b5e54] hover:bg-orange-50/50 flex items-center justify-between">
                      <span>
                        Tool Trace ({msg.toolCalls.length} MCP call
                        {msg.toolCalls.length === 1 ? "" : "s"})
                      </span>
                      <span className="text-[10px] text-[#ea580c]">
                        {msg.toolCalls.some((t) => t.isError)
                          ? "Guard blocked call"
                          : "Inspect JSON"}
                      </span>
                    </summary>
                    <div className="border-t border-[#efe5dc] divide-y divide-[#efe5dc] p-2 space-y-2">
                      {msg.toolCalls.map((tc, idx) => (
                        <div key={`${tc.toolName}-${idx}`} className="pt-2 first:pt-0">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-bold text-[#1f1a17]">
                              {tc.toolName}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {tc.isError && (
                                <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                                  BLOCKED
                                </span>
                              )}
                              <span className="text-[10px] text-[#6b5e54]">
                                {tc.durationMs}ms
                              </span>
                            </div>
                          </div>
                          {tc.blockReason && (
                            <p className="mt-1 rounded bg-red-50 px-2 py-1 text-[11px] text-red-700 border border-red-100">
                              {tc.blockReason}
                            </p>
                          )}
                          <pre className="mt-1 overflow-x-auto rounded-lg bg-[#1f1a17] p-2 text-[10px] text-orange-100 max-h-28">
                            {JSON.stringify(tc.args, null, 2)}
                          </pre>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {/* Order Preview & Safety Receipt Card */}
                {!isUser && preview && (
                  <div className="max-w-[95%] sm:max-w-[85%] w-full rounded-2xl border border-emerald-200 bg-white p-4 shadow-xs space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="inline-block rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-800">
                          Safety Receipt Verified
                        </span>
                        <h3 className="mt-1 font-bold text-sm text-[#1f1a17]">
                          {preview.restaurant.name}
                        </h3>
                        <p className="text-[11px] text-[#6b5e54]">
                          ETA {preview.eta_minutes} min (prep{" "}
                          {preview.prep_minutes}m + travel{" "}
                          {preview.travel_minutes}m, {preview.distance_km} km)
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-lg font-extrabold text-[#1f1a17]">
                          ₹{preview.total}
                        </p>
                        <p className="text-[10px] text-[#6b5e54]">
                          Expires{" "}
                          {new Date(preview.expires_at).toLocaleTimeString(
                            "en-IN",
                            { hour: "2-digit", minute: "2-digit" }
                          )}
                        </p>
                      </div>
                    </div>

                    <ul className="divide-y divide-[#efe5dc] border-y border-[#efe5dc] text-xs">
                      {preview.items.map((item) => {
                        const receiptItem = preview.safety_receipt.items.find(
                          (ri) => ri.dish_id === item.dish_id
                        );
                        return (
                          <li
                            key={item.dish_id}
                            className="py-2 flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-[#1f1a17]">
                                {item.quantity}× {item.name}
                              </p>
                              <p className="text-[10px] text-[#6b5e54] capitalize">
                                {item.veg_type}
                                {item.jain_friendly ? " · Jain" : ""}
                                {item.allergens.length > 0
                                  ? ` · Contains: ${item.allergens.join(", ")}`
                                  : " · No listed allergens"}
                              </p>
                              {receiptItem && (
                                <div className="mt-1 flex flex-wrap gap-1 text-[9px] font-semibold">
                                  <span
                                    className={`rounded px-1.5 py-0.5 ${
                                      receiptItem.diet_check === "passed"
                                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                        : "bg-red-50 text-red-700 border border-red-200"
                                    }`}
                                  >
                                    Diet{" "}
                                    {receiptItem.diet_check === "passed"
                                      ? "✓"
                                      : "✕"}
                                  </span>
                                  <span
                                    className={`rounded px-1.5 py-0.5 ${
                                      receiptItem.allergen_check === "passed"
                                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                        : "bg-red-50 text-red-700 border border-red-200"
                                    }`}
                                  >
                                    Allergens{" "}
                                    {receiptItem.allergen_check === "passed"
                                      ? "✓"
                                      : "✕"}
                                  </span>
                                </div>
                              )}
                            </div>
                            <span className="font-semibold text-[#1f1a17] shrink-0">
                              ₹{item.line_total}
                            </span>
                          </li>
                        );
                      })}
                    </ul>

                    {/* Safety Receipt Badges */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px]">
                      <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-2 py-1.5 text-emerald-900">
                        <p className="font-bold">Diet ✓</p>
                        <p className="capitalize">
                          {preview.safety_receipt.diet.effective_diet}
                        </p>
                      </div>
                      <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-2 py-1.5 text-emerald-900">
                        <p className="font-bold">Allergens ✓</p>
                        <p className="truncate">
                          {preview.safety_receipt.allergens.blocked_allergens
                            .length > 0
                            ? `No ${preview.safety_receipt.allergens.blocked_allergens.join(", ")}`
                            : "None set"}
                        </p>
                      </div>
                      <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-2 py-1.5 text-emerald-900">
                        <p className="font-bold">Open ✓</p>
                        <p>{preview.safety_receipt.restaurant.city}</p>
                      </div>
                      <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-2 py-1.5 text-emerald-900">
                        <p className="font-bold">Total vs Budget</p>
                        <p className="truncate">
                          {preview.safety_receipt.budget.request_max_total !==
                          null
                            ? `₹${preview.total} / ₹${preview.safety_receipt.budget.request_max_total} cap`
                            : preview.safety_receipt.budget.profile_budget !==
                                null
                              ? `₹${preview.total} / ₹${preview.safety_receipt.budget.profile_budget}`
                              : "No cap set"}
                        </p>
                      </div>
                    </div>

                    {/* What SafePlate Filtered Out (Built from guard.ts reasons) */}
                    {preview.safety_receipt.filtered_out && (
                      <details className="rounded-xl border border-[#efe5dc] bg-[#fffaf5] text-[11px] overflow-hidden">
                        <summary className="cursor-pointer select-none px-3 py-2 font-semibold text-[#6b5e54] hover:bg-orange-50 flex items-center justify-between gap-2">
                          <span>
                            What SafePlate Filtered Out (
                            {preview.safety_receipt.filtered_out.blocked_on_menu}
                            /
                            {
                              preview.safety_receipt.filtered_out
                                .restaurant_menu_total
                            }{" "}
                            dishes blocked)
                          </span>
                          <span className="text-[10px] text-emerald-700 shrink-0">
                            Description stripped ✓
                          </span>
                        </summary>
                        <div className="border-t border-[#efe5dc] px-3 py-2 space-y-2 bg-white">
                          <div className="flex flex-wrap gap-1.5 text-[10px]">
                            <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-emerald-800 font-semibold">
                              {preview.safety_receipt.filtered_out.allowed_on_menu}{" "}
                              allowed
                            </span>
                            {Object.entries(
                              preview.safety_receipt.filtered_out.by_code
                            ).map(([code, count]) => (
                              <span
                                key={code}
                                className="rounded bg-red-50 border border-red-200 px-2 py-0.5 text-red-700 font-semibold"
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
                                    className="rounded-lg bg-red-50/60 border border-red-100 px-2.5 py-1.5"
                                  >
                                    <span className="font-semibold text-[#1f1a17]">
                                      {b.name}
                                    </span>{" "}
                                    <span className="text-red-700">
                                      — {b.reasons.join("; ")}
                                    </span>
                                  </li>
                                )
                              )}
                            </ul>
                          ) : (
                            <p className="text-emerald-700">
                              All dishes on this menu passed your current diet
                              and allergen guard.
                            </p>
                          )}
                        </div>
                      </details>
                    )}

                    {(preview.needs_extra_confirmation ||
                      preview.warnings.length > 0) && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-1">
                        {preview.needs_extra_confirmation && (
                          <p className="font-semibold">
                            High-value guard: Order exceeds ₹2,000, so
                            confirmation requires two explicit &ldquo;yes&rdquo;
                            steps.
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
                          className="flex-1 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 transition cursor-pointer"
                        >
                          {constraints.highValuePrompted
                            ? "Confirm High-Value Order (2nd Step)"
                            : `Confirm & Place Order (₹${preview.total})`}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void sendTurn({ action: "cancel_pending" })
                          }
                          className="rounded-xl border border-[#e5d8cc] bg-white px-4 py-2.5 text-xs font-semibold text-[#6b5e54] hover:bg-orange-50 disabled:opacity-60 transition cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <p className="text-[11px] text-[#6b5e54] italic">
                        {pendingConfirmationId
                          ? "Superseded by a newer preview."
                          : "Preview closed — ask Genie to preview again if you'd like to reorder."}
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

          {/* Live Streaming Status */}
          {busy && (
            <div className="flex flex-col items-start gap-2">
              {streamingTools.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {streamingTools.map((t, i) => (
                    <span
                      key={`${t.toolName}-${i}`}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-mono ${
                        t.isError
                          ? "border-red-200 bg-red-50 text-red-700"
                          : "border-orange-200 bg-orange-50 text-orange-800"
                      }`}
                    >
                      {t.toolName} · {t.durationMs}ms
                    </span>
                  ))}
                </div>
              )}

              <div className="max-w-[85%] rounded-2xl rounded-bl-md border border-[#efe5dc] bg-[#fffaf5] px-4 py-3 text-sm text-[#1f1a17]">
                {streamingText ? (
                  renderFormattedText(streamingText)
                ) : (
                  <span className="inline-flex items-center gap-2 text-xs text-[#6b5e54]">
                    <span className="h-2 w-2 rounded-full bg-[#ea580c] animate-pulse" />
                    Genie is checking safe options via MCP...
                  </span>
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
              {error}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Multi-turn Quick Follow-up Chips */}
        {pendingConfirmationId && !busy && (
          <div className="border-t border-[#efe5dc] bg-[#fffaf5] px-4 py-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#6b5e54] mr-1">
              Edit:
            </span>
            {followUpChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => void sendTurn({ message: chip })}
                className="rounded-full border border-[#e5d8cc] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1f1a17] hover:border-[#ea580c] hover:bg-orange-50 cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="border-t border-[#efe5dc] bg-white p-3 flex items-center gap-2"
        >
          {speechSupported && (
            <button
              type="button"
              onClick={handleVoiceToggle}
              disabled={busy}
              title="Voice input (en-IN)"
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-xs font-bold transition cursor-pointer ${
                listening
                  ? "border-red-500 bg-red-50 text-red-700 animate-pulse"
                  : "border-[#e5d8cc] bg-[#fffaf5] text-[#1f1a17] hover:bg-orange-50"
              }`}
            >
              {listening ? "Stop" : "Mic"}
            </button>
          )}
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              pendingConfirmationId
                ? 'Reply "yes" to confirm, or ask to edit (e.g. "make it two")...'
                : 'Ask Genie (e.g. "spicy veg under ₹300 in 30 min")...'
            }
            disabled={busy}
            className="flex-1 rounded-xl border border-[#e5d8cc] bg-[#fffaf5] px-3.5 py-2.5 text-sm text-[#1f1a17] focus:outline-none focus:ring-2 focus:ring-[#ea580c] disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            className="h-10 rounded-xl bg-[#ea580c] px-4 text-sm font-semibold text-white hover:bg-[#c2410c] disabled:opacity-50 transition cursor-pointer shrink-0"
          >
            Send
          </button>
        </form>
      </div>

      {/* Desktop Cart Sidebar */}
      <aside className="hidden lg:flex w-80 shrink-0 flex-col rounded-2xl border border-[#efe5dc] bg-white shadow-xs overflow-hidden h-[calc(100vh-6rem)]">
        {cartSidebarContent}
      </aside>

      {/* Mobile Cart Drawer */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-30 lg:hidden flex justify-end bg-black/40">
          <div className="w-80 max-w-[90vw] h-full bg-white shadow-xl flex flex-col">
            {cartSidebarContent}
          </div>
        </div>
      )}
    </div>
  );
}
