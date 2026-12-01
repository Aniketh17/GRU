// company_norm / role_norm (spec section 9): lowercase, strip punctuation and legal
// suffixes (ltd, limited, inc, nz), collapse whitespace. Used for search and email linking.
/** "Deloitte &middot; Auckland (On-site)" -> "Deloitte"; "Forsyth Barr Limited via SEEK" -> "Forsyth Barr Limited"; drops zero-width characters. */
export function cleanCompany(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, "")
    .split(/\s*(?:&middot;|&#183;|·|•|\||\band middot\b)\s*/)[0]!
    .replace(/\s+via\s+(?:seek|linkedin|indeed|trade ?me|jora)\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

const LEGAL_SUFFIXES = new Set(["ltd", "limited", "inc", "nz", "llc", "pty", "co"]);

export function normalizeName(input: string): string {
  const words = cleanCompany(input)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // Kōwhai -> Kowhai, so search works without macrons
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  while (words.length > 1 && LEGAL_SUFFIXES.has(words[words.length - 1] as string)) words.pop();
  return words.join(" ");
}
