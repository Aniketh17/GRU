// Morning pre-write (R7d): tailored bullets for the best jobs in Apply today are ready before Ani opens them, so the Tailor tab
// needs no tap. One job per cron run, at most 10 a day, only for jobs with a real posting and no current kit. Never throws.
import type { Db } from "../db/client.ts";
import type { Env } from "../env.ts";
import { decText } from "../lib/enc.ts";
import { aucklandDate } from "../lib/timezone.ts";
import { log } from "../log/index.ts";
import { activeResume } from "../routes/jobs.ts";
import { getSettings } from "../routes/settings.ts";
import { generateKit } from "../routes/tailor.ts";
import { analyse } from "../../../web/src/lib/tailor.ts";

export const AUTO_KITS_PER_DAY = 10;

export async function autoKits(env: Env, db: Db, now: number, reserve = 2): Promise<void> {
  try {
    if (!env.AI || db.budget.remaining < reserve + 8) return;
    const key = `autokits:${aucklandDate(now)}`;
    const done = Number((await db.first<{ v: string }>("SELECT v FROM kv WHERE k = ?", key))?.v ?? "0");
    if (done >= AUTO_KITS_PER_DAY) return;
    const resume = await activeResume(env, db);
    if (!resume) return;
    const threshold = (await getSettings(db)).shortlist_threshold;
    const job = await db.first<{ id: number; title: string; description_enc: string }>(
      `SELECT j.id, j.title, j.description_enc FROM jobs j JOIN job_matches m ON m.job_id = j.id AND m.resume_profile_id = ?
       WHERE j.status IN ('new','shortlisted','saved') AND j.dedupe_status IN ('none','not_same') AND j.description_enc IS NOT NULL
         AND m.score >= ? AND COALESCE(m.verdict, '') != 'skip'
         AND NOT EXISTS (SELECT 1 FROM job_kits k WHERE k.job_id = j.id AND k.resume_profile_id = ? AND k.kit_enc != '')
       ORDER BY COALESCE(m.verdict_rank, 1), m.score DESC LIMIT 1`, resume.id, threshold, resume.id);
    if (!job) return;
    const description = await decText(env, "jobs", "description_enc", job.id, job.description_enc);
    if (!description || description.length < 200) return;
    const a = analyse(resume.text, description, job.title);
    if (a.targets.length === 0) return;
    db.budget.take(); // the model call counts like an outside request
    const r = await generateKit(env, db, job.id, a.keywords.map((k) => k.keyword), a.targets, now);
    await db.run("INSERT INTO kv (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v", key, String(done + 1));
    if (!("kit" in r)) log("autokit_skipped", { error: r.error });
  } catch (e) {
    log("autokit_failed", { error: e instanceof Error ? e.name : "unknown" });
  }
}
