"use client";

import { useState, type FormEvent } from "react";
import type { UserProfileView } from "@/lib/auth/service";
import {
  CITIES,
  CITY_CENTERS,
  DIETS,
  KNOWN_ALLERGENS,
  type City,
  type Diet,
} from "@/lib/domain/constants";
import { DietMark } from "./BrandMarks";

interface ProfileClientProps {
  initialProfile: UserProfileView;
  appUrl: string;
}

export function ProfileClient({ initialProfile, appUrl }: ProfileClientProps) {
  const [profile, setProfile] = useState<UserProfileView>(initialProfile);
  const [diet, setDiet] = useState<Diet>(initialProfile.diet);
  const [city, setCity] = useState<City>(initialProfile.city);
  const [allergens, setAllergens] = useState<string[]>(initialProfile.allergens);
  const [customAllergens, setCustomAllergens] = useState(
    initialProfile.allergens
      .filter((a) => !(KNOWN_ALLERGENS as readonly string[]).includes(a))
      .join(", ")
  );
  const [budget, setBudget] = useState(
    initialProfile.budget !== null ? String(initialProfile.budget) : ""
  );
  const [addressText, setAddressText] = useState(initialProfile.addressText);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [mcpToken, setMcpToken] = useState<string | null>(null);
  const [mcpExpiresAt, setMcpExpiresAt] = useState<string | null>(null);
  const [issuingToken, setIssuingToken] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [clientTab, setClientTab] = useState<"http" | "claude" | "inspector">(
    "http"
  );

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  function handleCityChange(nextCity: City) {
    const prevCenter = CITY_CENTERS[city].addressText;
    setCity(nextCity);
    if (!addressText.trim() || addressText.trim() === prevCenter) {
      setAddressText(CITY_CENTERS[nextCity].addressText);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);

    const knownSelected = allergens.filter((a) =>
      (KNOWN_ALLERGENS as readonly string[]).includes(a)
    );
    const extra = customAllergens
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedBudget = budget.trim() ? Number(budget.trim()) : null;

    try {
      const res = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diet,
          city,
          allergens: [...knownSelected, ...extra],
          budget: Number.isFinite(parsedBudget) ? parsedBudget : null,
          addressText,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveError(data?.error?.message || "Failed to update profile.");
        return;
      }
      setProfile(data.profile);
      setAllergens(data.profile.allergens);
      setSaveMessage("Safety profile updated.");
    } catch {
      setSaveError("Network error while saving profile.");
    } finally {
      setSaving(false);
    }
  }

  async function handleGenerateToken() {
    setIssuingToken(true);
    setSaveError(null);
    try {
      const res = await fetch("/api/profile/token", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setSaveError(data?.error?.message || "Could not generate MCP token.");
        return;
      }
      setMcpToken(data.token);
      setMcpExpiresAt(data.expiresAt);
    } catch {
      setSaveError("Network error while generating MCP token.");
    } finally {
      setIssuingToken(false);
    }
  }

  async function copyText(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  }

  const normalizedOrigin = appUrl.replace(/\/$/, "");
  const displayToken = mcpToken ?? "<YOUR_MCP_TOKEN>";
  const mcpUrl = `${normalizedOrigin}/mcp`;

  const cursorConfigJson = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${displayToken}`,
          },
        },
      },
    },
    null,
    2
  );

  const claudeConfigJson = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          command: "npx",
          args: [
            "-y",
            "mcp-remote",
            mcpUrl,
            "--header",
            `Authorization: Bearer ${displayToken}`,
          ],
        },
      },
    },
    null,
    2
  );

  const inspectorSnippet = [
    "npx -y @modelcontextprotocol/inspector",
    "",
    `Transport : Streamable HTTP`,
    `URL       : ${mcpUrl}`,
    `Header    : Authorization: Bearer ${displayToken}`,
  ].join("\n");

  const activeSnippet =
    clientTab === "http"
      ? cursorConfigJson
      : clientTab === "claude"
        ? claudeConfigJson
        : inspectorSnippet;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <section className="lg:col-span-7 rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] p-6 sm:p-7">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#d6cec0]">
          <div>
            <p className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#575049]">
              Account Rules
            </p>
            <h1 className="text-2xl font-bold text-[#1c1917] mt-0.5">
              Safety &amp; Delivery Profile
            </h1>
            <p className="font-mono-num text-xs text-[#575049] mt-0.5">
              {profile.email ?? "Anonymous Eval Account"}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#b7cebd] bg-[#e4ede6] px-2.5 py-1 text-xs font-semibold text-[#1e5631] capitalize">
            <DietMark
              vegType={profile.diet}
              jainFriendly={profile.diet === "jain"}
            />
            {profile.diet}
          </span>
        </div>

        {saveMessage && (
          <div className="mt-4 rounded-[3px] border border-[#b7cebd] bg-[#e4ede6] px-3.5 py-2.5 text-xs font-semibold text-[#1e5631]">
            {saveMessage}
          </div>
        )}
        {saveError && (
          <div className="mt-4 rounded-[3px] border border-[#d9b2b2] bg-[#f2e2e2] px-3.5 py-2.5 text-xs font-semibold text-[#9e2a2b]">
            {saveError}
          </div>
        )}

        <form onSubmit={handleSave} className="mt-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                Diet Rule
              </label>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as Diet)}
                className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm text-[#1c1917]"
              >
                {DIETS.map((d) => (
                  <option key={d} value={d}>
                    {d === "nonveg"
                      ? "Non-Veg"
                      : d.charAt(0).toUpperCase() + d.slice(1)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                City
              </label>
              <select
                value={city}
                onChange={(e) => handleCityChange(e.target.value as City)}
                className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm text-[#1c1917]"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <span className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
              Blocked Allergens
            </span>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {KNOWN_ALLERGENS.map((item) => {
                const selected = allergens.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => toggleAllergen(item)}
                    className={`rounded-[2px] border px-3 py-1.5 font-mono-num text-xs font-semibold uppercase transition-colors cursor-pointer ${
                      selected
                        ? "bg-[#9e2a2b] text-[#faf7f2] border-[#9e2a2b]"
                        : "bg-[#f4efe6] text-[#1c1917] border-[#d6cec0] hover:bg-[#eae3d5]"
                    }`}
                  >
                    {item.replace("_", " ")}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={customAllergens}
              onChange={(e) => setCustomAllergens(e.target.value)}
              placeholder="Extra allergens (comma-separated, e.g. fish, nuts)"
              className="mt-2.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2 text-xs text-[#1c1917]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                Default Budget (₹)
              </label>
              <input
                type="number"
                min={50}
                max={50000}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                placeholder="No default cap"
                className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm font-mono-num text-[#1c1917]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                Delivery Address
              </label>
              <input
                type="text"
                required
                value={addressText}
                onChange={(e) => setAddressText(e.target.value)}
                className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm text-[#1c1917]"
              />
            </div>
          </div>

          <p className="text-xs text-[#575049]">
            ETA haversine anchor:{" "}
            <code className="rounded-[2px] border border-[#d6cec0] bg-[#eae3d5] px-1.5 py-0.5 text-[#1c1917]">
              {profile.lat.toFixed(3)}, {profile.lng.toFixed(3)}
            </code>
          </p>

          <button
            type="submit"
            disabled={saving}
            className="rounded-[3px] border border-[#962d0d] bg-[#b83a14] px-5 py-2.5 text-sm font-semibold text-[#faf7f2] hover:bg-[#962d0d] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {saving ? "Saving..." : "Save Safety Profile"}
          </button>
        </form>
      </section>

      {/* Remote MCP Configuration Sheet (Light architectural ledger, no dark terminal) */}
      <section className="lg:col-span-5 rounded-[3px] border border-[#aca18f] bg-[#faf7f2] flex flex-col">
        <div className="border-b border-[#d6cec0] bg-[#eae3d5] px-5 py-3.5">
          <p className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#575049]">
            Streamable HTTP Endpoint
          </p>
          <h2 className="text-lg font-bold text-[#1c1917] mt-0.5">
            Connect an MCP Client
          </h2>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-[#575049] leading-relaxed">
            Issue a scoped Bearer token for Claude Desktop, Cursor, or MCP
            Inspector against{" "}
            <code className="rounded-[2px] bg-[#eae3d5] px-1 py-0.5 text-[#1c1917]">
              /mcp
            </code>
            . Only a SHA-256 hash is persisted in PostgreSQL.
          </p>

          <button
            type="button"
            onClick={handleGenerateToken}
            disabled={issuingToken}
            className="w-full rounded-[3px] border border-[#1c1917] bg-[#1c1917] py-2.5 text-xs font-semibold text-[#faf7f2] hover:bg-[#332e2a] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {issuingToken ? "Generating..." : "Issue New MCP Bearer Token"}
          </button>

          {mcpToken && (
            <div className="rounded-[3px] border border-[#d8c396] bg-[#f2ead8] p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-num text-[11px] font-semibold uppercase text-[#855800]">
                  Shown Once · Copy Now
                </span>
                <button
                  type="button"
                  onClick={() => copyText("token", mcpToken)}
                  className="font-mono-num text-xs font-semibold text-[#b83a14] hover:underline cursor-pointer"
                >
                  {copiedField === "token" ? "Copied" : "Copy token"}
                </button>
              </div>
              <code className="block break-all text-xs text-[#1c1917] bg-[#faf7f2] border border-[#d8c396] p-2 rounded-[2px]">
                {mcpToken}
              </code>
              {mcpExpiresAt && (
                <p className="font-mono-num text-[10px] text-[#575049]">
                  Expires {new Date(mcpExpiresAt).toUTCString()}
                </p>
              )}
            </div>
          )}

          <div>
            <div className="flex flex-wrap gap-1.5 mb-2.5">
              {(
                [
                  { key: "http", label: "Cursor / HTTP" },
                  { key: "claude", label: "Claude Desktop" },
                  { key: "inspector", label: "Inspector" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setClientTab(tab.key)}
                  className={`rounded-[2px] border px-2.5 py-1 font-mono-num text-[11px] font-semibold transition-colors cursor-pointer ${
                    clientTab === tab.key
                      ? "border-[#1c1917] bg-[#1c1917] text-[#faf7f2]"
                      : "border-[#d6cec0] bg-[#f4efe6] text-[#575049] hover:text-[#1c1917]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="rounded-[3px] border border-[#d6cec0] bg-[#eae3d5]">
              <div className="flex items-center justify-between border-b border-[#d6cec0] px-3 py-1.5">
                <span className="font-mono-num text-[10px] uppercase tracking-wider text-[#575049]">
                  {clientTab === "http"
                    ? "mcp.json"
                    : clientTab === "claude"
                      ? "claude_desktop_config.json"
                      : "Inspector Settings"}
                </span>
                <button
                  type="button"
                  onClick={() => copyText("config", activeSnippet)}
                  className="font-mono-num text-[11px] font-semibold text-[#b83a14] hover:underline cursor-pointer"
                >
                  {copiedField === "config" ? "Copied" : "Copy"}
                </button>
              </div>
              <pre className="overflow-x-auto p-3 text-[11px] text-[#1c1917] leading-relaxed">
                {activeSnippet}
              </pre>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
