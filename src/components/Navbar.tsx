"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";

interface NavbarProps {
  userEmail?: string | null;
  diet?: string | null;
  city?: string | null;
}

export function Navbar({ userEmail, diet, city }: NavbarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <header className="border-b border-[#efe5dc] bg-white/95 backdrop-blur sticky top-0 z-10">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#ea580c] text-white font-bold text-lg shadow-xs">
            T
          </span>
          <div>
            <p className="font-bold text-base leading-none tracking-tight text-[#1f1a17]">
              Twiggy Genie
            </p>
            <p className="text-xs text-[#6b5e54] mt-0.5">
              SafePlate MCP Commerce
            </p>
          </div>
        </Link>

        <nav className="flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-medium">
          <Link
            href="/arena"
            className={`rounded-lg border px-2 sm:px-2.5 py-1.5 transition ${
              pathname === "/arena"
                ? "border-[#ea580c] bg-orange-50 text-[#c2410c] font-semibold"
                : "border-[#efe5dc] bg-white text-[#1f1a17] hover:bg-orange-50"
            }`}
          >
            Arena
          </Link>
          {userEmail !== undefined ? (
            <>
              {diet && city && (
                <span className="hidden lg:inline-flex items-center gap-1.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-1 text-xs capitalize">
                  {diet} · {city}
                </span>
              )}
              <Link
                href="/chat"
                className={`rounded-lg border px-2 sm:px-2.5 py-1.5 transition ${
                  pathname === "/chat"
                    ? "border-[#ea580c] bg-orange-50 text-[#c2410c] font-semibold"
                    : "border-[#efe5dc] bg-white text-[#1f1a17] hover:bg-orange-50"
                }`}
              >
                Chat
              </Link>
              <Link
                href="/table"
                className={`rounded-lg border px-2 sm:px-2.5 py-1.5 transition ${
                  pathname.startsWith("/table")
                    ? "border-[#ea580c] bg-orange-50 text-[#c2410c] font-semibold"
                    : "border-[#efe5dc] bg-white text-[#1f1a17] hover:bg-orange-50"
                }`}
              >
                Table
              </Link>
              <Link
                href="/orders"
                className={`rounded-lg border px-2 sm:px-2.5 py-1.5 transition ${
                  pathname === "/orders"
                    ? "border-[#ea580c] bg-orange-50 text-[#c2410c] font-semibold"
                    : "border-[#efe5dc] bg-white text-[#1f1a17] hover:bg-orange-50"
                }`}
              >
                Orders
              </Link>
              <Link
                href="/profile"
                className={`rounded-lg border px-2 sm:px-2.5 py-1.5 transition ${
                  pathname === "/profile"
                    ? "border-[#ea580c] bg-orange-50 text-[#c2410c] font-semibold"
                    : "border-[#efe5dc] bg-white text-[#1f1a17] hover:bg-orange-50"
                }`}
              >
                <span className="hidden md:inline">Profile &amp; MCP</span>
                <span className="md:hidden">Profile</span>
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className="rounded-lg bg-[#1f1a17] px-2.5 sm:px-3 py-1.5 text-white hover:bg-[#3a322d] disabled:opacity-60 transition cursor-pointer"
              >
                {loggingOut ? "..." : "Sign out"}
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-lg border border-[#efe5dc] bg-white px-3 py-1.5 text-[#1f1a17] hover:bg-orange-50 transition"
              >
                Log in
              </Link>
              <Link
                href="/signup"
                className="rounded-lg bg-[#ea580c] px-3.5 py-1.5 text-white hover:bg-[#c2410c] transition"
              >
                Sign up
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
