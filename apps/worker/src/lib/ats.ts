// Public job feeds (R7a, idea from the Fresh72 skill). Greenhouse, Lever and Ashby publish every company's open roles as JSON,
// without login, for anyone to list. Pure functions only: the Worker and the browser share them.

export type Ats = "greenhouse" | "lever" | "ashby" | "workable" | "smartrecruiters" | "workday";
/** Probed by guessing the company's name. Workable and SmartRecruiters are only used once a careers page names them. */
export const ATS_LIST: readonly Ats[] = ["greenhouse", "lever", "ashby"];
export const ATS_ALL: readonly Ats[] = ["greenhouse", "lever", "ashby", "workable", "smartrecruiters", "workday"];

// ---------------------------------------------------------------- Workday
// A Workday careers site loads its jobs from its own public JSON endpoint (no login). GRU reads that, server-side only
// (Workday does not allow browser requests). The slug is "host/site", e.g. "westpacnz.wd105.myworkdayjobs.com/Westpac_Careers".
export function workdayParts(slug: string): { host: string; tenant: string; site: string } | null {
  const m = /^([a-z0-9-]+)\.(wd\d+)\.myworkday(?:jobs|site)\.com\/([^/?#]+)$/i.exec(slug);
  return m ? { host: slug.split("/")[0] as string, tenant: (m[1] as string).toLowerCase(), site: m[3] as string } : null;
}
export function workdayListUrl(slug: string): string | null {
  const p = workdayParts(slug);
  return p ? `https://${p.host}/wday/cxs/${p.tenant}/${p.site}/jobs` : null;
}
export function workdayJobUrl(slug: string, externalPath: string): string | null {
  const p = workdayParts(slug);
  return p ? `https://${p.host}/wday/cxs/${p.tenant}/${p.site}${externalPath}` : null;
}
/** Global employers list thousands of roles: search them for "New Zealand"; NZ employers are read in full (newest first). */
export const WORKDAY_GLOBAL = 100;
export const workdayBody = (global: boolean): string => JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: global ? "New Zealand" : "" });

/** "Posted Today" / "Posted Yesterday" / "Posted 3 Days Ago" / "Posted 30+ Days Ago" -> an approximate time. */
export function workdayPosted(text: string, now: number): number | null {
  const t = text.toLowerCase();
  if (t.includes("today")) return now;
  if (t.includes("yesterday")) return now - 86400;
  const m = /(\d+)\+?\s*days? ago/.exec(t);
  return m ? now - Number(m[1]) * 86400 - (t.includes("+") ? 86400 : 0) : null;
}

export function parseWorkday(data: unknown, slug: string, now: number): Posting[] {
  const p = workdayParts(slug);
  if (!p) return [];
  const rows = ((data as { jobPostings?: unknown[] })?.jobPostings ?? []) as Record<string, unknown>[];
  return rows.map((j) => {
    const path = str(j.externalPath);
    const loc = str(j.locationsText);
    // "2 Locations" or nothing: the employer is NZ-based (or was searched for NZ), so the role is in New Zealand.
    // No location or "2 Locations": an NZ employer's role, or one a global employer listed for a "New Zealand" search.
    const location = !loc || /^\d+ locations?$/i.test(loc) ? "New Zealand" : loc;
    return { id: path, title: str(j.title).trim(), location, url: `https://${p.host}/${p.site}${path}`, posted_at: workdayPosted(str(j.postedOn), now), description: null, employment_type: null };
  }).filter((x) => x.id && x.title);
}

/** Feeds bigger than this are not downloaded by the Worker (free plan: 10 ms CPU). The app sweeps them in the browser. */
export const WORKER_MAX_FEED_BYTES = 900_000;
export const MAX_DESCRIPTION = 12_000;

export function feedUrl(ats: Ats, slug: string): string {
  const s = encodeURIComponent(slug);
  return ats === "greenhouse" ? `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`
    : ats === "lever" ? `https://api.lever.co/v0/postings/${s}?mode=json`
    : ats === "workable" ? `https://apply.workable.com/api/v1/widget/accounts/${s}`
    : ats === "smartrecruiters" ? `https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=100`
    : `https://api.ashbyhq.com/posting-api/job-board/${s}`;
}

export const greenhouseJobUrl = (slug: string, id: string): string => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs/${encodeURIComponent(id)}`;

/** A careers link Ani pastes, e.g. jobs.lever.co/acme or boards.greenhouse.io/acme, names the feed directly. */
export function detectFromUrl(url: string): { ats: Ats; slug: string } | null {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const first = u.pathname.split("/").filter(Boolean)[0] ?? "";
  const slug = decodeURIComponent(first).toLowerCase();
  if (!/myworkday(?:jobs|site)\.com$/.test(host) && !/^[a-z0-9][a-z0-9._-]{0,80}$/.test(slug)) {
    const gh = u.searchParams.get("for");
    return host.endsWith("greenhouse.io") && gh ? { ats: "greenhouse", slug: gh.toLowerCase() } : null;
  }
  if (host === "jobs.lever.co" || host === "api.lever.co") return { ats: "lever", slug: host === "api.lever.co" ? (u.pathname.split("/")[3] ?? slug) : slug };
  if (host === "jobs.ashbyhq.com") return { ats: "ashby", slug };
  if (/^[a-z0-9-]+\.wd\d+\.myworkday(?:jobs|site)\.com$/.test(host)) {
    const site = u.pathname.split("/").filter(Boolean).find((seg) => !/^[a-z]{2}-[A-Z]{2}$/.test(seg) && seg !== "wday");
    return site ? { ats: "workday", slug: `${host}/${site}` } : null;
  }
  if (host === "apply.workable.com" && slug !== "j" && slug !== "api") return { ats: "workable", slug };
  if ((host === "careers.smartrecruiters.com" || host === "jobs.smartrecruiters.com") && slug) return { ats: "smartrecruiters", slug: decodeURIComponent(u.pathname.split("/").filter(Boolean)[0] ?? "") };
  if (host.endsWith("greenhouse.io")) {
    if (host === "boards-api.greenhouse.io") return { ats: "greenhouse", slug: (u.pathname.split("/")[3] ?? "").toLowerCase() };
    if (slug === "embed") { const f = u.searchParams.get("for"); return f ? { ats: "greenhouse", slug: f.toLowerCase() } : null; }
    return { ats: "greenhouse", slug };
  }
  return null;
}

/** Likely feed names for a company: "Fisher & Paykel Healthcare" -> fisherpaykelhealthcare, fisher-paykel-healthcare, fisherpaykel. */
export function slugCandidates(name: string): string[] {
  const words = name.toLowerCase().replace(/&/g, " ").replace(/\b(ltd|limited|inc|nz|new zealand|group|co|corp|corporation|the)\b/g, " ")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s-]/g, " ").split(/[\s-]+/).filter(Boolean);
  if (words.length === 0) return [];
  const out = [words.join(""), words.join("-"), words.length > 2 ? words.slice(0, 2).join("") : ""];
  return [...new Set(out.filter((s) => s.length >= 2 && s.length <= 60))];
}

export interface Posting { id: string; title: string; location: string; url: string; posted_at: number | null; description: string | null; employment_type: string | null }

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const toSec = (v: unknown): number | null => {
  if (typeof v === "number") return Math.floor(v > 1e12 ? v / 1000 : v);
  if (typeof v === "string" && v) { const t = Date.parse(v); return Number.isNaN(t) ? null : Math.floor(t / 1000); }
  return null;
};

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "-", mdash: "-", hellip: "..." };
export function plainText(htmlish: string): string {
  const once = (s: string) => s.replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENT[n.toLowerCase()] ?? m);
  const decoded = /&lt;[a-z/]/i.test(htmlish) ? once(htmlish) : htmlish; // Greenhouse sends escaped HTML
  return once(decoded.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6]|li)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " "))
    .replace(/[ \t\r\f\v\u00a0]+/g, " ").replace(/\n\s*/g, "\n").trim().slice(0, MAX_DESCRIPTION);
}

/** Every posting on a feed (not filtered). Bad shapes give an empty list, never an exception. */
export function parseFeed(ats: Ats, data: unknown): Posting[] {
  const out: Posting[] = [];
  if (ats === "greenhouse") {
    for (const j of ((data as { jobs?: unknown[] })?.jobs ?? []) as Record<string, unknown>[]) {
      const loc = (j.location as { name?: unknown } | undefined)?.name;
      out.push({ id: str(j.id), title: str(j.title).trim(), location: str(loc), url: str(j.absolute_url), posted_at: toSec(j.first_published) ?? toSec(j.updated_at), description: typeof j.content === "string" ? plainText(j.content) : null, employment_type: null });
    }
  } else if (ats === "lever") {
    for (const j of (Array.isArray(data) ? data : []) as Record<string, unknown>[]) {
      const cat = (j.categories ?? {}) as Record<string, unknown>;
      const lists = (Array.isArray(j.lists) ? j.lists : []) as { text?: unknown; content?: unknown }[];
      const desc = [str(j.descriptionPlain), ...lists.map((l) => `${str(l.text)}\n${plainText(str(l.content))}`), str(j.additionalPlain)].filter(Boolean).join("\n\n");
      out.push({ id: str(j.id), title: str(j.text).trim(), location: [str(cat.location), ...(Array.isArray(cat.allLocations) ? cat.allLocations.map(str) : [])].filter(Boolean).join(" / "), url: str(j.hostedUrl), posted_at: toSec(j.createdAt), description: desc ? desc.slice(0, MAX_DESCRIPTION) : null, employment_type: str(cat.commitment) || null });
    }
  } else if (ats === "workable") {
    for (const j of ((data as { jobs?: unknown[] })?.jobs ?? []) as Record<string, unknown>[]) {
      const loc = [str(j.city), str(j.state), str(j.country), String(j.telecommuting) === "true" ? "Remote" : ""].filter(Boolean).join(", ");
      out.push({ id: str(j.shortcode), title: str(j.title).trim(), location: loc, url: str(j.url), posted_at: toSec(j.published_on) ?? toSec(j.created_at), description: null, employment_type: str(j.employment_type) || null });
    }
  } else if (ats === "smartrecruiters") {
    for (const j of ((data as { content?: unknown[] })?.content ?? []) as Record<string, unknown>[]) {
      const l = (j.location ?? {}) as Record<string, unknown>;
      const co = ((j.company ?? {}) as Record<string, unknown>).identifier;
      const country = str(l.country).toLowerCase() === "nz" ? "New Zealand" : str(l.country).toUpperCase();
      const loc = [str(l.city), str(l.region), country, l.remote === true ? "Remote" : ""].filter(Boolean).join(", ");
      out.push({ id: str(j.id), title: str(j.name).trim(), location: loc, url: `https://jobs.smartrecruiters.com/${encodeURIComponent(str(co))}/${encodeURIComponent(str(j.id))}`, posted_at: toSec(j.releasedDate), description: null, employment_type: str(((j.typeOfEmployment ?? {}) as Record<string, unknown>).label) || null });
    }
  } else {
    for (const j of ((data as { jobs?: unknown[] })?.jobs ?? []) as Record<string, unknown>[]) {
      if (j.isListed === false) continue;
      const sec = (Array.isArray(j.secondaryLocations) ? j.secondaryLocations : []) as { location?: unknown }[];
      const loc = [str(j.location), ...sec.map((s) => str(s.location)), j.isRemote === true ? "Remote" : ""].filter(Boolean).join(" / ");
      const d = str(j.descriptionPlain) || (typeof j.descriptionHtml === "string" ? plainText(j.descriptionHtml) : "");
      out.push({ id: str(j.id), title: str(j.title).trim(), location: loc, url: str(j.jobUrl), posted_at: toSec(j.publishedAt), description: d ? d.slice(0, MAX_DESCRIPTION) : null, employment_type: str(j.employmentType) || null });
    }
  }
  return out.filter((p) => p.id && p.title && /^https:\/\//.test(p.url));
}

// ------------------------------------------------------------------ what counts as a fit for Ani's search
export interface SearchRules { titles: string[]; exclude: string[]; locations: string[]; fresh_days: number }
export const DEFAULT_RULES: SearchRules = {
  titles: ["engineer", "developer", "software", "data", "analyst", "machine learning", "ml", "ai", "scientist", "devops", "platform", "backend", "frontend", "full stack", "cloud", "graduate", "intern", "junior", "automation", "qa", "test", "product manager", "product analyst", "apm"],
  exclude: ["senior", "sr", "lead", "principal", "staff", "manager", "director", "head of", "vp", "architect", "chief"],
  locations: ["new zealand", "nz", "auckland", "wellington", "christchurch", "hamilton", "dunedin", "tauranga", "palmerston north", "nelson", "queenstown", "napier", "apac", "asia pacific", "anz", "oceania", "worldwide", "anywhere"],
  fresh_days: 7,
};

const word = (t: string) => new RegExp(`(?<![a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "i");
const NOT_NZ_REMOTE = /\b(us|u\.s\.|usa|united states|canada|uk|united kingdom|europe|emea|eu|americas|north america|latam|india|germany|france|spain|poland|brazil|mexico|est|pst|cet)\b/i;

export function locationFits(location: string, rules: SearchRules = DEFAULT_RULES): boolean {
  const l = location.toLowerCase();
  if (rules.locations.some((x) => word(x).test(l))) return true;
  // "Remote" with no other region named is worth a look; "Remote - US" is not.
  return /\bremote\b/i.test(l) && !NOT_NZ_REMOTE.test(l.replace(/\bremote\b/gi, ""));
}

/** Junior product roles: "Associate / Junior / Graduate Product Manager" and "APM" are entry level despite the word "manager". */
export const JUNIOR_PM = /\b(?:associate|junior|jr|graduate|grad|entry[- ]level|intern|trainee)\b[^|,]*\bproduct manager\b|\bproduct manager\b[^|,]*\b(?:intern|graduate|junior|associate)\b|\bapm\b/i;

export function titleFits(title: string, rules: SearchRules = DEFAULT_RULES): boolean {
  const t = title.toLowerCase();
  const pm = JUNIOR_PM.test(t);
  if (rules.exclude.some((x) => word(x).test(t) && !(pm && x === "manager"))) return false;
  if (!pm && /\bproduct manager\b/.test(t)) return false; // a plain or senior Product Manager is not an entry-level role
  return rules.titles.length === 0 || rules.titles.some((x) => word(x).test(t));
}

export function keep(p: Posting, now: number, rules: SearchRules = DEFAULT_RULES): boolean {
  if (!titleFits(p.title, rules) || !locationFits(p.location, rules)) return false;
  return p.posted_at === null || p.posted_at >= now - rules.fresh_days * 86400;
}

/** "What they do" from a company homepage: its own meta description, no AI. */
export function aboutFromHtml(html: string): string | null {
  const head = html.slice(0, 80_000);
  const meta = (name: string) => new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']{20,400})["']|<meta[^>]+content=["']([^"']{20,400})["'][^>]*(?:name|property)=["']${name}["']`, "i").exec(head);
  const m = meta("description") ?? meta("og:description") ?? meta("twitter:description");
  const text = m ? (m[1] ?? m[2] ?? "") : "";
  return text ? plainText(text).slice(0, 300) : null;
}
