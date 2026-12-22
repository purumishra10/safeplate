import { redirect } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { ProfileClient } from "@/components/ProfileClient";
import { getUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const userId = await getSessionUserId();
  if (!userId) {
    redirect("/login");
  }

  const profile = await getUserProfile(userId);
  if (!profile) {
    redirect("/login");
  }

  const appUrl = process.env.APP_URL || "http://localhost:3000";

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar
        userEmail={profile.email}
        diet={profile.diet}
        city={profile.city}
      />
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8">
        <ProfileClient initialProfile={profile} appUrl={appUrl} />
      </main>
    </div>
  );
}
