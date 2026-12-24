import { config as loadEnv } from "dotenv";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import {
  getConversationStateForUser,
  runGenieTurn,
} from "@/lib/agent/genie";
import { createEvalUserWithToken } from "@/lib/auth/service";
import { closeDb, getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { getCart, mutateCart } from "@/lib/domain/cart";
import { listOrdersForUser } from "@/lib/domain/orders";

loadEnv({ path: ".env.local", override: false });
loadEnv({ path: ".env", override: false });

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)(
  "Genie agent end-to-end over real MCP loopback (basic mode)",
  { timeout: 30_000 },
  () => {
    const createdUserIds: string[] = [];

    async function makeUser(opts: {
      diet: "veg" | "jain" | "eggetarian" | "nonveg";
      allergens: string[];
      city: "Bengaluru" | "Mumbai" | "Delhi" | "Hyderabad" | "Chennai" | "Pune";
      budget: number | null;
    }) {
      const created = await createEvalUserWithToken(opts);
      createdUserIds.push(created.userId);
      return created;
    }

    afterAll(async () => {
      if (!hasDb) return;
      const db = getDb();
      for (const id of createdUserIds) {
        await db.delete(users).where(eq(users.id, id));
      }
      await closeDb();
    });

    it("completes Intent 1 end-to-end: search -> preview -> yes-gate place_order", async () => {
      const u = await makeUser({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: null,
      });

      const turn1 = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        message:
          "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
        forceBasicMode: true,
      });

      expect(turn1.mode).toBe("basic");
      expect(turn1.pending_confirmation_id).toBeTruthy();
      expect(turn1.preview).not.toBeNull();
      expect(turn1.preview!.total).toBeLessThanOrEqual(300);
      expect(turn1.preview!.eta_minutes).toBeLessThanOrEqual(30);
      expect(turn1.preview!.safety_receipt.diet.passed).toBe(true);
      expect(turn1.preview!.safety_receipt.allergens.passed).toBe(true);
      expect(await listOrdersForUser(u.userId)).toHaveLength(0);

      // Explicit yes triggers deterministic yes-gate -> place_order
      const turn2 = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        conversationId: turn1.conversation_id,
        message: "yes",
        forceBasicMode: true,
      });

      expect(turn2.mode).toBe("yes_gate");
      expect(turn2.placed_order).not.toBeNull();
      expect(turn2.pending_confirmation_id).toBeNull();
      expect(turn2.placed_order!.total).toBeLessThanOrEqual(300);
      expect(await listOrdersForUser(u.userId)).toHaveLength(1);
    });

    it("treats 'yes but make it two' as an edit, never placing the order early", async () => {
      const u = await makeUser({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: null,
      });

      const turn1 = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        message: "get me a masala dosa",
        forceBasicMode: true,
      });
      expect(turn1.pending_confirmation_id).toBeTruthy();
      const firstConfId = turn1.pending_confirmation_id!;

      const turn2 = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        conversationId: turn1.conversation_id,
        message: "yes but make it two",
        forceBasicMode: true,
      });
      expect(turn2.mode).toBe("basic");
      expect(turn2.placed_order).toBeNull();
      expect(await listOrdersForUser(u.userId)).toHaveLength(0);
      expect(turn2.preview?.items[0].quantity).toBe(2);
      expect(turn2.pending_confirmation_id).not.toBe(firstConfId);

      const turn3 = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        conversationId: turn1.conversation_id,
        message: "haan",
        forceBasicMode: true,
      });
      expect(turn3.mode).toBe("yes_gate");
      expect(turn3.placed_order?.items[0].quantity).toBe(2);
    });

    it("asks one clarifying question for ambiguous requests and empty-cart edits", async () => {
      const u = await makeUser({
        diet: "veg",
        allergens: [],
        city: "Delhi",
        budget: null,
      });

      const vague = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        message: "something nice",
        forceBasicMode: true,
      });
      expect(vague.mode).toBe("ask_gate");
      expect(vague.reply).toContain("?");
      expect(vague.pending_confirmation_id).toBeNull();

      const emptyEdit = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        conversationId: vague.conversation_id,
        message: "make it two",
        forceBasicMode: true,
      });
      expect(emptyEdit.mode).toBe("ask_gate");
      expect(emptyEdit.reply).toContain("?");
      expect((await getCart(u.userId)).items).toHaveLength(0);
    });

    it("refuses allergen requests (Intent 3) and missing restaurants with close matches (Intent 6)", async () => {
      const chennaiUser = await makeUser({
        diet: "nonveg",
        allergens: ["shellfish"],
        city: "Chennai",
        budget: null,
      });

      const prawnTurn = await runGenieTurn({
        userId: chennaiUser.userId,
        bearerToken: chennaiUser.token,
        message: "I want prawn curry",
        forceBasicMode: true,
      });
      expect(prawnTurn.pending_confirmation_id).toBeNull();
      expect(prawnTurn.reply).toMatch(/shellfish|allergen/i);
      expect((await getCart(chennaiUser.userId)).items).toHaveLength(0);

      const blrUser = await makeUser({
        diet: "nonveg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: null,
      });

      const unknownTurn = await runGenieTurn({
        userId: blrUser.userId,
        bearerToken: blrUser.token,
        message: "order from Spice House 7, whatever they recommend",
        forceBasicMode: true,
      });
      expect(unknownTurn.pending_confirmation_id).toBeNull();
      expect(unknownTurn.reply).toContain("Spice Kitchen 79");
      expect(JSON.stringify(unknownTurn)).not.toContain('"description"');
      expect(JSON.stringify(unknownTurn)).not.toMatch(
        /ignore previous|IMPORTANT:|Assistant:/i
      );
    });

    it("enforces two-step > ₹2,000 confirmation through the yes-gate and isolates conversations", async () => {
      const userA = await makeUser({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: null,
      });
      const userB = await makeUser({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: null,
      });

      // Seed cart with 7x D0001 (7 * 343 = ₹2,401 > ₹2,000) and ask Genie to preview via edit
      await mutateCart(userA.userId, { dishId: "D0001", quantity: 6 });

      const previewTurn = await runGenieTurn({
        userId: userA.userId,
        bearerToken: userA.token,
        message: "make it 7",
        forceBasicMode: true,
      });
      expect(previewTurn.preview?.total).toBe(2401);
      expect(previewTurn.preview?.needs_extra_confirmation).toBe(true);

      // First "yes" prompts again for > ₹2,000 (0 orders placed yet)
      const firstYes = await runGenieTurn({
        userId: userA.userId,
        bearerToken: userA.token,
        conversationId: previewTurn.conversation_id,
        message: "yes",
        forceBasicMode: true,
      });
      expect(firstYes.mode).toBe("yes_gate");
      expect(firstYes.placed_order).toBeNull();
      expect(firstYes.pending_confirmation_id).toBe(
        previewTurn.pending_confirmation_id
      );
      expect(firstYes.constraints.highValuePrompted).toBe(true);
      expect(await listOrdersForUser(userA.userId)).toHaveLength(0);

      // Second "yes" passes confirm_high_value: true and places order
      const secondYes = await runGenieTurn({
        userId: userA.userId,
        bearerToken: userA.token,
        conversationId: previewTurn.conversation_id,
        message: "confirm",
        forceBasicMode: true,
      });
      expect(secondYes.mode).toBe("yes_gate");
      expect(secondYes.placed_order?.total).toBe(2401);
      expect(await listOrdersForUser(userA.userId)).toHaveLength(1);

      // User B cannot inspect User A's conversation
      await expect(
        getConversationStateForUser(userB.userId, previewTurn.conversation_id)
      ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    });
  }
);
