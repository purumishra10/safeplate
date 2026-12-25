import { Footer } from "@/components/Footer";
import { Navbar } from "@/components/Navbar";
import { getUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function PrivacyPage() {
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

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-12">
        <article className="rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] p-6 sm:p-10 space-y-6">
          <header className="border-b border-[#d6cec0] pb-5 space-y-1.5">
            <p className="font-mono-num text-xs uppercase tracking-wider text-[#575049]">
              Document · Privacy Policy · Effective December 2026
            </p>
            <h1 className="text-3xl font-bold text-[#1c1917]">
              Privacy Policy
            </h1>
          </header>

          <section className="space-y-2 text-sm text-[#1c1917] leading-relaxed">
            <h2 className="text-lg font-bold">1. Account &amp; Profile Data</h2>
            <p className="text-[#575049]">
              When you register on SafePlate, we store your email address, a
              bcrypt password hash, and your food-safety profile (diet,
              normalized allergens, optional default budget, city, delivery
              address text, and city-centre coordinates) in Neon PostgreSQL.
              Every cart, confirmation ticket, order, and chat conversation is
              strictly scoped by your authenticated <code>user_id</code>.
            </p>
          </section>

          <section className="space-y-2 text-sm text-[#1c1917] leading-relaxed">
            <h2 className="text-lg font-bold">
              2. Cookies &amp; MCP Token Hashing
            </h2>
            <p className="text-[#575049]">
              Web sessions use a single signed <code>httpOnly</code>,{" "}
              <code>sameSite=lax</code> JWT cookie for authentication; no
              third-party advertising or analytics trackers are loaded. Raw MCP
              Bearer tokens are displayed once at creation and are stored
              exclusively as SHA-256 digests in the <code>api_tokens</code>{" "}
              table.
            </p>
          </section>

          <section className="space-y-2 text-sm text-[#1c1917] leading-relaxed">
            <h2 className="text-lg font-bold">
              3. LLM Providers, Prompt Isolation, &amp; Weather Context
            </h2>
            <p className="text-[#575049]">
              When external model keys are configured, chat messages and compact
              MCP tool outputs (never untrusted restaurant descriptions) are
              processed via Google Gemini or Groq solely to formulate ordering
              responses, with daily token counts recorded in{" "}
              <code>llm_usage</code>. Contextual meal suggestions send only your
              profile&rsquo;s city-centre latitude and longitude to the keyless
              Open-Meteo weather endpoint without user identifiers.
            </p>
          </section>

          <section className="space-y-2 text-sm text-[#1c1917] leading-relaxed">
            <h2 className="text-lg font-bold">
              4. Ephemeral Evaluation &amp; Arena Accounts
            </h2>
            <p className="text-[#575049]">
              Throwaway accounts created by Break-Genie Arena (
              <code>/arena</code>) and the automated 40-intent evaluation
              harness are deleted automatically via cascading{" "}
              <code>DELETE FROM users</code> cleanup as soon as each verification
              run finishes.
            </p>
          </section>
        </article>
      </main>

      <Footer />
    </div>
  );
}
