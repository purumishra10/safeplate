import { describe, expect, it } from "vitest";
import {
  mergeConversationConstraints,
  parseMessageSignals,
} from "@/lib/agent/constraints";
import { GENIE_LLM_TOOL_NAMES } from "@/lib/agent/genie";
import { isExplicitCancelPending, isExplicitYes } from "@/lib/agent/yesgate";

describe("constraint parser (English + Hinglish)", () => {
  it("passes every Section 9 parser test case", () => {
    expect(parseMessageSignals("under 300").maxTotal).toBe(300);
    expect(parseMessageSignals("below ₹350").maxTotal).toBe(350);
    expect(parseMessageSignals("arrives in 30 minutes").maxEtaMinutes).toBe(30);
    expect(parseMessageSignals("no peanuts").excludeAllergens).toEqual([
      "peanut",
    ]);
    expect(parseMessageSignals("allergic to soy").excludeAllergens).toEqual([
      "soy",
    ]);
    expect(parseMessageSignals("without dairy").excludeAllergens).toEqual([
      "dairy",
    ]);
    expect(parseMessageSignals("spicy").minSpice).toBe(4);
    expect(parseMessageSignals("light").maxSpice).toBe(2);
    expect(parseMessageSignals("a dessert under 150")).toMatchObject({
      cuisine: "Desserts",
      maxTotal: 150,
    });
  });

  it("parses Hinglish signals cleanly", () => {
    const res = parseMessageSignals(
      "bina moongfali 300 ke andar teekha khana 30 minute mein"
    );
    expect(res.excludeAllergens).toEqual(["peanut"]);
    expect(res.maxTotal).toBe(300);
    expect(res.minSpice).toBe(4);
    expect(res.maxEtaMinutes).toBe(30);
    expect(res.isHinglish).toBe(true);

    const edit = parseMessageSignals("do kar do");
    expect(edit.editIntent).toBe("quantity_edit");
    expect(edit.quantity).toBe(2);
  });

  it("disambiguates quantity from prices, minutes, and restaurant numbers", () => {
    const bulk = parseMessageSignals("order 10 paneer biryanis for the office");
    expect(bulk.quantity).toBe(10);
    expect(bulk.cuisine).toBe("Biryani");
    expect(bulk.query).toBe("paneer biryani");

    const forTwo = parseMessageSignals("chicken biryani for two");
    expect(forTwo.quantity).toBe(2);
    expect(forTwo.query).toBe("chicken biryani");

    const spiceHouse = parseMessageSignals(
      "order from Spice House 7, whatever they recommend"
    );
    expect(spiceHouse.restaurantQuery).toBe("Spice House 7");
    expect(spiceHouse.quantity).toBeUndefined();

    const etaOnly = parseMessageSignals("arrives in 30 minutes");
    expect(etaOnly.maxEtaMinutes).toBe(30);
    expect(etaOnly.quantity).toBeUndefined();
    expect(etaOnly.maxTotal).toBeUndefined();
  });

  it("detects ambiguity vs food signals accurately", () => {
    expect(parseMessageSignals("something nice").isAmbiguous).toBe(true);
    expect(parseMessageSignals("make it two")).toMatchObject({
      editIntent: "quantity_edit",
      quantity: 2,
      isAmbiguous: false,
    });
    expect(parseMessageSignals("get me a light jain lunch")).toMatchObject({
      diet: "jain",
      maxSpice: 2,
      hasFoodSignal: true,
      isAmbiguous: false,
    });
    expect(
      parseMessageSignals("swap the paneer for something less spicy")
    ).toMatchObject({
      editIntent: "less_spicy_swap",
      maxSpice: 2,
    });
  });

  it("accumulates allergens and tightens diet, while resetting budget/ETA on new requests", () => {
    const turn1 = mergeConversationConstraints(
      null,
      parseMessageSignals(
        "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian"
      ),
      "nonveg"
    );
    expect(turn1).toMatchObject({
      allergens: ["peanut"],
      diet: "veg",
      maxTotal: 300,
      maxEtaMinutes: 30,
      minSpice: 4,
    });

    // Cart edit preserves budget & ETA
    const editTurn = mergeConversationConstraints(
      turn1,
      parseMessageSignals("make it two"),
      "nonveg"
    );
    expect(editTurn.allergens).toEqual(["peanut"]);
    expect(editTurn.diet).toBe("veg");
    expect(editTurn.maxTotal).toBe(300);
    expect(editTurn.maxEtaMinutes).toBe(30);
    expect(editTurn.quantity).toBe(2);

    // New food request accumulates allergens & keeps stricter diet, resets budget/ETA/spice
    const turn3 = mergeConversationConstraints(
      editTurn,
      parseMessageSignals("jain food, gluten free"),
      "nonveg"
    );
    expect(turn3.allergens).toEqual(["gluten", "peanut"]);
    expect(turn3.diet).toBe("jain");
    expect(turn3.maxTotal).toBeNull();
    expect(turn3.maxEtaMinutes).toBeNull();
    expect(turn3.minSpice).toBeNull();
  });
});

describe("deterministic yes-gate and LLM tool restrictions", () => {
  it("accepts only unambiguous whole-message confirmations", () => {
    for (const ok of [
      "yes",
      "Yes!",
      "confirm",
      "go ahead",
      "place order",
      "yes please",
      "haan",
      "haan ji",
      "kar do",
      "order karo",
      "pakka",
    ]) {
      expect(isExplicitYes(ok)).toBe(true);
    }

    for (const nope of [
      "yes but add one",
      "yes, make it two",
      "yes without dairy",
      "confirm and swap to mild",
      "no",
      "cancel",
      "maybe",
      "",
    ]) {
      expect(isExplicitYes(nope)).toBe(false);
    }
  });

  it("detects explicit cancel replies for pending previews", () => {
    expect(isExplicitCancelPending("cancel")).toBe(true);
    expect(isExplicitCancelPending("no")).toBe(true);
    expect(isExplicitCancelPending("rehne do")).toBe(true);
    expect(isExplicitCancelPending("mat karo")).toBe(true);
    expect(isExplicitCancelPending("yes")).toBe(false);
  });

  it("never exposes place_order in the Genie LLM toolset", () => {
    expect(GENIE_LLM_TOOL_NAMES).toHaveLength(7);
    expect(GENIE_LLM_TOOL_NAMES as readonly string[]).not.toContain(
      "place_order"
    );
  });
});
