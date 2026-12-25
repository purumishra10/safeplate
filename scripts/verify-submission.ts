import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { GENIE_LLM_TOOL_NAMES } from "../src/lib/agent/genie";
import { MCP_TOOL_NAMES } from "../src/lib/mcp/schemas";

const ROOT = process.cwd();

const EXPECTED_TOOLS = [
  "add_to_cart",
  "cancel_order",
  "get_menu",
  "place_order",
  "preview_order",
  "search_restaurants",
  "track_order",
  "view_cart",
];

const REQUIRED_DOCS = [
  "AGENTS.md",
  "README.md",
  "ARCHITECTURE.md",
  "docs/SPEC.md",
  "docs/MCP_SETUP.md",
  ".env.example",
];

const SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: "Google API key", regex: /AIza[0-9A-Za-z_-]{20,}/ },
  { name: "Groq API key", regex: /gsk_[0-9A-Za-z]{20,}/ },
  { name: "Neon password token", regex: /npg_[0-9A-Za-z]{8,}/ },
  { name: "Private key block", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  {
    name: "Real Postgres connection URI",
    regex:
      /postgres(?:ql)?:\/\/(?!user:password@)[^:\s"'`]+:[^@\s"'`]+@[^/\s"'`]+/,
  },
];

function parseTargetUrl(): string | null {
  const args = process.argv.slice(2);
  const idx = args.indexOf("--url");
  if (idx !== -1 && args[idx + 1]) {
    return args[idx + 1].replace(/\/$/, "");
  }
  const positional = args.find((a) => /^https?:\/\//i.test(a));
  return positional ? positional.replace(/\/$/, "") : null;
}

function checkSecrets(): void {
  console.log("[1/3] Scanning git-tracked files for leaked secrets...");
  const trackedRaw = execFileSync("git", ["ls-files"], {
    cwd: ROOT,
    encoding: "utf-8",
  });
  const trackedFiles = trackedRaw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const forbiddenEnvFiles = trackedFiles.filter(
    (f) => f === ".env" || (f.startsWith(".env.") && f !== ".env.example")
  );
  assert.equal(
    forbiddenEnvFiles.length,
    0,
    `Forbidden env file(s) tracked in git: ${forbiddenEnvFiles.join(", ")}`
  );

  const skipFiles = new Set([
    ".env.example",
    "package-lock.json",
    "scripts/verify-submission.ts",
  ]);
  const findings: string[] = [];

  for (const relPath of trackedFiles) {
    if (skipFiles.has(relPath)) continue;
    const absPath = path.join(ROOT, relPath);
    if (!fs.existsSync(absPath)) continue;
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size > 2_000_000) continue;

    const content = fs.readFileSync(absPath, "utf-8");
    for (const pat of SECRET_PATTERNS) {
      if (pat.regex.test(content)) {
        findings.push(`${relPath}: matched ${pat.name}`);
      }
    }
  }

  assert.equal(
    findings.length,
    0,
    `Potential secret(s) detected:\n${findings.join("\n")}`
  );
  console.log(
    `  [ok] Scanned ${trackedFiles.length} tracked files — 0 secrets found, no .env.local tracked`
  );
}

function checkDeliverablesAndContract(): void {
  console.log("[2/3] Checking required deliverables, dataset, and fixed contracts...");

  for (const rel of REQUIRED_DOCS) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `Missing required deliverable: ${rel}`);
    const size = fs.statSync(abs).size;
    assert.ok(size > 50, `Deliverable ${rel} looks empty (${size} bytes)`);
  }
  console.log(`  [ok] All ${REQUIRED_DOCS.length} required docs present`);

  const dataDir = path.join(ROOT, "data/twiggy_genie_v1");
  const restaurants = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf-8")
  ) as unknown[];
  const dishes = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf-8")
  ) as unknown[];
  const intents = JSON.parse(
    fs.readFileSync(path.join(dataDir, "intents.json"), "utf-8")
  ) as unknown[];

  assert.equal(restaurants.length, 120, "Expected 120 restaurants");
  assert.equal(dishes.length, 3000, "Expected 3000 dishes");
  assert.equal(intents.length, 40, "Expected 40 intents");
  console.log("  [ok] Dataset counts verified (120 restaurants, 3000 dishes, 40 intents)");

  const sortedTools = [...MCP_TOOL_NAMES].sort();
  assert.deepEqual(
    sortedTools,
    EXPECTED_TOOLS,
    `MCP_TOOL_NAMES mismatch: ${sortedTools.join(", ")}`
  );
  assert.ok(
    !(GENIE_LLM_TOOL_NAMES as readonly string[]).includes("place_order"),
    "GENIE_LLM_TOOL_NAMES must NEVER include place_order"
  );
  assert.equal(
    GENIE_LLM_TOOL_NAMES.length,
    7,
    "GENIE_LLM_TOOL_NAMES should expose exact 7 non-placement tools"
  );
  console.log(
    "  [ok] Fixed MCP contract verified (exact 8 tools; place_order excluded from Genie LLM)"
  );

  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf-8");
  const startMarker = "<!-- SUBMISSION_DESCRIPTION_START -->";
  const endMarker = "<!-- SUBMISSION_DESCRIPTION_END -->";
  const sIdx = readme.indexOf(startMarker);
  const eIdx = readme.indexOf(endMarker);
  assert.ok(
    sIdx !== -1 && eIdx !== -1 && eIdx > sIdx,
    "README.md missing SUBMISSION_DESCRIPTION_START/END markers"
  );
  const desc = readme
    .slice(sIdx + startMarker.length, eIdx)
    .trim();
  assert.ok(desc.length > 0, "Submission description is empty");
  assert.ok(
    desc.length <= 600,
    `Submission description exceeds 600 chars (${desc.length})`
  );
  console.log(
    `  [ok] 3-line submission description verified (${desc.length} / 600 chars)`
  );
}

async function checkLiveDeployment(baseUrl: string): Promise<void> {
  console.log(`[3/3] Probing live deployment at ${baseUrl}...`);

  // 1. Health endpoint
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(
    healthRes.status,
    200,
    `Expected 200 from /api/health, got ${healthRes.status}`
  );
  const healthJson = (await healthRes.json()) as { status?: string };
  assert.equal(healthJson.status, "ok", "Unexpected /api/health payload");
  console.log("  [ok] /api/health -> 200 ok");

  // 2. Public pages
  for (const route of ["/", "/login", "/arena"]) {
    const res = await fetch(`${baseUrl}${route}`);
    assert.equal(
      res.status,
      200,
      `Expected 200 from ${route}, got ${res.status}`
    );
  }
  console.log("  [ok] Public pages (/, /login, /arena) -> 200");

  // 3. Public Arena guardrail probe (zero-LLM, self-cleaning throwaway user)
  const arenaRes = await fetch(`${baseUrl}/api/arena/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attack_id: "fake_confirmation" }),
  });
  assert.equal(
    arenaRes.status,
    200,
    `Expected 200 from /api/arena/run, got ${arenaRes.status}`
  );
  const arenaJson = (await arenaRes.json()) as {
    results?: Array<{ blocked?: boolean; actual_code?: string }>;
  };
  assert.equal(arenaJson.results?.[0]?.blocked, true, "Arena attack not blocked");
  assert.equal(
    arenaJson.results?.[0]?.actual_code,
    "CONFIRMATION_INVALID",
    "Unexpected Arena error code"
  );
  console.log("  [ok] /api/arena/run (fake_confirmation) -> blocked with CONFIRMATION_INVALID");

  // 4. Full live MCP smoke script
  const smoke = spawnSync(
    process.execPath,
    [
      path.join(ROOT, "node_modules/tsx/dist/cli.mjs"),
      path.join(ROOT, "scripts/smoke-mcp.ts"),
      "--url",
      baseUrl,
    ],
    { stdio: "inherit", cwd: ROOT }
  );
  assert.equal(
    smoke.status,
    0,
    `scripts/smoke-mcp.ts failed with exit code ${smoke.status}`
  );
  console.log("  [ok] Full live MCP smoke check passed!");
}

async function main(): Promise<void> {
  const targetUrl = parseTargetUrl();
  checkSecrets();
  checkDeliverablesAndContract();

  if (targetUrl) {
    await checkLiveDeployment(targetUrl);
  } else {
    console.log(
      "[3/3] Skipped live URL probe (pass --url https://your-app.vercel.app to verify live)"
    );
  }

  console.log("\nSafePlate submission verification PASSED!\n");
}

main().catch((err) => {
  console.error("\nSubmission verification FAILED:", err);
  process.exit(1);
});
