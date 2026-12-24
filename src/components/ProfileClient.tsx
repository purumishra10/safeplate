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
      .filter(
        (a) => !(KNOWN_ALLERGENS as readonly string[]).includes(a)
      )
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
      setSaveMessage("Safety profile saved.");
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
    "# Launch MCP Inspector",
    "npx -y @modelcontextprotocol/inspector",
    "",
    `# Transport: Streamable HTTP`,
    `# URL:       ${mcpUrl}`,
    `# Header:    Authorization: Bearer ${displayToken}`,
  ].join("\n");

  const activeSnippet =
    clientTab === "http"
      ? cursorConfigJson
      : clientTab === "claude"
        ? claudeConfigJson
        : inspectorSnippet;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
      <section className="lg:col-span-3 rounded-2xl border border-[#efe5dc] bg-white p-6 shadow-xs">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-[#1f1a17]">
              Safety & Delivery Profile
            </h1>
            <p className="text-xs text-[#6b5e54] mt-0.5">
              Signed in as {profile.email ?? "Anonymous Eval User"}
            </p>
          </div>
          <span className="rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-1 text-xs font-semibold capitalize">
            {profile.diet}
          </span>
        </div>

        {saveMessage && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
            {saveMessage}
          </div>
        )}
        {saveError && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">
            {saveError}
          </div>
        )}

        <form onSubmit={handleSave} className="mt-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[#1f1a17]">
                Diet
              </label>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as Diet)}
                className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] bg-white px-3.5 py-2.5 text-sm"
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
              <label className="block text-sm font-medium text-[#1f1a17]">
                City
              </label>
              <select
                value={city}
                onChange={(e) => handleCityChange(e.target.value as City)}
                className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] bg-white px-3.5 py-2.5 text-sm"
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
            <span className="block text-sm font-medium text-[#1f1a17]">
              Blocked Allergens
            </span>
            <div className="mt-2 flex flex-wrap gap-2">
              {KNOWN_ALLERGENS.map((item) => {
                const selected = allergens.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => toggleAllergen(item)}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold border transition cursor-pointer ${
                      selected
                        ? "bg-red-600 text-white border-red-600"
                        : "bg-orange-50/50 text-[#1f1a17] border-[#e5d8cc] hover:bg-orange-100"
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
              className="mt-2.5 w-full rounded-xl border border-[#e5d8cc] px-3.5 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[#1f1a17]">
                Default Budget (₹)
              </label>
              <input
                type="number"
                min={50}
                max={50000}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                placeholder="No default cap"
                className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1f1a17]">
                Delivery Address
              </label>
              <input
                type="text"
                required
                value={addressText}
                onChange={(e) => setAddressText(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>

          <p className="text-xs text-[#6b5e54]">
            Coordinates used for ETA distance calculation:{" "}
            <code className="rounded bg-orange-50 px-1.5 py-0.5 text-[#1f1a17]">
              {profile.lat.toFixed(3)}, {profile.lng.toFixed(3)}
            </code>
          </p>

          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#ea580c] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#c2410c] disabled:opacity-60 transition cursor-pointer"
          >
            {saving ? "Saving..." : "Save Safety Profile"}
          </button>
        </form>
      </section>

      <section className="lg:col-span-2 rounded-2xl border border-[#efe5dc] bg-white p-6 shadow-xs flex flex-col">
        <h2 className="text-lg font-bold text-[#1f1a17]">
          Connect an MCP Client
        </h2>
        <p className="mt-1 text-xs text-[#6b5e54] leading-relaxed">
          Generate a per-user Bearer token to connect Claude Desktop, Cursor, or
          MCP Inspector to{" "}
          <code className="rounded bg-orange-50 px-1 py-0.5">/mcp</code>. Only a
          SHA-256 hash is stored in Postgres.
        </p>

        <button
          type="button"
          onClick={handleGenerateToken}
          disabled={issuingToken}
          className="mt-4 w-full rounded-xl bg-[#1f1a17] py-2.5 text-sm font-semibold text-white hover:bg-[#3a322d] disabled:opacity-60 transition cursor-pointer"
        >
          {issuingToken ? "Generating..." : "Generate MCP Bearer Token"}
        </button>

        {mcpToken && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-amber-900">
                Copy now (shown once)
              </span>
              <button
                type="button"
                onClick={() => copyText("token", mcpToken)}
                className="text-xs font-semibold text-[#ea580c] hover:underline cursor-pointer"
              >
                {copiedField === "token" ? "Copied!" : "Copy token"}
              </button>
            </div>
            <code className="mt-1.5 block break-all text-xs text-[#1f1a17]">
              {mcpToken}
            </code>
            {mcpExpiresAt && (
              <p className="mt-1.5 text-[11px] text-amber-800">
                Valid until {new Date(mcpExpiresAt).toUTCString()}
              </p>
            )}
          </div>
        )}

        <div className="mt-5 flex-1 flex flex-col">
          <div className="flex flex-wrap gap-1.5 mb-2">
            {(
              [
                { key: "http", label: "Cursor / HTTP" },
                { key: "claude", label: "Claude Desktop" },
                { key: "inspector", label: "MCP Inspector" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setClientTab(tab.key)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                  clientTab === tab.key
                    ? "bg-[#ea580c] text-white"
                    : "bg-orange-50 text-[#6b5e54] hover:bg-orange-100"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#6b5e54]">
              {clientTab === "http"
                ? "Streamable HTTP Config"
                : clientTab === "claude"
                  ? "Claude Desktop (mcp-remote)"
                  : "Inspector Connection"}
            </span>
            <button
              type="button"
              onClick={() => copyText("config", activeSnippet)}
              className="text-xs font-semibold text-[#ea580c] hover:underline cursor-pointer"
            >
              {copiedField === "config" ? "Copied!" : "Copy"}
            </button>
          </div>
          <pre className="mt-2 flex-1 overflow-x-auto rounded-xl bg-[#1f1a17] p-3.5 text-xs text-orange-100 leading-relaxed">
            {activeSnippet}
          </pre>
        </div>
      </section>
    </div>
  );
}
