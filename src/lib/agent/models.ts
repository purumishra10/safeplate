import { google } from "@ai-sdk/google";
import { groq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { llmUsage } from "@/lib/db/schema";

export const DEFAULT_DAILY_LLM_LIMIT = 150;
export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash-lite";
export const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";

const IST_OFFSET_MINUTES = 330;

export interface ConfiguredModel {
  provider: "gemini" | "groq";
  modelId: string;
  model: LanguageModel;
}

export function getDailyLlmLimit(): number {
  const parsed = Number(process.env.DAILY_LLM_LIMIT);
  if (Number.isInteger(parsed) && parsed > 0) return parsed;
  return DEFAULT_DAILY_LLM_LIMIT;
}

export function getTodayIstKey(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MINUTES * 60 * 1000);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getAvailableModels(): ConfiguredModel[] {
  const models: ConfiguredModel[] = [];

  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()) {
    const modelId = process.env.LLM_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
    models.push({
      provider: "gemini",
      modelId,
      model: google(modelId),
    });
  }

  if (process.env.GROQ_API_KEY?.trim()) {
    const modelId = process.env.LLM_FALLBACK_MODEL?.trim() || DEFAULT_GROQ_MODEL;
    models.push({
      provider: "groq",
      modelId,
      model: groq(modelId),
    });
  }

  return models;
}

export async function checkUserLlmQuota(userId: string): Promise<{
  allowed: boolean;
  used: number;
  limit: number;
}> {
  const limit = getDailyLlmLimit();
  const day = getTodayIstKey();
  const db = getDb();

  const [row] = await db
    .select({ requests: llmUsage.requests })
    .from(llmUsage)
    .where(and(eq(llmUsage.userId, userId), eq(llmUsage.day, day)))
    .limit(1);

  const used = row?.requests ?? 0;
  return {
    allowed: used < limit,
    used,
    limit,
  };
}

export async function recordUserLlmUsage(
  userId: string,
  inputTokens: number,
  outputTokens: number
): Promise<void> {
  const day = getTodayIstKey();
  const safeIn = Math.max(0, Math.round(inputTokens));
  const safeOut = Math.max(0, Math.round(outputTokens));
  const db = getDb();

  await db
    .insert(llmUsage)
    .values({
      userId,
      day,
      requests: 1,
      inputTokens: safeIn,
      outputTokens: safeOut,
    })
    .onConflictDoUpdate({
      target: [llmUsage.userId, llmUsage.day],
      set: {
        requests: sql`${llmUsage.requests} + 1`,
        inputTokens: sql`${llmUsage.inputTokens} + ${safeIn}`,
        outputTokens: sql`${llmUsage.outputTokens} + ${safeOut}`,
      },
    });
}
