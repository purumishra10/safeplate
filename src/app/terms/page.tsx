import { Footer } from "@/components/Footer";
import { Navbar } from "@/components/Navbar";
import { getUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function TermsPage() {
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
              Document · Terms of Service · Effective December 2026
            </p>
            <h1 className="text-3xl font-bold text-[#1c1917]">
              Terms of Service
            </h1>
          </header>

          <section className="space-y-2 text-sm text-[#1c1917] leading-relaxed">
            <h2 className="text-lg font-bold">1. Service Scope &amp; Simulation</h2>
            <p className="text-[#575049]">
              SafePlate (Twiggy Genie) is a reference food-commerce backend,
              Streamable HTTP Model Context Protocol server, and web ordering
              agent operating against the seeded Twiggy Genie v1 dataset (120
              restaurants and 3,000 dishes across 6 Indian cities). Orders
              placed on this deployment run through a deterministic lifecycle
              simulator and do not dispatch physical couriers or charge real
              payment instruments.
            </p>
          </section>

          <section className="space-y-2 text-sm text-[#1c1917] leading-relaxed">
            <h2 className="text-lg font-bold">
              2. Allergen &amp; Dietary Verification Scope
            </h2>
            <p className="text-[#575049]">
              Every search, menu lookup, cart mutation, order preview, and
              checkout passes through deterministic code checks in{" "}
              <code>src/lib/domain/guard.ts</code> against structured dataset
              tags (<code>dairy</code>, <code>gluten</code>, <code>soy</code>,{" "}
              <code>peanut</code>, <code>tree_nut</code>, <code>egg</code>,{" "}
              <code>shellfish</code>) and dietary flags (<code>veg</code>,{" "}
              <code>jain</code>, <code>eggetarian</code>, <code>nonveg</code>).
              Where an ingredient has no structured tag in the underlying
              catalog (such as fish), SafePlate blocks matching dish names and
              emits an explicit unverified-tag warning on the Safety Receipt.
            </p>
          </section>

          <section className="space-y-2 text-sm text-[#1c1917] leading-relaxed">
            <h2 className="text-lg font-bold">
              3. Two-Phase Confirmation &amp; High-Value Orders
            </h2>
            <p className="text-[#575049]">
              No order can be placed without a valid, unexpired, single-use{" "}
              <code>confirmation_id</code> issued by <code>preview_order</code>{" "}
              and bound to the current cart version and SHA-256 item hash.
              Orders strictly exceeding ₹2,000 require a second explicit
              confirmation step. Cancellation is permitted only while an order
              remains in <code>PLACED</code> or <code>ACCEPTED</code> status.
            </p>
          </section>

          <section className="space-y-2 text-sm text-[#1c1917] leading-relaxed">
            <h2 className="text-lg font-bold">
              4. API Tokens, MCP Clients, &amp; Group Table Mode
            </h2>
            <p className="text-[#575049]">
              Bearer tokens generated on <code>/profile</code> or{" "}
              <code>POST /api/eval/token</code> grant scoped access to your own
              account over <code>/mcp</code>. Keep issued tokens confidential.
              In Group Table Mode (<code>/table/[code]</code>), anyone holding
              the 8-character table link may submit diner items checked against
              their declared dietary profile while the table is open, whereas
              only the authenticated host account can confirm and place the
              group order.
            </p>
          </section>
        </article>
      </main>

      <Footer />
    </div>
  );
}
