// Proof of work (R7e): instead of only a CV, show a small piece of real work. For developers, an open "good first issue" in the
// company's public GitHub code; for everyone, one small thing made for this company. Looked up from the browser (GitHub's public
// API allows it and limits by the viewer's own address), and remembered on this device.
import { slugCandidates } from "../../../worker/src/lib/ats.ts";

export interface Issue { title: string; url: string; repo: string; comments: number }
export interface ProofInfo { org: string | null; issues: Issue[]; repos: { name: string; url: string; description: string | null }[] }

const cacheKey = (company: string) => `gru.proof.${company.toLowerCase()}`;
const GH = "https://api.github.com";

async function gh<T>(path: string): Promise<T | null> {
  const r = await fetch(`${GH}${path}`, { headers: { Accept: "application/vnd.github+json" } });
  return r.ok ? ((await r.json()) as T) : null;
}

/** Finds the company's GitHub organisation (or uses the one Ani typed), then its beginner-friendly open issues and active repos. */
export async function lookupProof(company: string, orgOverride?: string): Promise<ProofInfo> {
  if (!orgOverride) {
    try { const c = localStorage.getItem(cacheKey(company)); if (c) return JSON.parse(c) as ProofInfo; } catch { /* no cache */ }
  }
  let org: string | null = null;
  for (const slug of orgOverride ? [orgOverride.trim()] : slugCandidates(company)) {
    const o = await gh<{ login: string; public_repos: number }>(`/orgs/${encodeURIComponent(slug)}`);
    if (o && o.public_repos > 0) { org = o.login; break; }
  }
  const out: ProofInfo = { org, issues: [], repos: [] };
  if (org) {
    const q = encodeURIComponent(`org:${org} is:issue state:open label:"good first issue","help wanted","first-timers-only"`);
    const s = await gh<{ items: { title: string; html_url: string; repository_url: string; comments: number }[] }>(`/search/issues?q=${q}&sort=updated&per_page=6`);
    out.issues = (s?.items ?? []).map((i) => ({ title: i.title, url: i.html_url, repo: i.repository_url.split("/").pop() ?? "", comments: i.comments }));
    const repos = await gh<{ name: string; html_url: string; description: string | null; archived: boolean; fork: boolean }[]>(`/orgs/${encodeURIComponent(org)}/repos?sort=pushed&per_page=8`);
    out.repos = (repos ?? []).filter((r) => !r.archived && !r.fork).slice(0, 4).map((r) => ({ name: r.name, url: r.html_url, description: r.description }));
  }
  try { localStorage.setItem(cacheKey(company), JSON.stringify(out)); } catch { /* ignore */ }
  return out;
}

/** One small, real piece of work that fits the role, for when there is no code to contribute to (or as well as it). */
export function proofIdea(title: string, company: string | null): string {
  const co = company ?? "the company";
  const t = title.toLowerCase();
  if (/product/.test(t)) return `Write a one-page product teardown of ${co}: who it’s for, the top 3 user problems you see, one feature you’d ship next and how you’d measure it.`;
  if (/data|analyst|analytics|scientist|machine learning|\bml\b|\bai\b/.test(t)) return `Find a public dataset close to what ${co} does, answer one real question with it in a short notebook, and share the 3 charts that matter.`;
  if (/design|ux|ui/.test(t)) return `Redesign one screen of ${co}’s product or website and explain the problem it fixes in three sentences.`;
  return `Build a tiny working demo that touches ${co}’s product or public API (or fix a bug in their open-source code) and write a short README on what you did and why.`;
}
