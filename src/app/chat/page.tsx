import { redirect } from "next/navigation";
import { ChatClient } from "@/components/ChatClient";
import { Navbar } from "@/components/Navbar";
import { getConversationStateForUser } from "@/lib/agent/genie";
import { getUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";
import { getCart } from "@/lib/domain/cart";
import { listOrdersForUser } from "@/lib/domain/orders";
import { getUsualOrderForUser } from "@/lib/domain/usual";

export const dynamic = "force-dynamic";

export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ usual?: string }>;
}) {
  const userId = await getSessionUserId();
  if (!userId) {
    redirect("/login");
  }

  const profile = await getUserProfile(userId);
  if (!profile) {
    redirect("/login");
  }

  const resolvedSearchParams = await searchParams;
  const [convState, cart, orders, usual] = await Promise.all([
    getConversationStateForUser(userId),
    getCart(userId),
    listOrdersForUser(userId),
    getUsualOrderForUser(userId),
  ]);

  const activeOrder =
    orders.find(
      (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
    ) ?? null;

  return (
    <div className="min-h-screen flex flex-col bg-[#f4efe6]">
      <Navbar
        userEmail={profile.email}
        diet={profile.diet}
        city={profile.city}
      />
      <ChatClient
        profile={profile}
        initialConversationId={convState.conversation?.id ?? null}
        initialConstraints={
          convState.conversation?.constraints ?? {
            allergens: profile.allergens,
            diet: profile.diet,
            maxTotal: null,
            maxEtaMinutes: null,
            minSpice: null,
            maxSpice: null,
            quantity: null,
          }
        }
        initialPendingConfirmationId={
          convState.conversation?.pending_confirmation_id ?? null
        }
        initialMessages={convState.messages}
        initialCart={cart}
        initialActiveOrder={activeOrder}
        initialUsual={usual}
        autoTriggerUsual={resolvedSearchParams.usual === "1"}
      />
    </div>
  );
}
