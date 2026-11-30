// Honest verdict for a job (R7b, idea from Fresh72): Apply / Stretch / Skip with a must-haves table, red flags and a one-line reason.
// Deterministic and evidence-based: a must-have "meets" only when the resume names the skill, and the proving resume line is quoted.
import { extractSkills, type ResumeFacts } from "./scoring.ts";

export type WorkRights = "open" | "resident" | "sponsorship";
export interface Profile { years: number; salary_floor: number; excluded_employers: string[]; per_company_limit: number; work_rights: WorkRights }
export const DEFAULT_PROFILE: Profile = { years: 0, salary_floor: 0, excluded_employers: [], per_company_limit: 2, work_rights: "open" };

export interface CompanyHistory { recent: number; autoScreen: boolean }
export interface MustHave { text: string; status: "meets" | "partly" | "missing" | "check"; proof: string | null }
export type VerdictKind = "apply" | "stretch" | "skip";
export interface Verdict { verdict: VerdictKind; reason: string; must: MustHave[]; flags: string[]; rank: number }

const REQ_HEAD = /^(?:#+\s*)?(?:requirements?|minimum (?:requirements|qualifications)|qualifications|what you(?:'|’)?ll (?:need|bring)|what you bring|what we(?:'|’)?re looking for|you (?:have|will have|bring|are)|about you|must[- ]haves?|essential|skills (?:and|&) experience|who you are|to be successful)\b/i;
const STOP_HEAD = /^(?:#+\s*)?(?:nice to have|preferred|desirable|bonus|benefits|what we offer|perks|why (?:join|work)|about us|about the (?:company|team)|our (?:values|culture)|how to apply|what you(?:'|’)?ll do|responsibilities|the role)\b/i;
const CITIZEN = /\b(?:(?:nz|new zealand) citizens?(?: or (?:permanent )?residents?)? only|must (?:be|hold) (?:an? )?(?:nz |new zealand )?(?:citizen|citizenship|permanent resident|residency)|(?:citizenship|permanent residency|residency) (?:is )?(?:required|essential)|only (?:nz )?citizens|open to (?:nz )?(?:citizens|residents) only)\b/i;
const CLEARANCE = /\b(?:security clearance|(?:secret|confidential|top secret) (?:clearance|vetting)|nzsis|vetting (?:is )?required)\b/i;
const SENIOR_TITLE = /\b(?:senior|sr\.?|lead|principal|staff|head of|manager|director)\b/i;
const DEGREE = /\b(?:degree|bachelor|bsc|b\.sc|beng|master|msc|phd|tertiary qualification)\b/i;

/** Lines of the posting that state requirements (from a requirements heading to the next unrelated heading). */
export function mustHaveLines(desc: string): string[] {
  const lines = desc.split(/\r?\n/).map((l) => l.replace(/^[\s\-*•·▪●–]+/, "").replace(/\s+/g, " ").trim()).filter(Boolean);
  const out: string[] = [];
  let on = false;
  for (const l of lines) {
    if (l.length < 60 && REQ_HEAD.test(l)) { on = true; continue; }
    if (on && l.length < 60 && STOP_HEAD.test(l)) { on = false; continue; }
    if (on && l.length >= 2 && l.length <= 240) out.push(l);
  }
  // No clear section: fall back to sentences that name a skill, a degree or years of experience.
  const pick = out.length ? out : lines.filter((l) => l.length <= 240 && (extractSkills(l).length > 0 || DEGREE.test(l) || /\d+\s*\+?\s*(?:years|yrs)/i.test(l)));
  return pick.slice(0, 8);
}

function maxYears(text: string): number | null {
  let max: number | null = null;
  for (const m of text.matchAll(/(\d{1,2})\s*(?:\+|plus)?\s*(?:-\s*\d{1,2}\s*)?(?:years|yrs)/gi)) { const n = Number(m[1]); if (n <= 15) max = Math.max(max ?? 0, n); }
  return max;
}

/** The top of a stated salary range in NZD, or null. "$70,000 - $85,000" -> 85000; "90k" -> 90000. */
export function salaryMax(text: string): number | null {
  const nums = [...text.matchAll(/\$\s?(\d{2,3})(?:,(\d{3})|(k)\b)/gi)].map((m) => Number(m[1]) * 1000 + (m[2] ? Number(m[2]) % 1000 : 0));
  const yearly = nums.filter((n) => n >= 30_000 && n <= 400_000);
  return yearly.length ? Math.max(...yearly) : null;
}

export function judgeJob(resume: string, facts: ResumeFacts, job: { title: string; company: string | null; description: string }, profile: Profile, hist: CompanyHistory): Verdict {
  const have = new Set(facts.skills.map((s) => s.skill));
  const proofOf = (skill: string) => facts.skills.find((f) => f.skill === skill)?.evidence || null;
  const resumeYears = profile.years;
  const must: MustHave[] = mustHaveLines(job.description).map((text) => {
    const skills = extractSkills(text);
    if (skills.length) {
      const hit = skills.filter((s) => have.has(s));
      const status = hit.length === skills.length ? "meets" : hit.length ? "partly" : "missing";
      return { text, status, proof: hit[0] ? proofOf(hit[0]) : null };
    }
    const y = maxYears(text);
    if (y !== null) return { text, status: y <= resumeYears ? "meets" : y <= resumeYears + 2 ? "partly" : "missing", proof: null };
    if (DEGREE.test(text)) return { text, status: facts.has_degree ? "meets" : "missing", proof: null };
    return { text, status: "check", proof: null };
  });

  const flags: string[] = [];
  let hard: string | null = null;
  let stretch: string | null = null;
  const all = `${job.title}\n${job.description}`;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (job.company && profile.excluded_employers.some((e) => e.trim() && norm(job.company as string).includes(norm(e)))) hard = `${job.company} is on your excluded list`;
  if (!hard && hist.recent >= profile.per_company_limit && profile.per_company_limit > 0) hard = `You already applied to ${job.company ?? "this company"} ${hist.recent} times in 30 days`;
  if (CITIZEN.test(all) && profile.work_rights !== "resident") { flags.push("Asks for NZ citizens or residents only; an open work visa may not qualify"); stretch ??= "it asks for NZ citizens or residents"; }
  if (CLEARANCE.test(all)) { flags.push("Needs a security clearance, which usually requires citizenship or long residency"); stretch ??= "it needs a security clearance"; }
  if (/\b(?:no|not able to|unable to|cannot) (?:offer |provide )?(?:visa )?sponsorship\b/i.test(all) && profile.work_rights === "sponsorship") { flags.push("No visa sponsorship"); hard ??= "it offers no visa sponsorship"; }
  const years = maxYears(must.map((m) => m.text).join("\n") || job.description);
  if (years !== null && years > resumeYears + 2) { flags.push(`Asks for ${years}+ years of experience`); hard ??= `it asks for ${years}+ years and you have ${resumeYears}`; }
  else if (years !== null && years > resumeYears) { flags.push(`Asks for ${years} years of experience`); stretch ??= `it asks for ${years} years`; }
  if (SENIOR_TITLE.test(job.title) && resumeYears < 3) { flags.push("Senior or lead title"); stretch ??= "the title is senior"; }
  const pay = salaryMax(all);
  if (pay !== null && profile.salary_floor > 0 && pay < profile.salary_floor) { flags.push(`Pay tops out at $${pay.toLocaleString("en-NZ")}`); hard ??= "the pay is below your floor"; }
  if (hist.autoScreen) flags.push("This company rejected you within a day before, probably an automatic screen");

  const known = must.filter((m) => m.status !== "check");
  const missing = known.filter((m) => m.status === "missing");
  if (!hard && known.length >= 3 && missing.length * 2 > known.length) hard = `you're missing most must-haves (${missing.slice(0, 2).map((m) => extractSkills(m.text)[0] ?? m.text.slice(0, 30)).join(", ")})`;
  const meets = known.filter((m) => m.status === "meets").length;
  if (!hard && !stretch && missing.length > 0 && missing.length * 2 >= known.length) stretch = `you lack ${extractSkills(missing[0]!.text)[0] ?? "a listed requirement"}`;

  const verdict: VerdictKind = hard ? "skip" : stretch ? "stretch" : "apply";
  const reason = hard ? `Skip: ${hard}.`
    : stretch ? `Stretch: ${stretch}; everything else ${known.length ? `matches (${meets} of ${known.length} must-haves met)` : "looks fine"}.`
    : known.length ? `Apply: you meet ${meets} of ${known.length} must-haves${missing.length ? `; gap: ${extractSkills(missing[0]!.text)[0] ?? "one requirement"}` : ""}.`
    : "Apply: no hard requirements stand in the way. Read the posting to confirm.";
  const rank = (verdict === "apply" ? 0 : verdict === "stretch" ? 2 : 9) + (hist.autoScreen ? 1 : 0);
  return { verdict, reason, must, flags: flags.slice(0, 5), rank };
}
