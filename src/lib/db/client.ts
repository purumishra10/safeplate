import { Pool } from "@neondatabase/serverless";
import { drizzle, type NeonDatabase } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";

type DbInstance = NeonDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
  __safeplatePool?: Pool;
  __safeplateDb?: DbInstance;
};

export function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set");
  }
  if (!globalForDb.__safeplatePool) {
    globalForDb.__safeplatePool = new Pool({ connectionString });
  }
  return globalForDb.__safeplatePool;
}

export function getDb(): DbInstance {
  if (!globalForDb.__safeplateDb) {
    globalForDb.__safeplateDb = drizzle(getPool(), { schema });
  }
  return globalForDb.__safeplateDb;
}

export async function closeDb(): Promise<void> {
  if (globalForDb.__safeplatePool) {
    await globalForDb.__safeplatePool.end();
    globalForDb.__safeplatePool = undefined;
    globalForDb.__safeplateDb = undefined;
  }
}

export { schema };
