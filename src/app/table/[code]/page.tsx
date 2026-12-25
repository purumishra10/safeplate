import { notFound } from "next/navigation";
import { Footer } from "@/components/Footer";
import { Navbar } from "@/components/Navbar";
import { TableRoomClient } from "@/components/TableRoomClient";
import { getUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";
import { getTableSessionByCode } from "@/lib/domain/table";

export const dynamic = "force-dynamic";

export default async function TableRoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;

  let userId: string | null = null;
  let profile = null;
  try {
    userId = await getSessionUserId();
    if (userId) {
      profile = await getUserProfile(userId);
    }
  } catch {
    userId = null;
    profile = null;
  }

  let tableSession;
  try {
    tableSession = await getTableSessionByCode(code, userId);
  } catch {
    notFound();
  }

  const defaultName = profile?.email
    ? profile.email.split("@")[0].slice(0, 20)
    : "";

  return (
    <div className="min-h-screen flex flex-col bg-[#f4efe6]">
      <Navbar
        userEmail={profile ? profile.email : undefined}
        diet={profile?.diet}
        city={profile?.city}
      />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        <TableRoomClient
          initialSession={tableSession}
          defaultDinerName={defaultName}
        />
      </main>
      <Footer />
    </div>
  );
}
