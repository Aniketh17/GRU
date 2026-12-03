// "Without inventing anything" enforced in code (Revamp 3B): a rewritten bullet may only contain numbers, tools and names
// that already appear in Ani's resume. Anything else is flagged so it is never presented as a safe claim.
import { extractSkills } from "../jobs/scoring.ts";

const COMMON = new Set(["i", "a", "an", "the", "and", "or", "of", "in", "on", "to", "for", "with", "by", "at", "as", "using", "built", "led", "developed", "designed", "improved", "reduced", "increased", "delivered", "created", "managed", "worked", "implemented", "applied", "analysed", "analyzed"]);

const normNum = (s: string): string => s.replace(/[,\s]/g, "").toLowerCase();
const numbersIn = (text: string): Set<string> => new Set((text.match(/\d[\d,.]*\s?(?:%|k\b|m\b|x\b)?/gi) ?? []).map((n) => normNum(n).replace(/[.,]+$/, "")).filter(Boolean));

function wordsIn(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[a-z][a-z0-9+#.\-/]*/g) ?? []).map((w) => w.replace(/[.\-/]+$/, "")));
}

/** Capitalised words that are not the first word of a sentence: names of tools, employers, places. */
function properNouns(text: string): string[] {
  const out: string[] = [];
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  for (const s of sentences) {
    const words = s.trim().split(/\s+/);
    words.forEach((w, i) => {
      const clean = w.replace(/^[^A-Za-z]+|[^A-Za-z0-9+#.]+$/g, "").replace(/\.+$/, "");
      if (i > 0 && /^[A-Z][A-Za-z0-9+#.]{1,}$/.test(clean) && !COMMON.has(clean.toLowerCase())) out.push(clean.toLowerCase());
    });
  }
  return out;
}

export interface Grounding { ok: boolean; flagged: string[] }

/** Words of letters and forms that are never claims about Ani (greetings, sign-offs, months, days). */
const FORM_WORDS = "Dear Hiring Team Manager Recruiter Kind Regards Best Thank You Yours Sincerely Hi Hello January February March April May June July August September October November December Monday Tuesday Wednesday Thursday Friday New Zealand NZ";

/** Lists everything in `rewrite` that Ani's resume does not support. */
export function checkGrounded(rewrite: string, resume: string): Grounding {
  const flagged = new Set<string>();
  const resumeNums = numbersIn(resume);
  for (const n of numbersIn(rewrite)) if (!resumeNums.has(n)) flagged.add(n);
  const resumeWords = wordsIn(`${resume}\n${FORM_WORDS}`);
  for (const p of properNouns(rewrite)) if (!resumeWords.has(p)) flagged.add(p);
  const have = new Set(extractSkills(resume));
  for (const s of extractSkills(rewrite)) if (!have.has(s)) flagged.add(s);
  return { ok: flagged.size === 0, flagged: [...flagged].slice(0, 8) };
}

/** Words that make a resume or a message sound generic. Flagged, never silently changed. */
export const CLICHES = ["passionate", "spearheaded", "synergy", "synergies", "results-driven", "results driven", "cutting-edge", "cutting edge", "seamlessly", "delve", "leverage", "leveraged", "dynamic", "go-getter", "rockstar", "ninja", "guru", "thought leader", "best-in-class", "hard-working", "detail-oriented", "team player", "i am excited to apply", "i hope this message finds you well"];
export function cliches(text: string): string[] {
  const t = text.toLowerCase();
  return CLICHES.filter((c) => new RegExp(`(?<![a-z])${c.replace(/[-]/g, "[- ]")}(?![a-z])`).test(t));
}

const ABOUT_ME = /\b(?:I|I'm|I’m|I've|I’ve|I'd|I’d|I'll|I’ll|my|me|mine|myself)\b/i; // "My experience…" is about Ani too

/**
 * Like checkGrounded, but sentence by sentence: a sentence about Ani ("I…", "my…") may only use facts from his resume
 * (plus the job title and company name it is addressed to); other sentences may also use the job ad and the company's own words.
 * Stops "my experience with PLC programming" when only the job ad mentions PLCs.
 */
export function checkClaims(text: string, resume: string, addressee: string, context: string): Grounding {
  const flagged = new Set<string>();
  for (const s of text.split(/(?<=[.!?])\s+|\n+/)) {
    if (!s.trim()) continue;
    const g = checkGrounded(s, ABOUT_ME.test(s) ? `${resume}\n${addressee}` : `${resume}\n${addressee}\n${context}`);
    for (const f of g.flagged) flagged.add(f);
  }
  return { ok: flagged.size === 0, flagged: [...flagged].slice(0, 10) };
}

/** Phrases that make writing sound machine-made or like a template. Flagged so the text is rewritten, never shown. */
export const AI_PHRASES = [
  "excited to apply", "i'm excited", "i am excited", "thrilled", "eager to", "utilize", "utilise", "great asset", "valuable asset", "an asset to",
  "i'm confident", "i am confident", "confident that", "align with", "aligns with", "aligns well", "align well", "alignment", "solid foundation",
  "demonstrated my ability", "demonstrates my ability", "i believe", "further explore", "explore how", "proven track record", "hit the ground running",
  "make a meaningful", "contribute to the success", "keen interest", "passion", "passionate", "dynamic", "fast-paced", "cutting-edge", "seamless",
  "leverage", "synergy", "spearhead", "furthermore", "additionally", "moreover", "in conclusion", "feel free to", "do not hesitate", "don't hesitate",
  "i look forward to the opportunity", "skill set", "skillset", "results-driven", "detail-oriented", "team player", "wealth of", "honed",
];
export function aiPhrases(text: string): string[] {
  const t = text.toLowerCase().replace(/’/g, "'");
  return AI_PHRASES.filter((p) => t.includes(p));
}
