import { redirect } from "next/navigation";
import { Footer } from "@/components/Footer";
import { Navbar } from "@/components/Navbar";
import { OrdersClient } from "@/components/OrdersClient";
import { getUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";
import { listOrdersForUser } from "@/lib/domain/orders";
import { getUsualOrderForUser } from "@/lib/domain/usual";

export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  const userId = await getSessionUserId();
  if (!userId) {
    redirect("/login");
  }

  const profile = await getUserProfile(userId);
  if (!profile) {
    redirect("/login");
  }

  const [orders, usual] = await Promise.all([
    listOrdersForUser(userId),
    getUsualOrderForUser(userId),
  ]);

  return (
    <div className="min-h-screen flex flex-col bg-[#f4efe6]">
      <Navbar
        userEmail={profile.email}
        diet={profile.diet}
        city={profile.city}
      />
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8">
        <OrdersClient initialOrders={orders} initialUsual={usual} />
      </main>
      <Footer />
    </div>
  );
}
