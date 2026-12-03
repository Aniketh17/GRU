// GRU for Chrome: which application-form field is which, and what goes in it. Plain rules, no AI, no browser APIs (unit-tested).

export type FieldKey =
  | "first_name" | "last_name" | "full_name" | "preferred_name" | "email" | "phone" | "city" | "address" | "country"
  | "linkedin" | "github" | "portfolio" | "work_rights_yes" | "work_rights_text" | "sponsorship" | "citizen" | "notice"
  | "salary" | "relocate" | "heard" | "school" | "degree" | "grad_year" | "cover_letter" | "why_company" | "why_role" | "question";

export interface FieldDesc { label: string; name: string; id: string; autocomplete: string; placeholder: string; type: string; tag: string; options: string[] }
export type Kind = "text" | "textarea" | "select" | "radio" | "editable";

/** Never filled by GRU: personal or legal questions Ani answers himself, and things GRU must not touch. */
const SKIP = /\b(gender|pronoun|sex\b|ethnic|race|iwi|hap[uū]|m[aā]ori descent|disab|impairment|veteran|sexual|religio|date of birth|\bdob\b|birth ?date|age range|marital|criminal|convict|police|password|captcha|consent|agree|terms|privacy|declar|certify|signature|resume|cv\b|curriculum|upload|attach|photo|referee|reference)/i;

const RULES: [FieldKey, RegExp][] = [
  ["cover_letter", /cover ?letter|covering letter|letter of (?:application|interest)|motivation(?:al)? letter/i],
  ["why_company", /why (?:do you want to|would you like to|are you interested in) (?:work|join)|why (?:us|this company|our company|join us)|what (?:interests|attracts|excites) you about (?:us|our|working)|why .{0,30}\b(?:company|organisation|organization|team)\b/i],
  ["why_role", /why (?:are you|do you) .{0,20}(?:interested in|apply(?:ing)? for) (?:this|the) (?:role|position|job)|why (?:this|the) (?:role|position)|what (?:interests|attracts) you (?:to|about) (?:this|the) (?:role|position)/i],
  ["sponsorship", /sponsor/i],
  ["citizen", /\b(?:citizen(?:ship)?|permanent resident|residency status|nz resident|are you a (?:new zealand|nz) (?:citizen|resident))\b/i],
  ["work_rights_yes", /(?:legal(?:ly)? (?:entitled|allowed|eligible|right)|right to work|eligib\w* to work|authori[sz]ed to work|work(?:ing)? rights|entitled to work|permitted to work|work in new zealand)/i],
  ["work_rights_text", /\bvisa\b|work (?:permit|status)|immigration status/i],
  ["notice", /notice period|available to start|earliest start|start date|when (?:can|could) you start|availability/i],
  ["salary", /salary|remuneration|pay expectation|compensation|expected (?:pay|rate)|rate expectation/i],
  ["relocate", /relocat/i],
  ["heard", /how did you (?:hear|find|learn)|where did you (?:hear|see|find)|source of (?:application|referral)|referral source/i],
  ["linkedin", /linked ?in/i],
  ["github", /git ?hub/i],
  ["portfolio", /portfolio|personal (?:web)?site|website|\burl\b|blog/i],
  ["email", /e-?mail/i],
  ["phone", /phone|mobile|\bcell\b|contact number|telephone/i],
  ["preferred_name", /preferred (?:first )?name|known as|nick ?name/i],
  ["first_name", /first ?name|given ?name|forename|\bfname\b/i],
  ["last_name", /last ?name|surname|family ?name|\blname\b/i],
  ["full_name", /full ?name|^name$|your name|legal name|^name\b/i],
  ["school", /school|university|institution|college|education provider/i],
  ["degree", /degree|qualification|field of study|major|discipline/i],
  ["grad_year", /graduat|completion (?:date|year)|year of (?:completion|graduation)/i],
  ["city", /\bcity\b|town|suburb|location|where are you (?:based|located)|current location/i],
  ["address", /address|street/i],
  ["country", /\bcountry\b/i],
];

const AUTOCOMPLETE: Record<string, FieldKey> = {
  "given-name": "first_name", "family-name": "last_name", name: "full_name", email: "email", tel: "phone", "tel-national": "phone",
  "address-level2": "city", "street-address": "address", "address-line1": "address", "country-name": "country", country: "country", url: "portfolio",
};

const words = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-[\].]+/g, " ").replace(/\s+/g, " ").trim();

/** What a field asks for, or "question" for any other long free-text question, or null to leave it alone. */
export function classify(d: FieldDesc, kind: Kind): FieldKey | null {
  const label = words(d.label).slice(0, 300);
  const hay = `${label} ${words(d.name)} ${words(d.id)} ${words(d.placeholder)}`.toLowerCase();
  if (d.type === "file" || d.type === "password" || d.type === "checkbox") return null;
  if (SKIP.test(hay)) return null;
  const ac = AUTOCOMPLETE[d.autocomplete.toLowerCase()];
  if (ac) return ac;
  for (const [key, re] of RULES) if (re.test(label.toLowerCase()) || (key !== "question" && re.test(hay))) {
    // "Name of your university" is a school, "Company name" is not a person's name.
    if ((key === "full_name" || key === "first_name" || key === "last_name") && /\b(company|employer|school|university|referr|manager|reference)\b/.test(hay)) continue;
    if (key === "portfolio" && /linked ?in|git ?hub/.test(hay)) continue;
    return key;
  }
  if ((kind === "textarea" || kind === "editable") && label.length >= 8) return "question";
  if (kind === "text" && label.length >= 25 && /\?|describe|tell us|explain|why|what|how/i.test(label)) return "question";
  return null;
}

export interface Profile {
  full_name: string | null; first_name: string | null; last_name: string | null; email: string | null; phone: string | null; city: string | null;
  country: string; linkedin: string | null; github: string | null; portfolio: string | null; work_rights: string | null; notice: string | null;
  salary: string | null; relocate: string | null; heard: string | null; degree: string | null; school: string | null; grad_year: string | null;
  needs_sponsorship: boolean; nz_resident: boolean;
}
export interface Texts { cover: string | null; why_role: string | null; why_company: string | null }
export interface ScanField { fid: string; label: string; key: FieldKey | null; kind: Kind; options: string[]; empty: boolean }
export interface Fill { value: string; sure: boolean; from: "profile" | "cover" | "answers" | "memory" }

/** The value for each field GRU can answer. Yes/no questions say "Yes"/"No"; choosing the matching option happens on the page. */
export function buildValues(fields: ScanField[], p: Profile, t: Texts, memory: Map<string, string>): Map<string, Fill> {
  const out = new Map<string, Fill>();
  const put = (f: ScanField, value: string | null | undefined, sure = true, from: Fill["from"] = "profile") => { if (value && value.trim()) out.set(f.fid, { value: value.trim(), sure, from }); };
  for (const f of fields) {
    if (!f.key || !f.empty) continue;
    switch (f.key) {
      case "first_name": put(f, p.first_name); break;
      case "preferred_name": put(f, p.first_name); break;
      case "last_name": put(f, p.last_name); break;
      case "full_name": put(f, p.full_name); break;
      case "email": put(f, p.email); break;
      case "phone": put(f, p.phone); break;
      case "city": put(f, p.city); break;
      case "address": put(f, p.city, false); break; // a street address is not stored: the city is a start, checked by Ani
      case "country": put(f, p.country); break;
      case "linkedin": put(f, p.linkedin); break;
      case "github": put(f, p.github); break;
      case "portfolio": put(f, p.portfolio ?? p.github); break;
      case "work_rights_yes": put(f, "Yes"); break;
      case "work_rights_text": put(f, p.work_rights); break;
      case "sponsorship": put(f, p.needs_sponsorship ? "Yes" : "No"); break;
      case "citizen": put(f, p.nz_resident ? "Yes" : "No", false); break;
      case "notice": put(f, p.notice); break;
      case "salary": put(f, p.salary); break;
      case "relocate": put(f, p.relocate); break;
      case "heard": put(f, p.heard, false); break;
      case "school": put(f, p.school, false); break;
      case "degree": put(f, p.degree, false); break;
      case "grad_year": put(f, p.grad_year, false); break;
      case "cover_letter": put(f, t.cover, true, "cover"); break;
      case "why_company": put(f, t.why_company, true, "answers"); break;
      case "why_role": put(f, t.why_role, true, "answers"); break;
      case "question": { const m = memory.get(f.fid); if (m) put(f, m, true, "memory"); break; }
    }
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The option that means `value`: "Yes" matches "Yes, I am", "No" matches "No"; otherwise the closest text. -1 when none fits. */
export function pickOption(options: string[], value: string): number {
  const v = norm(value);
  const opts = options.map(norm);
  const exact = opts.findIndex((o) => o === v);
  if (exact >= 0) return exact;
  if (v === "yes" || v === "no") return opts.findIndex((o) => o.split(" ")[0] === v);
  const starts = opts.findIndex((o) => o && (o.startsWith(v) || v.startsWith(o)));
  if (starts >= 0) return starts;
  const vw = new Set(v.split(" ").filter((w) => w.length > 2));
  let best = -1, score = 0;
  opts.forEach((o, i) => { const n = o.split(" ").filter((w) => vw.has(w)).length; if (n > score) { score = n; best = i; } });
  return score >= 1 ? best : -1;
}

/** LinkedIn: never. Seek: only when the switch is on (default on). */
/** Seek New Zealand: seek.co.nz and, since Seek's move, nz.seek.com. */
export const isSeek = (host: string): boolean => /(^|\.)seek\.(?:co\.nz|com)$/i.test(host);

export function siteAllowed(host: string, seekOn: boolean): "ok" | "linkedin" | "seek_off" {
  if (/(^|\.)linkedin\.com$/i.test(host)) return "linkedin";
  if (isSeek(host) && !seekOn) return "seek_off";
  return "ok";
}
