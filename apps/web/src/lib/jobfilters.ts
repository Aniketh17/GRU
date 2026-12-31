// The choices above the job lists. The server does the filtering, so they cover every job, not only the ones on screen.
export interface JobFilters { sort: string; min: string; days: string; place: string; source: string; work: string; q: string }
export const NO_FILTERS: JobFilters = { sort: "score", min: "", days: "", place: "", source: "", work: "", q: "" };

type Choice = readonly [value: string, label: string];
export const SORTS: readonly Choice[] = [["score", "Highest score first"], ["newest", "Newest first"], ["closing", "Closing soonest"]];
export const FILTERS: readonly { key: "min" | "days" | "place" | "source" | "work"; label: string; options: readonly Choice[] }[] = [
  { key: "min", label: "Score", options: [["", "Any good score"], ["70", "70 and up"], ["75", "75 and up"], ["80", "80 and up"], ["90", "90 and up"]] },
  { key: "days", label: "Posted", options: [["", "Posted any time"], ["1", "Last 24 hours"], ["3", "Last 3 days"], ["7", "Last 7 days"], ["14", "Last 2 weeks"], ["30", "Last 30 days"]] },
  { key: "place", label: "Location", options: [["", "Anywhere"], ["auckland", "Auckland"], ["wellington", "Wellington"], ["christchurch", "Christchurch"], ["waikato", "Hamilton and Waikato"], ["bop", "Bay of Plenty"], ["otago", "Dunedin and Otago"]] },
  { key: "work", label: "Where you work", options: [["", "Office or remote"], ["remote", "Remote"], ["hybrid", "Hybrid"], ["onsite", "On-site"]] },
  { key: "source", label: "Found on", options: [["", "Every source"], ["linkedin", "LinkedIn"], ["indeed", "Indeed"], ["seek", "Seek"], ["trademe", "Trade Me"], ["company", "Company websites"]] },
];

/** Only what differs from the default, so the plain list keeps one cache entry. */
export function filterQuery(f: JobFilters): string {
  const p = new URLSearchParams();
  for (const k of Object.keys(NO_FILTERS) as (keyof JobFilters)[]) { const v = f[k].trim(); if (v && v !== NO_FILTERS[k]) p.set(k, v); }
  return p.toString();
}
export const activeFilters = (f: JobFilters): number => FILTERS.filter((x) => f[x.key]).length + (f.q.trim() ? 1 : 0);

/** Kept until the tab closes: opening a job on a phone and coming back must not lose them. */
export function loadFilters(key: string): JobFilters {
  try {
    const v = JSON.parse(sessionStorage.getItem(key) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries((Object.keys(NO_FILTERS) as (keyof JobFilters)[]).map((k) => [k, typeof v[k] === "string" ? v[k] : NO_FILTERS[k]])) as unknown as JobFilters;
  } catch { return NO_FILTERS; }
}
export function saveFilters(key: string, f: JobFilters): void {
  try { sessionStorage.setItem(key, JSON.stringify(f)); } catch { /* private mode: they just reset */ }
}
