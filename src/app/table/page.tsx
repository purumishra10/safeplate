import { redirect } from "next/navigation";
import { Footer } from "@/components/Footer";
import { Navbar } from "@/components/Navbar";
import { TableLobbyClient } from "@/components/TableLobbyClient";
import { getUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";
import { searchRestaurantsForUser } from "@/lib/domain/search";
import { listHostTableSessions } from "@/lib/domain/table";

export const dynamic = "force-dynamic";

export default async function TableLobbyPage() {
  const userId = await getSessionUserId();
  if (!userId) {
    redirect("/login");
  }

  const profile = await getUserProfile(userId);
  if (!profile) {
    redirect("/login");
  }

  const [tables, searchRes] = await Promise.all([
    listHostTableSessions(userId),
    searchRestaurantsForUser(userId, {}),
  ]);

  return (
    <div className="min-h-screen flex flex-col bg-[#f4efe6]">
      <Navbar
        userEmail={profile.email}
        diet={profile.diet}
        city={profile.city}
      />
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8">
        <TableLobbyClient
          city={profile.city}
          restaurants={searchRes.restaurants}
          initialTables={tables}
        />
      </main>
      <Footer />
    </div>
  );
}
