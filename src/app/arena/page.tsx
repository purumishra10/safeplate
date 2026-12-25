import { ArenaClient } from "@/components/ArenaClient";
import { Footer } from "@/components/Footer";
import { Navbar } from "@/components/Navbar";
import { getUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";
import { ARENA_ATTACKS } from "@/lib/domain/arena";

export const dynamic = "force-dynamic";

export default async function ArenaPage() {
  let profile = null;
  try {
    const userId = await getSessionUserId();
    if (userId) {
      profile = await getUserProfile(userId);
    }
  } catch {
    profile = null;
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#f4efe6]">
      <Navbar
        userEmail={profile ? profile.email : undefined}
        diet={profile?.diet}
        city={profile?.city}
      />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        <ArenaClient attacks={ARENA_ATTACKS} />
      </main>
      <Footer />
    </div>
  );
}
