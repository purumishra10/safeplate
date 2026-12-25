"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { DietMark, SafePlateMark } from "./BrandMarks";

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

  function navItemClass(active: boolean): string {
    return `rounded-[3px] border px-2.5 sm:px-3 py-1.5 text-xs font-semibold tracking-tight transition-colors ${
      active
        ? "border-[#1c1917] bg-[#1c1917] text-[#faf7f2]"
        : "border-[#d6cec0] bg-[#faf7f2] text-[#1c1917] hover:border-[#aca18f] hover:bg-[#eae3d5]"
    }`;
  }

  return (
    <header className="border-b border-[#d6cec0] bg-[#faf7f2] sticky top-0 z-20">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-2.5">
          <SafePlateMark className="h-8 w-8 shrink-0" />
          <div>
            <p className="font-display font-bold text-lg leading-none text-[#1c1917]">
              Twiggy Genie
            </p>
            <p className="font-mono-num text-[10px] uppercase tracking-wider text-[#575049] mt-0.5">
              SafePlate · MCP Commerce
            </p>
          </div>
        </Link>

        <nav className="flex items-center gap-1.5 sm:gap-2">
          <Link href="/arena" className={navItemClass(pathname === "/arena")}>
            Arena
          </Link>
          {userEmail !== undefined ? (
            <>
              {diet && city && (
                <span className="hidden lg:inline-flex items-center gap-1.5 rounded-[3px] border border-[#b7cebd] bg-[#e4ede6] px-2.5 py-1 text-[11px] font-semibold text-[#1e5631] capitalize">
                  <DietMark
                    vegType={diet}
                    jainFriendly={diet === "jain"}
                  />
                  <span>
                    {diet} · {city}
                  </span>
                </span>
              )}
              <Link href="/chat" className={navItemClass(pathname === "/chat")}>
                Chat
              </Link>
              <Link
                href="/table"
                className={navItemClass(pathname.startsWith("/table"))}
              >
                Table
              </Link>
              <Link
                href="/orders"
                className={navItemClass(pathname === "/orders")}
              >
                Orders
              </Link>
              <Link
                href="/profile"
                className={navItemClass(pathname === "/profile")}
              >
                <span className="hidden md:inline">Profile &amp; MCP</span>
                <span className="md:hidden">Profile</span>
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className="rounded-[3px] border border-[#1c1917] bg-[#eae3d5] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-[#1c1917] hover:bg-[#d6cec0] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {loggingOut ? "Wait" : "Sign out"}
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className={navItemClass(pathname === "/login")}
              >
                Log in
              </Link>
              <Link
                href="/signup"
                className="rounded-[3px] border border-[#962d0d] bg-[#b83a14] px-3 py-1.5 text-xs font-semibold text-[#faf7f2] hover:bg-[#962d0d] transition-colors"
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
