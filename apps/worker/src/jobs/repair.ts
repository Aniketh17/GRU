// One-time repair (R7f): LinkedIn alerts were stored with the location in the company ("ZURU &middot; Auckland (On-site)") and
// names like "Forsyth Barr Limited via SEEK". That broke "already applied" matching and the job-feed lookups. Runs once.
import type { Db } from "../db/client.ts";
import { cleanCompany, normalizeName } from "../domain/normalize.ts";
import { log } from "../log/index.ts";

const MESSY = "(company LIKE '%middot%' OR company LIKE '%·%' OR company LIKE '% via %' OR company LIKE '%&amp;%')";

export async function repairNames(db: Db): Promise<void> {
  const flag = await db.first<{ v: string }>("SELECT v FROM kv WHERE k = 'repair:names:v1'");
  if (flag) return;
  const [jobs, apps, cos] = await Promise.all([
    db.all<{ id: number; company: string; location: string | null; title: string }>(`SELECT id, company, location, title FROM jobs WHERE ${MESSY} OR title LIKE '%middot%' LIMIT 600`),
    db.all<{ id: number; company: string }>(`SELECT id, company FROM applications WHERE ${MESSY} LIMIT 300`),
    db.all<{ id: number; name: string; feed_status: string }>("SELECT id, name, feed_status FROM net_companies WHERE name LIKE '%middot%' OR name LIKE '%·%' OR name LIKE '% via %' OR name LIKE '%&amp;%' LIMIT 300"),
  ]);
  const stmts = [];
  for (const j of jobs) {
    const raw = (j.company ?? "").replace(/&amp;/g, "&");
    const company = cleanCompany(raw);
    const rest = raw.split(/\s*(?:&middot;|·)\s*/).slice(1).join(", ").trim();
    const title = j.title.split(/\s*(?:&middot;|·)\s*/)[0]!.trim();
    stmts.push(db.stmt("UPDATE jobs SET company = ?, company_norm = ?, location = COALESCE(location, ?), title = ? WHERE id = ?", company || null, company ? normalizeName(company) : null, rest || null, title || j.title, j.id));
  }
  for (const a of apps) { const c = cleanCompany(a.company); if (c) stmts.push(db.stmt("UPDATE applications SET company = ?, company_norm = ? WHERE id = ?", c, normalizeName(c), a.id)); }
  // Network companies: fix the name; if the clean name already exists, drop the messy duplicate. Re-check where they hire.
  const existing = new Set((await db.all<{ name_norm: string }>("SELECT name_norm FROM net_companies")).map((r) => r.name_norm));
  for (const c of cos) {
    const name = cleanCompany(c.name);
    const norm = normalizeName(name);
    if (!name || existing.has(norm)) { stmts.push(db.stmt("DELETE FROM net_companies WHERE id = ? AND NOT EXISTS (SELECT 1 FROM net_people WHERE company_id = ?)", c.id, c.id)); continue; }
    existing.add(norm);
    stmts.push(db.stmt("UPDATE net_companies SET name = ?, name_norm = ?, feed_status = CASE WHEN feed_status IN ('found','big') THEN feed_status ELSE 'unknown' END, ats = CASE WHEN feed_status IN ('found','big') THEN ats ELSE NULL END, ats_slug = CASE WHEN feed_status IN ('found','big') THEN ats_slug ELSE NULL END WHERE id = ?", name, norm, c.id));
  }
  stmts.push(db.stmt("INSERT INTO kv (k, v) VALUES ('repair:names:v1', '1') ON CONFLICT(k) DO NOTHING"));
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  // "Already applied" is judged again with the clean names on the next list view (refreshDedupe).
  log("repair_names", { jobs: jobs.length, apps: apps.length, companies: cos.length });
}
