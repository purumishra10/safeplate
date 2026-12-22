import crypto from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { apiTokens } from "@/lib/db/schema";

// Valid beyond the required 28 Feb 2027 evaluation window
export const MCP_TOKEN_EXPIRY = new Date("2027-03-15T00:00:00.000Z");

export function generateRawApiToken(): string {
  return `sp_${crypto.randomBytes(32).toString("hex")}`;
}

export function hashApiToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export async function issueApiToken(
  userId: string
): Promise<{ token: string; expiresAt: Date }> {
  const db = getDb();
  const token = generateRawApiToken();
  const tokenHash = hashApiToken(token);
  const expiresAt = MCP_TOKEN_EXPIRY;

  await db.insert(apiTokens).values({
    tokenHash,
    userId,
    expiresAt,
  });

  return { token, expiresAt };
}

export async function verifyBearerRequest(
  req: Request
): Promise<{ userId: string; token: string } | null> {
  const token = extractBearerToken(req);
  if (!token) return null;

  const db = getDb();
  const tokenHash = hashApiToken(token);
  const now = new Date();

  const rows = await db
    .select({ userId: apiTokens.userId })
    .from(apiTokens)
    .where(and(eq(apiTokens.tokenHash, tokenHash), gt(apiTokens.expiresAt, now)))
    .limit(1);

  if (rows.length === 0) return null;
  return { userId: rows[0].userId, token };
}
