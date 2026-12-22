"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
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
      router.push("/profile");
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
      router.push("/profile");
      router.refresh();
    } catch {
      setError("Network error while signing into demo account.");
    } finally {
      setDemoLoading(null);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1 max-w-xl w-full mx-auto px-4 py-10 space-y-6">
        <div className="rounded-2xl border border-[#efe5dc] bg-white p-6 sm:p-8 shadow-xs">
          <h1 className="text-2xl font-bold text-[#1f1a17]">
            Log in to Twiggy Genie
          </h1>
          <p className="mt-1 text-sm text-[#6b5e54]">
            Sign in with your account or jump straight in with a demo profile.
          </p>

          {error && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label className="block text-sm font-medium text-[#1f1a17]">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#ea580c]"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1f1a17]">
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#ea580c]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#ea580c] py-3 text-sm font-semibold text-white hover:bg-[#c2410c] disabled:opacity-60 transition cursor-pointer"
            >
              {loading ? "Signing in..." : "Log in"}
            </button>
          </form>

          <p className="mt-5 text-center text-sm text-[#6b5e54]">
            New to Twiggy Genie?{" "}
            <Link
              href="/signup"
              className="font-semibold text-[#ea580c] hover:underline"
            >
              Create an account
            </Link>
          </p>
        </div>

        <section className="rounded-2xl border border-[#efe5dc] bg-white p-6 shadow-xs">
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#6b5e54]">
            One-Click Demo Personas
          </h2>
          <div className="mt-3 grid grid-cols-1 gap-2.5">
            {DEMO_ACCOUNTS.map((demo) => (
              <button
                key={demo.key}
                type="button"
                disabled={demoLoading !== null}
                onClick={() => handleDemoLogin(demo.key)}
                className="flex items-center justify-between rounded-xl border border-[#efe5dc] bg-[#fffaf5] px-4 py-3 text-left hover:border-[#ea580c] hover:bg-orange-50 transition cursor-pointer disabled:opacity-60"
              >
                <div>
                  <p className="font-semibold text-sm text-[#1f1a17]">
                    {demo.label}
                  </p>
                  <p className="text-xs text-[#6b5e54]">{demo.subtitle}</p>
                </div>
                <span className="text-xs font-semibold text-[#ea580c]">
                  {demoLoading === demo.key ? "Signing in..." : "Use demo →"}
                </span>
              </button>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
