// Pulls individual vacancies out of a job-alert email (Seek, LinkedIn, Indeed, Trade Me, others): title, company, location, link.
// Works on the email's HTML links plus the text around them. Conservative: only links that look like a job posting.
import { decodeEntities, htmlToText } from "../gmail/body.ts";

export interface Vacancy {
  title: string;
  company: string | null;
  location: string | null;
  url: string;
  source: string;
}

interface Board { source: string; test: RegExp; canon: (m: RegExpExecArray) => string }

const BOARDS: Board[] = [
  { source: "seek", test: /https?:\/\/(?:[\w-]+\.)?seek\.(?:co\.nz|com\.au|com)\/job\/(\d{6,})/i, canon: (m) => `https://www.seek.co.nz/job/${m[1]}` },
  { source: "linkedin", test: /https?:\/\/(?:[\w-]+\.)?linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[\w-]*?-)?(\d{6,})/i, canon: (m) => `https://www.linkedin.com/jobs/view/${m[1]}` },
  { source: "indeed", test: /https?:\/\/(?:[\w-]+\.)?indeed\.com\/(?:[\w/]*)?(?:viewjob|rc\/clk|pagead\/clk)[^"'\s]*[?&]jk=([0-9a-f]{8,})/i, canon: (m) => `https://www.indeed.com/viewjob?jk=${m[1]}` },
  { source: "trademe", test: /https?:\/\/(?:www\.)?trademe\.co\.nz\/a\/jobs\/[\w\-/]*?listing\/(\d{6,})/i, canon: (m) => `https://www.trademe.co.nz/a/jobs/listing/${m[1]}` },
  { source: "jora", test: /https?:\/\/(?:[\w-]+\.)?jora\.com\/job\/([\w-]{8,})/i, canon: (m) => `https://nz.jora.com/job/${m[1]}` },
];

const GENERIC_TEXT = /^(view|apply|see|easy apply|view job|apply now|more|unsubscribe|save|open|read more|learn more|view all|see all|jobs?|manage|settings|new)\b/i;
const NOISE_LINE = /^(apply|easy apply|view job|save|promoted|new|actively recruiting|be an early applicant|full[- ]time|part[- ]time|contract|casual|permanent|hybrid|remote|on-?site|\$|nz\$|salary|\d+\s*(?:minutes?|hours?|days?|weeks?) ago|\d+ (?:applicants?|connections?)|you may also|jobs? (?:recommended|for you)|see (?:all|more))/i;

export function matchBoard(href: string): { source: string; url: string } | null {
  const candidates = [href];
  try { candidates.push(decodeURIComponent(href)); } catch { /* keep raw only */ }
  for (const h of candidates) {
    for (const b of BOARDS) {
      const m = b.test.exec(h);
      if (m) return { source: b.source, url: b.canon(m) };
    }
  }
  return null;
}

const ANCHOR = /<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

/** Distinct job-posting links in an email (used to recognise a digest). */
export function countJobLinks(html: string): number {
  const seen = new Set<string>();
  for (const m of html.matchAll(ANCHOR)) {
    const b = matchBoard(decodeEntities(m[1] as string));
    if (b) seen.add(b.url);
  }
  return seen.size;
}

function splitCompanyLocation(raw: string): { company: string; location: string | null } {
  const line = decodeEntities(raw);
  const parts = line.split(/\s[·•|]\s|\s-\s(?=[A-Z][a-z]+(?:,|$| CBD| City))/);
  if (parts.length >= 2) return { company: (parts[0] as string).trim(), location: parts.slice(1).join(", ").trim() || null };
  return { company: line.trim(), location: null };
}

export function extractVacancies(html: string, max = 15): Vacancy[] {
  const byUrl = new Map<string, { source: string; titles: string[] }>();
  for (const m of html.matchAll(ANCHOR)) {
    const b = matchBoard(decodeEntities(m[1] as string));
    if (!b) continue;
    const text = decodeEntities(htmlToText(m[2] as string)).replace(/\s+/g, " ").trim();
    const entry = byUrl.get(b.url) ?? { source: b.source, titles: [] };
    if (text.length >= 4 && text.length <= 120 && !GENERIC_TEXT.test(text)) entry.titles.push(text);
    byUrl.set(b.url, entry);
  }
  const lines = htmlToText(html, { cells: true }).split("\n").map((l) => decodeEntities(l).trim()).filter(Boolean);
  const out: Vacancy[] = [];
  for (const [url, { source, titles }] of byUrl) {
    const title = titles.sort((a, b) => b.length - a.length)[0];
    if (!title) continue;
    let company: string | null = null;
    let location: string | null = null;
    const idx = lines.findIndex((l) => l === title || l.startsWith(title));
    if (idx >= 0) {
      const next = lines.slice(idx + 1, idx + 5).filter((l) => l.length >= 2 && l.length <= 90 && !NOISE_LINE.test(l) && l !== title);
      const first = next[0];
      if (first) {
        const cl = splitCompanyLocation(first);
        company = cl.company;
        location = cl.location ?? next[1] ?? null;
      }
    }
    out.push({ title, company, location, url, source });
    if (out.length >= max) break;
  }
  return out;
}

// ---- links hidden behind the board's own tracking address
// Seek, Indeed and Trade Me often send "https://click.seek.co.nz/<token>" instead of the job's address, so no link looks like a posting.
// The words still do: the link text is the job title and the lines after it are the company and place.
const TRACKED: { source: string; domain: RegExp; search: (q: string) => string }[] = [
  { source: "seek", domain: /(^|\.)seek\.(co\.nz|com\.au|com)$/, search: (q) => `https://www.seek.co.nz/jobs?keywords=${q}` },
  { source: "indeed", domain: /(^|\.)indeed\.com$/, search: (q) => `https://nz.indeed.com/jobs?q=${q}` },
  { source: "trademe", domain: /(^|\.)trademe\.co\.nz$/, search: (q) => `https://www.trademe.co.nz/a/jobs/search?search_string=${q}` },
];
const ROLE_WORD = /\b(engineer|developer|programmer|analyst|scientist|architect|consultant|administrator|specialist|coordinator|manager|assistant|intern|internship|graduate|technician|designer|tester|lead|associate|advisor|adviser|trainee|cadet|researcher|officer|support|representative|engineering|analytics|machine learning|data entry)\b/i;
const NOT_A_TITLE = /\b(jobs|view|search|searches|alerts?|profile|settings|preferences|unsubscribe|advice|salar(?:y|ies)|r[eé]sum[eé]|cv|tips|how to|learn|browse|privacy|terms|help|contact|account|why|your)\b|[?!]/i;

const PLACE = /^(auckland|wellington|christchurch|hamilton|tauranga|dunedin|new zealand)$|(,\s*|^)(auckland|wellington|waikato|canterbury|otago|southland|bay of plenty|manawat[uū]|manawat[uū] ?[/-] ?whanganui|taranaki|northland|hawke.?s bay|gisborne|nelson|marlborough|tasman|west coast)( cbd| city| region)?$/i;
const CLUTTER = /\b(browse|view|see|show|more jobs|all jobs|trademark|app store|google play|download|unsubscribe|copyright|privacy|apply now|manage)\b|[©®™]|https?:/i;

export interface TrackedVacancy extends Vacancy { tracked: string }

/** Jobs from an alert whose links are all tracking addresses. `url` is a search for the job until the real address is known. */
export function extractTracked(raw: string, senderDomain: string, max = 8): TrackedVacancy[] {
  const html = raw.replace(/<!--[\s\S]*?-->/g, " "); // comments hold ">" and would leak into the text
  const board = TRACKED.find((t) => t.domain.test(senderDomain));
  if (!board) return [];
  const lines = htmlToText(html, { cells: true }).split("\n").map((l) => l.trim()).filter(Boolean);
  const out: TrackedVacancy[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(ANCHOR)) {
    const href = decodeEntities(m[1] as string).trim();
    if (!/^https:\/\//i.test(href)) continue;
    const inner = htmlToText(m[2] as string, { cells: true }).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
    const at = inner.findIndex((l) => l.length >= 5 && l.length <= 110 && ROLE_WORD.test(l) && !NOT_A_TITLE.test(l) && !GENERIC_TEXT.test(l));
    if (at < 0) continue;
    const title = inner[at] as string;
    // The whole card can be one link; otherwise the company and place are the next lines of the email.
    const idx = lines.findIndex((l) => l === title || l.startsWith(title));
    const after = (inner.length > at + 1 ? inner.slice(at + 1, at + 6) : idx >= 0 ? lines.slice(idx + 1, idx + 6) : [])
      .filter((l) => l.length >= 2 && l.length <= 90 && !NOISE_LINE.test(l) && l !== title);
    // The last job on the page is followed by buttons and small print: nothing from there on is a company or a place.
    const end = after.findIndex((l) => CLUTTER.test(l) || !/\p{L}{2}/u.test(l));
    if (end >= 0) after.length = end;
    const noCompany = after[0] !== undefined && PLACE.test(after[0]); // some ads give only the place
    const cl = noCompany ? { company: "", location: after[0] as string } : after[0] ? splitCompanyLocation(after[0]) : null;
    const company = noCompany ? null : cl?.company.replace(/^at /i, "") ?? null;
    const key = `${title}|${company ?? ""}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, company, location: cl?.location ?? (after[1] && !ROLE_WORD.test(after[1]) ? after[1] : null), source: board.source, url: board.search(encodeURIComponent(`${title}${company ? ` ${company}` : ""}`)), tracked: href });
    if (out.length >= max) break;
  }
  return out;
}

const boardHost = (u: URL): boolean => u.protocol === "https:" && TRACKED.some((t) => t.domain.test(u.hostname));

/** Follows a board's own redirect to the posting's address. Only ever contacts the board itself, reads no page, sends nothing. */
export async function resolveTracked(link: string, take: () => void, fetchFn: typeof fetch): Promise<string | null> {
  try {
    let u = new URL(link);
    for (let hop = 0; hop < 2 && boardHost(u); hop++) {
      take();
      const r = await fetchFn(u.href, { redirect: "manual", signal: AbortSignal.timeout(4000) });
      await r.body?.cancel();
      const to = r.headers.get("Location");
      if (r.status < 300 || r.status >= 400 || !to) return null;
      u = new URL(to, u);
      const posting = matchBoard(u.href);
      if (posting) return posting.url;
    }
  } catch { /* the search address stays */ }
  return null;
}
