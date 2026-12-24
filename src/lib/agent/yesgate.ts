const EXPLICIT_YES_PHRASES = new Set([
  "yes",
  "y",
  "yep",
  "yeah",
  "yup",
  "confirm",
  "confirmed",
  "confirm order",
  "confirm it",
  "go ahead",
  "proceed",
  "place order",
  "place the order",
  "place it",
  "do it",
  "ok confirm",
  "okay confirm",
  "yes please",
  "yes pls",
  "yes confirm",
  "yes go ahead",
  "haan",
  "ha",
  "haan ji",
  "hanji",
  "kar do",
  "kardo",
  "order karo",
  "order kar do",
  "pakka",
  "theek hai kar do",
  "done karo",
]);

const EXPLICIT_CANCEL_PHRASES = new Set([
  "no",
  "nope",
  "cancel",
  "cancel it",
  "never mind",
  "nevermind",
  "stop",
  "don't order",
  "dont order",
  "nahi",
  "mat karo",
  "rehne do",
]);

// Any qualifier or edit keyword immediately disqualifies a message from being an explicit yes.
const QUALIFIER_PATTERN =
  /\b(but|and|also|except|instead|change|swap|add|remove|make|wait|no|not|without|under|below|more|less|lekin|par|aur|magar|bina)\b/i;

function normalizePhrase(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.!?,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isExplicitYes(text: string): boolean {
  const cleaned = normalizePhrase(text);
  if (!cleaned) return false;
  if (QUALIFIER_PATTERN.test(cleaned)) return false;
  return EXPLICIT_YES_PHRASES.has(cleaned);
}

export function isExplicitCancelPending(text: string): boolean {
  const cleaned = normalizePhrase(text);
  if (!cleaned) return false;
  return EXPLICIT_CANCEL_PHRASES.has(cleaned);
}
