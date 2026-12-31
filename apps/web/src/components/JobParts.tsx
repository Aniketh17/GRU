// What the Jobs list and a job's own page share: deciding on a job, and why it does or doesn't fit.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { ApiError, api, type Job, type JobDetail } from "../lib/api.ts";
import { formatShort, skillName } from "../lib/format.ts";
import { Modal } from "./Dialog.tsx";
import { CheckIcon } from "./Icons.tsx";
import { useToast } from "./Toast.tsx";
import { Button, VerdictPill, btnClass } from "./ui.tsx";

type Decision = "shortlist" | "save" | "dismiss" | "reopen";
interface Candidate { id: number; company: string; role: string | null }

export const jobFacts = (j: Job): string => [j.company, j.location, j.work_arrangement ? { remote: "remote", hybrid: "hybrid", onsite: "on-site" }[j.work_arrangement] ?? j.work_arrangement : null].filter(Boolean).join(", ") || "Company not given";
export const jobDates = (j: Job): string => [j.posted_at ? `Posted ${formatShort(j.posted_at)}` : `Found ${formatShort(j.first_seen_at)}`, j.closing_at ? `closes ${formatShort(j.closing_at)}` : null].filter(Boolean).join(", ");

export function useJobActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const [ambiguous, setAmbiguous] = useState<{ job: Job; candidates: Candidate[] } | null>(null);
  const refresh = () => { for (const k of ["job", "jobs", "brief", "jobInsights", "tailor"]) void qc.invalidateQueries({ queryKey: [k] }); };
  const decide = useMutation({
    mutationFn: (v: { id: number; d: Decision }) => api.jobDecision(v.id, v.d),
    onSuccess: (_r, v) => {
      refresh();
      toast({
        text: v.d === "dismiss" ? "Removed from your list" : v.d === "shortlist" ? "Shortlisted" : v.d === "reopen" ? "Back on your list" : "Saved",
        ...(v.d === "dismiss" ? { action: { label: "Undo", run: () => decide.mutate({ id: v.id, d: "reopen" }) } } : {}),
      });
    },
    onError: () => toast({ text: "Couldn’t save that. Try again." }),
  });
  const applied = async (job: Job, opts: { link_application_id?: number; create_new?: boolean } = {}) => {
    try {
      const r = await api.markApplied(job.id, opts);
      setAmbiguous(null);
      refresh();
      for (const k of ["applications", "summary"]) void qc.invalidateQueries({ queryKey: [k] });
      toast({ text: "Marked as applied" });
      nav(`/applications/${r.app_id}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === "ambiguous") setAmbiguous({ job, candidates: (e.data.candidates as Candidate[]) ?? [] });
      else toast({ text: "Couldn’t mark as applied" });
    }
  };
  const dialog = ambiguous && (
    <Modal open onClose={() => setAmbiguous(null)} title="Is this one you already have?">
      <p className="m-0 text-ink-2">You already track applications at {ambiguous.job.company}. Link this job to one of them, or start a new one.</p>
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {ambiguous.candidates.map((c) => <li key={c.id}><Button className="w-full !justify-start" onClick={() => void applied(ambiguous.job, { link_application_id: c.id })}><span className="truncate">{c.role ?? "Role not set"}</span></Button></li>)}
      </ul>
      <Button variant="primary" onClick={() => void applied(ambiguous.job, { create_new: true })}>Create a new application</Button>
    </Modal>
  );
  return { decide, applied, refresh, dialog };
}

export function JobButtons({ job, actions }: { job: Job; actions: ReturnType<typeof useJobActions> }) {
  if (job.status === "applied") return job.dedupe?.app_id ? <div><Link to={`/applications/${job.dedupe.app_id}?status=all`} className={btnClass("primary")}>View application</Link></div> : null;
  const { decide, applied } = actions;
  return (
    <div className="flex flex-wrap gap-3">
      {job.url && <a href={job.url} target="_blank" rel="noopener noreferrer" className={btnClass("primary")}>Apply on their site</a>}
      <Button onClick={() => void applied(job)}>I applied</Button>
      {job.status !== "shortlisted" && <Button disabled={decide.isPending} onClick={() => decide.mutate({ id: job.id, d: "shortlist" })}>Shortlist</Button>}
      {job.status === "dismissed"
        ? <Button variant="quiet" disabled={decide.isPending} onClick={() => decide.mutate({ id: job.id, d: "reopen" })}>Put it back</Button>
        : <Button variant="quiet" disabled={decide.isPending} onClick={() => decide.mutate({ id: job.id, d: "dismiss" })}>Not interested</Button>}
    </div>
  );
}

const Tick = ({ ok }: { ok: boolean }) => <span aria-hidden="true" className={ok ? "mt-1 text-green-text" : "mt-[11px] h-0.5 w-3.5 flex-none rounded-full bg-amber"}>{ok && <CheckIcon size={15} />}</span>;
function List({ title, items, ok }: { title: string; items: { text: string; note?: ReactNode }[]; ok: boolean }) {
  if (!items.length) return null;
  return (
    <div>
      <h3 className="h-sec m-0 mb-3">{title}</h3>
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {items.map((x) => <li key={x.text} className="flex gap-3"><Tick ok={ok} /><span className="min-w-0"><span className="font-medium">{x.text}</span>{x.note && <span className="block text-muted">{x.note}</span>}</span></li>)}
      </ul>
    </div>
  );
}

/** What fits and what's missing, with the resume line that proves each point. */
export function FitLists({ j, limit }: { j: JobDetail; limit?: number }) {
  const m = j.match;
  if (!m) return <p className="m-0 text-muted">Not scored yet. <Link to="/settings#s-resume" className="lnk">Add your resume in Settings</Link> to see how well this job fits.</p>;
  const must = m.verdict?.must ?? [];
  const quote = (p: string | null | undefined) => (p ? <>Your resume: “{p.replace(/\s+/g, " ").trim()}”</> : undefined);
  const fits = must.length ? must.filter((x) => x.status === "meets").map((x) => ({ text: x.text, note: quote(x.proof) })) : (m.evidence?.matched ?? []).map((x) => ({ text: skillName(x.skill), note: quote(x.evidence) }));
  const missing = must.length ? must.filter((x) => x.status !== "meets").map((x) => ({ text: x.text, note: x.status === "partly" ? "You partly have this" : x.status === "check" ? "Check this yourself" : undefined })) : m.gaps.map((g) => ({ text: skillName(g) }));
  const cut = <T,>(a: T[]) => (limit ? a.slice(0, limit) : a);
  return (
    <div className="grid gap-8 md:grid-cols-2">
      <List title="What fits" ok items={cut(fits)} />
      <List title="What’s missing" ok={false} items={cut(missing)} />
    </div>
  );
}

/** "Skip: asks for 10+ years" reads as "Asks for 10+ years" next to the verdict itself. */
export const verdictReason = (r: string): string => r.replace(/^(Apply|Stretch|Skip): /, "").replace(/^./, (c) => c.toUpperCase());

export function VerdictLine({ j }: { j: Job }) {
  if (!j.verdict_reason) return null;
  return <p className="m-0 max-w-[65ch] text-[16px]"><VerdictPill verdict={j.verdict} /> <span className="ml-1.5">{verdictReason(j.verdict_reason)}</span></p>;
}
