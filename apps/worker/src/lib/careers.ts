// Careers-page discovery (R7f). For a company with no feed found by its name, GRU visits its website, follows the "Careers" link
// and looks at which hiring system the page uses. Greenhouse, Lever, Ashby, Workable and SmartRecruiters have public feeds GRU
// can read; others (Workday, PageUp, SnapHire, JobAdder...) are named so Ani knows where the company hires. Pure: fetching is injected.
import { detectFromUrl, slugCandidates, type Ats } from "./ats.ts";

export interface Page { url: string; html: string }
export type GetPage = (url: string) => Promise<Page | null>;

/** Hiring systems GRU cannot read, recognised by their hosts, so the company card can say where it hires. */
const OTHER_SYSTEMS: [RegExp, string][] = [
  [/myworkdayjobs\.com|myworkdaysite\.com|wd\d+\.myworkday/i, "Workday"], [/pageuppeople\.com|pageup\.com\.au/i, "PageUp"],
  [/snaphire\.com|snaphire/i, "SnapHire"], [/jobadder\.com/i, "JobAdder"], [/bamboohr\.com/i, "BambooHR"], [/recruitee\.com/i, "Recruitee"],
  [/teamtailor\.com/i, "Teamtailor"], [/successfactors\.|sapsf\./i, "SuccessFactors"], [/taleo\.net/i, "Taleo"], [/icims\.com/i, "iCIMS"],
  [/livehire\.com/i, "LiveHire"], [/elmotalent|elmodirect/i, "ELMO"], [/applynow\.net\.au/i, "ApplyNow"], [/breezy\.hr/i, "Breezy"],
  [/personio\./i, "Personio"], [/jobvite\.com/i, "Jobvite"], [/oraclecloud\.com\/hcmUI/i, "Oracle"], [/seek\.co\.nz\/.*-jobs|seek\.co\.nz\/companies/i, "Seek"],
];

const HREF = /href\s*=\s*["']([^"'#]+)["']/gi;
const ANCHOR = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi;
const CAREER_WORDS = /\b(careers?|jobs|join (?:us|our team)|work (?:with|for) us|vacancies|opportunities|we(?:'|’)re hiring)\b/i;

function absolute(href: string, base: string): string | null {
  try { const u = new URL(href.replace(/&amp;/g, "&"), base); return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null; } catch { return null; }
}

export interface Discovery { website: string | null; careers_url: string | null; ats: Ats | null; slug: string | null; system: string | null }

/** Every hiring-system link on a page: a readable feed wins over a named-only system. */
export function systemsOnPage(page: Page): { feed: { ats: Ats; slug: string; url: string } | null; other: { system: string; url: string } | null } {
  let other: { system: string; url: string } | null = null;
  const urls = [page.url, ...[...page.html.matchAll(HREF)].map((m) => absolute(m[1] as string, page.url)).filter((x): x is string => x !== null)];
  // Greenhouse also embeds boards with a script tag: <script src="https://boards.greenhouse.io/embed/job_board/js?for=acme">
  for (const m of page.html.matchAll(/(?:src|data-src)\s*=\s*["'](https:\/\/[^"']*greenhouse\.io[^"']*)["']/gi)) urls.push(m[1] as string);
  for (const u of urls) {
    const f = detectFromUrl(u);
    if (f && f.slug && !["embed", "j", "api"].includes(f.slug)) return { feed: { ...f, url: u }, other: null };
    if (!other) for (const [re, name] of OTHER_SYSTEMS) if (re.test(u)) { other = { system: name, url: u }; break; }
  }
  return { feed: null, other };
}

/** Candidate homepages: the website Ani gave, else the likely .co.nz / .com / .nz addresses for the name. */
export function homepageGuesses(name: string, website: string | null): string[] {
  if (website) return [website];
  const s = slugCandidates(name).filter((x) => !x.includes("-"))[0];
  return s ? [`https://www.${s}.co.nz`, `https://www.${s}.com`, `https://www.${s}.nz`] : [];
}

/** True when the page is plausibly this company's own (its name appears in the title or the first part of the page). */
export function looksLikeCompany(page: Page, name: string): boolean {
  const first = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).find((w) => w.length >= 3);
  if (!first) return false;
  const head = page.html.slice(0, 20_000).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return head.includes(first);
}

export async function discover(name: string, website: string | null, get: GetPage, maxPages = 4): Promise<Discovery> {
  const out: Discovery = { website: null, careers_url: null, ats: null, slug: null, system: null };
  let pages = 0;
  let home: Page | null = null;
  for (const url of homepageGuesses(name, website)) {
    if (pages >= maxPages) return out;
    pages++;
    const p = await get(url);
    if (p && (website || looksLikeCompany(p, name))) { home = p; break; }
  }
  if (!home) return out;
  out.website = new URL(home.url).origin;
  const onHome = systemsOnPage(home);
  if (onHome.feed) return { ...out, careers_url: onHome.feed.url, ats: onHome.feed.ats, slug: onHome.feed.slug };
  // Follow up to two "Careers" / "Jobs" links (the company's own page, or a hiring system directly).
  const links: string[] = [];
  for (const m of home.html.matchAll(ANCHOR)) {
    const href = absolute(m[1] as string, home.url);
    const text = (m[2] as string).replace(/<[^>]+>/g, " ");
    if (href && (CAREER_WORDS.test(text) || /\/(careers?|jobs|join-us|work-with-us|vacancies)\b/i.test(href)) && !links.includes(href)) links.push(href);
  }
  let other = onHome.other;
  for (const link of links.slice(0, 2)) {
    if (pages >= maxPages) break;
    pages++;
    const p = await get(link);
    if (!p) continue;
    out.careers_url ??= p.url;
    const found = systemsOnPage(p);
    if (found.feed) return { ...out, careers_url: p.url, ats: found.feed.ats, slug: found.feed.slug };
    other ??= found.other;
  }
  if (other) return { ...out, system: other.system, careers_url: out.careers_url ?? other.url };
  return out;
}
