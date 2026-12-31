// What Muse found, shown where it is useful (D-079). GRU stays the one voice: Muse is named only as the source of a detail.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, api, type MuseTask } from "../lib/api.ts";
import { formatAgo, formatWhen } from "../lib/format.ts";
import { GlassesIcon, OutIcon } from "./Icons.tsx";
import { useToast } from "./Toast.tsx";
import { Button, Card, TextArea, btnClass, cx } from "./ui.tsx";

export const FORMAT_LABEL: Record<string, string> = { video: "video call", phone: "phone call", onsite: "at their office", assessment: "assessment" };
export const useMuse = () => useQuery({ queryKey: ["muse"], queryFn: api.muse, staleTime: 60_000 });

/** Everything on screen that a confirmed finding can change. */
export function useMuseRefresh() {
  const qc = useQueryClient();
  return () => { for (const k of ["muse", "museResults", "review", "applications", "application", "timeline", "interviews", "summary", "brief", "calendar", "agenda", "events"]) void qc.invalidateQueries({ queryKey: [k] }); };
}

export const TASK_TITLE: Record<MuseTask["kind"], (t: MuseTask) => string> = {
  reply_check: (t) => `Has ${t.company} replied?`,
  interview_details: (t) => `Interview details from ${t.company}`,
  interview_prep: (t) => `Prep for ${t.company}`,
  job_text: (t) => `Full job ad from ${t.company}`,
  company_research: (t) => `About ${t.company}`,
};
export function taskOutcome(t: MuseTask): string {
  const r = t.result;
  if (t.status === "none") return "Looked, found nothing";
  if (t.kind === "reply_check") return r?.reply ? "Found a reply" : t.status === "used" ? "You followed up" : "No reply yet";
  if (t.kind === "interview_details") return t.status === "used" ? "Time confirmed" : "Found the details";
  if (t.kind === "job_text") return "Read on the company’s own site";
  return r?.points?.length ? `${r.points.length} things worth knowing` : "Ready to read";
}

/** A polite follow-up, written and waiting. Ani sends it; GRU never does. */
export function FollowUpDraft({ task, onDone, bare }: { task: MuseTask; onDone?: () => void; bare?: boolean }) {
  const toast = useToast();
  const refresh = useMuseRefresh();
  const [text, setText] = useState(task.result?.draft ?? "");
  const act = useMutation({
    mutationFn: (action: "sent" | "dismiss") => api.museTask(task.id, { action }),
    onSuccess: (_r, action) => { refresh(); toast({ text: action === "sent" ? "Noted. GRU will watch for a reply." : "Okay, not this time" }); onDone?.(); },
    onError: () => toast({ text: "Couldn’t save that. Try again." }),
  });
  const copy = () => void navigator.clipboard?.writeText(text).then(() => toast({ text: "Copied. Paste it into your email and send it yourself." })).catch(() => toast({ text: "Couldn’t copy" }));
  return (
    <div className="flex flex-col gap-4">
      {!bare && <h3 className="h-sec m-0">A follow-up to {task.company}</h3>}
      <p className="m-0 text-muted">No reply in your inbox yet, so here’s a short note. Change anything you like.</p>
      <TextArea label="Your message" rows={8} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex flex-wrap gap-3">
        <Button variant="primary" onClick={copy}>Copy message</Button>
        <Button disabled={act.isPending} onClick={() => act.mutate("sent")}>I sent it</Button>
        <Button variant="quiet" disabled={act.isPending} onClick={() => act.mutate("dismiss")}>Not now</Button>
      </div>
      <p className="m-0 text-muted">GRU never sends email for you.</p>
    </div>
  );
}

/** Several interview times were offered: Ani picks one, and it goes in the calendar. */
export function PickTime({ task, onDone }: { task: MuseTask; onDone?: () => void }) {
  const toast = useToast();
  const refresh = useMuseRefresh();
  const times = task.result?.times ?? [];
  const [at, setAt] = useState<number | null>(times.length === 1 ? (times[0] ?? null) : null);
  const act = useMutation({
    mutationFn: () => (at ? api.museTask(task.id, { action: "pick", start: at }) : Promise.reject(new Error("no time"))),
    onSuccess: () => { refresh(); toast({ text: "In your calendar. GRU will remind you a day and two hours before." }); onDone?.(); },
    onError: () => toast({ text: "Couldn’t save that. Try again." }),
  });
  const drop = useMutation({ mutationFn: () => api.museTask(task.id, { action: "dismiss" }), onSuccess: () => { refresh(); onDone?.(); } });
  const r = task.result;
  return (
    <div className="flex flex-col gap-5">
      <div role="radiogroup" aria-label="Interview time" className="flex flex-wrap gap-3">
        {times.map((t) => <button key={t} type="button" role="radio" aria-checked={at === t} onClick={() => setAt(t)} className={cx(btnClass(at === t ? "primary" : "secondary"), "capitalize")}>{formatWhen(t)}</button>)}
      </div>
      <Facts rows={[["How", r?.format ? (FORMAT_LABEL[r.format] ?? r.format) : null], ["With", r?.people ?? null], ["Link", r?.link ?? null]]} />
      <div className="flex flex-wrap gap-3">
        <Button variant="primary" disabled={!at || act.isPending} onClick={() => act.mutate()}>Confirm this time</Button>
        <Button variant="quiet" disabled={drop.isPending} onClick={() => drop.mutate()}>None of these</Button>
      </div>
      <p className="m-0 text-muted">Confirming only updates GRU. Reply to {task.company} yourself.</p>
    </div>
  );
}

/** The filled-in details of a suggestion, read at a glance before the one tap that saves them all. */
export function Facts({ rows }: { rows: [string, string | null][] }) {
  const shown = rows.filter((r): r is [string, string] => Boolean(r[1]));
  if (!shown.length) return null;
  return (
    <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5">
      {shown.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="m-0 font-semibold break-words">{/^https:\/\//.test(v) ? <a href={v} target="_blank" rel="noopener noreferrer" className="lnk break-all">{v.replace(/^https:\/\//, "").slice(0, 60)}</a> : v.replace(/^./, (c) => c.toUpperCase())}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Research and interview prep, as a readable note with its sources. */
export function ResearchNote({ task }: { task: MuseTask }) {
  const r = task.result;
  if (!r) return null;
  return (
    <div className="flex flex-col gap-4">
      {r.summary && <p className="m-0 max-w-[65ch] font-serif text-[18px] leading-[1.5]">{r.summary}</p>}
      <div className="grid gap-6 sm:grid-cols-2">
        {(r.points?.length ?? 0) > 0 && <div><h4 className="m-0 mb-2 text-[16px] font-semibold">Worth knowing</h4><ul className="m-0 flex list-disc flex-col gap-1.5 pl-5">{r.points?.map((p) => <li key={p}>{p}</li>)}</ul></div>}
        {(r.questions?.length ?? 0) > 0 && <div><h4 className="m-0 mb-2 text-[16px] font-semibold">Ask them</h4><ul className="m-0 flex list-disc flex-col gap-1.5 pl-5">{r.questions?.map((p) => <li key={p}>{p}</li>)}</ul></div>}
      </div>
      <p className="m-0 text-muted">
        Found by Muse {formatAgo(task.done_at)}{r.sources?.length ? ", from " : "."}
        {r.sources?.map((s, i) => <span key={s.url}>{i > 0 ? ", " : ""}<a href={s.url} target="_blank" rel="noopener noreferrer" className="lnk">{s.title}</a></span>)}{r.sources?.length ? "." : ""}
      </p>
    </div>
  );
}

/** On an application or a job: what Muse found for it, and "look into this company" when there is nothing yet. */
export function MuseFindings({ appId, jobId, company, role }: { appId?: number; jobId?: number; company: string | null; role: string | null }) {
  const toast = useToast();
  const qc = useQueryClient();
  const muse = useMuse();
  const q = useQuery({ queryKey: ["museResults", appId ?? 0, jobId ?? 0], queryFn: () => api.museResults(appId ? { app_id: appId } : { job_id: jobId ?? 0 }) });
  const ask = useMutation({
    mutationFn: () => api.museAsk(company ?? "", role),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["muse"] }); toast({ text: "On the list. The answer will show up here." }); },
    onError: (e) => toast({ text: e instanceof ApiError && e.code === "muse_not_connected" ? "Connect Muse in Settings first" : "Couldn’t add that. Try again." }),
  });
  const items = q.data?.items ?? [];
  const draft = appId ? items.find((t) => t.kind === "reply_check" && t.status === "ready" && t.result?.draft) : undefined;
  const pick = appId ? items.find((t) => t.kind === "interview_details" && t.status === "ready") : undefined;
  const notes = items.filter((t) => t.kind === "interview_prep" || t.kind === "company_research");
  const same = (t: MuseTask) => t.company.toLowerCase() === (company ?? "").toLowerCase();
  const pending = (muse.data?.waiting ?? []).some((t) => (t.kind === "company_research" || t.kind === "interview_prep") && same(t));
  if (!draft && !pick && notes.length === 0 && !(company && muse.data?.connected)) return null;
  return (
    <>
      {pick && <Card className="p-5 sm:p-6"><h2 className="h-sec m-0 mb-4">When suits you?</h2><PickTime task={pick} /></Card>}
      {draft && <Card className="p-5 sm:p-6"><FollowUpDraft task={draft} /></Card>}
      {notes.map((t) => <Card key={t.id} className="p-5 sm:p-6"><h2 className="h-sec m-0 mb-4">{t.kind === "interview_prep" ? `Getting ready for ${t.company}` : `About ${t.company}`}</h2><ResearchNote task={t} /></Card>)}
      {notes.length === 0 && company && muse.data?.connected && (
        <Card className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
          <div className="min-w-0 flex-[1_1_240px]">
            <h2 className="m-0 text-[16px] font-semibold">What does {company} do?</h2>
            <p className="m-0 text-muted">{pending ? "On the list. The answer will show up here." : "GRU can look it up: what they make, recent news, and good questions to ask."}</p>
          </div>
          {!pending && <Button disabled={ask.isPending} onClick={() => ask.mutate()}><GlassesIcon size={18} />Look into them</Button>}
        </Card>
      )}
    </>
  );
}

export function SourceLink({ url }: { url: string }) {
  let host = url;
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { /* shown as is */ }
  return <a href={url} target="_blank" rel="noopener noreferrer" className="lnk inline-flex items-center gap-1">{host}<OutIcon size={14} /></a>;
}
