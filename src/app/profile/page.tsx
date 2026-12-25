import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Footer } from "@/components/Footer";
import { Navbar } from "@/components/Navbar";
import { ProfileClient } from "@/components/ProfileClient";
import { getUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

function resolveOrigin(
  envAppUrl: string | undefined,
  reqHeaders: Headers
): string {
  const configured = envAppUrl?.trim();
  if (
    configured &&
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(configured)
  ) {
    return configured.replace(/\/$/, "");
  }

  const forwardedHost = reqHeaders
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const host = forwardedHost || reqHeaders.get("host")?.trim();
  if (host) {
    const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
    const forwardedProto = reqHeaders
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim();
    const proto = forwardedProto || (isLocal ? "http" : "https");
    return `${proto}://${host}`;
  }

  return (configured || "http://localhost:3000").replace(/\/$/, "");
}

export default async function ProfilePage() {
  const userId = await getSessionUserId();
  if (!userId) {
    redirect("/login");
  }

  const profile = await getUserProfile(userId);
  if (!profile) {
    redirect("/login");
  }

  const reqHeaders = await headers();
  const appUrl = resolveOrigin(process.env.APP_URL, reqHeaders);

  return (
    <div className="min-h-screen flex flex-col bg-[#f4efe6]">
      <Navbar
        userEmail={profile.email}
        diet={profile.diet}
        city={profile.city}
      />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        <ProfileClient initialProfile={profile} appUrl={appUrl} />
      </main>
      <Footer />
    </div>
  );
}
