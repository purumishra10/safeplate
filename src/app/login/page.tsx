"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { DietMark } from "@/components/BrandMarks";
import { Footer } from "@/components/Footer";
import { Navbar } from "@/components/Navbar";
import { DEMO_ACCOUNTS } from "@/lib/domain/constants";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState<string | null>(null);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Invalid email or password.");
        return;
      }
      router.push("/chat");
      router.refresh();
    } catch {
      setError("Network error while logging in.");
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoLogin(
    accountKey: "veg-bengaluru" | "jain-mumbai" | "nonveg-chennai"
  ) {
    setError(null);
    setDemoLoading(accountKey);
    try {
      const res = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account: accountKey }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Demo login failed.");
        return;
      }
      router.push("/chat");
      router.refresh();
    } catch {
      setError("Network error while signing into demo account.");
    } finally {
      setDemoLoading(null);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#f4efe6]">
      <Navbar />
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Credentials Column */}
          <section className="lg:col-span-6 rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] p-6 sm:p-8">
            <p className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#575049]">
              Account Access
            </p>
            <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold text-[#1c1917]">
              Sign in to Twiggy Genie
            </h1>
            <p className="mt-1 text-sm text-[#575049]">
              Use your registered credentials or pick one of the pre-configured
              safety personas.
            </p>

            {error && (
              <div className="mt-4 rounded-[3px] border border-[#d9b2b2] bg-[#f2e2e2] px-3.5 py-2.5 text-xs font-medium text-[#9e2a2b]">
                {error}
              </div>
            )}

            <form onSubmit={handleLogin} className="mt-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm text-[#1c1917] focus:outline-none focus:border-[#b83a14] focus:bg-[#faf7f2]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm text-[#1c1917] focus:outline-none focus:border-[#b83a14] focus:bg-[#faf7f2]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-[3px] border border-[#962d0d] bg-[#b83a14] py-2.5 text-sm font-semibold text-[#faf7f2] hover:bg-[#962d0d] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {loading ? "Signing in..." : "Sign in"}
              </button>
            </form>

            <p className="mt-5 pt-4 border-t border-[#d6cec0] text-xs text-[#575049]">
              Need a custom dietary profile?{" "}
              <Link
                href="/signup"
                className="font-semibold text-[#b83a14] hover:underline"
              >
                Create an account
              </Link>
            </p>
          </section>

          {/* Demo Personas Ledger */}
          <section className="lg:col-span-6 rounded-[3px] border border-[#aca18f] bg-[#faf7f2]">
            <div className="border-b border-[#d6cec0] bg-[#eae3d5] px-5 py-3.5">
              <p className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#575049]">
                Instant Evaluation Accounts
              </p>
              <h2 className="mt-0.5 text-lg font-bold text-[#1c1917]">
                One-Click Demo Personas
              </h2>
            </div>

            <div className="divide-y divide-[#d6cec0]">
              {DEMO_ACCOUNTS.map((demo) => (
                <button
                  key={demo.key}
                  type="button"
                  disabled={demoLoading !== null}
                  onClick={() => handleDemoLogin(demo.key)}
                  className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left hover:bg-[#eae3d5]/60 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <DietMark
                        vegType={demo.diet}
                        jainFriendly={demo.diet === "jain"}
                      />
                      <span className="font-semibold text-sm text-[#1c1917]">
                        {demo.label}
                      </span>
                    </div>
                    <p className="font-mono-num text-xs text-[#575049]">
                      {demo.subtitle} · {demo.email}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-[2px] border border-[#1c1917] bg-[#1c1917] px-3 py-1.5 font-mono-num text-[11px] font-semibold text-[#faf7f2]">
                    {demoLoading === demo.key ? "Opening..." : "Enter"}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
