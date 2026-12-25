import { z } from "zod";
import {
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
  type City,
  type Diet,
} from "@/lib/domain/constants";

const dietField = z
  .string()
  .transform((val) => normalizeDiet(val))
  .refine((val): val is Diet => val !== null, {
    message: "Diet must be one of: veg, jain, eggetarian, nonveg",
  });

const cityField = z
  .string()
  .transform((val) => normalizeCity(val))
  .refine((val): val is City => val !== null, {
    message:
      "City must be one of: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune",
  });

const allergensField = z
  .array(z.string().max(64))
  .max(20)
  .default([])
  .transform((list) => normalizeAllergens(list));

const budgetField = z
  .union([z.number().int().min(50).max(50000), z.null(), z.undefined()])
  .transform((val) => (val === undefined ? null : val));

const evalBudgetField = z
  .union([z.number().int().min(1).max(1_000_000), z.null(), z.undefined()])
  .transform((val) => (val === undefined ? null : val));

export const signupSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address").toLowerCase(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128),
  diet: dietField.default("veg"),
  allergens: allergensField,
  budget: budgetField,
  city: cityField.default("Bengaluru"),
  addressText: z.string().trim().max(240).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address").toLowerCase(),
  password: z.string().min(1, "Password is required"),
});

export const demoLoginSchema = z.object({
  account: z.enum(["veg-bengaluru", "jain-mumbai", "nonveg-chennai"]),
});

export const profileUpdateSchema = z.object({
  diet: dietField,
  allergens: allergensField,
  budget: budgetField,
  city: cityField,
  addressText: z.string().trim().min(3, "Address is required").max(240),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

export const evalTokenSchema = z.object({
  diet: dietField,
  allergens: allergensField,
  city: cityField,
  budget: evalBudgetField,
});
