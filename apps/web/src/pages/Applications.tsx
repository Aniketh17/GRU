// Applications: everything Ani has applied for, with what happened, interviews and private notes. The Jobs tabs live here too.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ApplicationForm } from "../components/ApplicationForm.tsx";
import { ConfirmDialog } from "../components/Dialog.tsx";
import { ChevronLeft, ListIcon, PlusIcon, SearchIcon } from "../components/Icons.tsx";
import { InterviewPanel } from "../components/InterviewPanel.tsx";
import { MailViewer } from "../components/MailViewer.tsx";
import { MuseFindings } from "../components/Muse.tsx";
import { PipelineBoard } from "../components/PipelineBoard.tsx";
import { useToast } from "../components/Toast.tsx";
import { Bead, Button, Card, EmptyState, ErrorState, PageHeader, STATUS_THEME, Segmented, SelectBox, SkeletonRows, StatusChip, TextArea, cx, useWide } from "../components/ui.tsx";
import { api, type Application, type Status } from "../lib/api.ts";
import { STATUS_LABEL, STATUS_ORDER, daysSince, eventLabel, formatDateTime, formatRelative, formatShort } from "../lib/format.ts";
import { JobsPanel } from "./Jobs.tsx";

const FILTERS: { value: string; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "applied", label: "Applied" },
  { value: "assessment", label: "Assessment" },
  { value: "interview", label: "Interview" },
  { value: "offer", label: "Offer" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

const SOURCE: Record<string, string> = { seek: "Seek", linkedin: "LinkedIn", indeed: "Indeed", referral: "a referral", email: "email", other: "another site" };

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

function TrackedApplications({ onAdd }: { onAdd: () => void }) {
  const { id } = useParams();
  const wide = useWide();
  const selected = id && /^\d+$/.test(id) ? Number(id) : null;
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "active";
  const stale = params.get("stale") === "1";
  const [search, setSearch] = useState(params.get("q") ?? "");
  const q = useDebounced(search.trim(), 250);
  const navigate = useNavigate();

  useEffect(() => {
    const next = new URLSearchParams(params);
    if (q) next.set("q", q);
    else next.delete("q");
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [q, params, setParams]);

  const list = useInfiniteQuery({
    queryKey: ["applications", { status, q, stale }],
    queryFn: ({ pageParam }) => api.listApplications({ status, q, stale, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const qs = params.toString() ? `?${params}` : "";
  const setFilter = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === "stale") next.set("stale", "1");
    else { next.set("status", value); next.delete("stale"); }
    setParams(next, { replace: true });
  };

  if (!wide && selected !== null) return <ApplicationDetail id={selected} onClose={() => navigate(`/applications${qs || "?tab=tracked"}`)} />;
  const shown = selected ?? items[0]?.id ?? null;
  const plain = !q && status === "active" && !stale;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative flex-[1_1_220px] sm:max-w-[360px]">
          <span className="sr-only">Search company or role</span>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search company or role" className="well h-[46px] w-full rounded-full border-0 pr-4 pl-11 text-[15px] text-ink placeholder:text-muted" />
          <span className="pointer-events-none absolute top-[15px] left-4 text-muted"><SearchIcon size={16} /></span>
        </label>
        <SelectBox raised aria-label="Which applications" value={stale ? "stale" : status} onChange={(e) => setFilter(e.target.value)}>
          {FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          <option value="stale">Needs a follow-up</option>
        </SelectBox>
      </div>

      {list.isPending ? <Card className="pt-2"><SkeletonRows rows={5} label="Loading applications" /></Card> : list.isError ? <Card><ErrorState onRetry={() => list.refetch()} /></Card> : items.length === 0 ? (
        <Card>
          <EmptyState icon={<ListIcon size={20} />} title={plain ? "No applications yet" : "Nothing matches"} action={plain && <Button variant="primary" onClick={onAdd}><PlusIcon size={16} />Add your first application</Button>}>
            {plain ? "Add the applications you’ve already sent. Once Gmail is connected, GRU keeps them up to date from your inbox." : "Try a different search or filter."}
          </EmptyState>
        </Card>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
          <Card className="p-3" aria-label="Applications list">
            <ul className="m-0 list-none p-0">
              {items.map((a) => {
                const on = wide && shown === a.id;
                return (
                  <li key={a.id}>
                    <Link to={`/applications/${a.id}${qs}`} aria-current={on ? "true" : undefined} className={cx("flex items-start justify-between gap-4 rounded-[14px] px-4 py-3.5 text-ink no-underline", on ? "well" : "hover:bg-line")}>
                      <span className="min-w-0">
                        <span className="block truncate text-[16px] font-semibold">{a.company}</span>
                        <span className="block truncate text-muted">{a.role ?? "Role not set"}</span>
                        {a.stale && <span className="block text-amber-text">Quiet for {daysSince(a.last_event_at ?? a.applied_at)} days</span>}
                      </span>
                      <span className="flex-none text-right"><StatusChip status={a.status} /><span className="block text-muted">{formatRelative(a.last_event_at ?? a.created_at)}</span></span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            {list.hasNextPage && <div className="p-3"><Button className="w-full" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>{list.isFetchingNextPage ? "Loading…" : "Show more"}</Button></div>}
          </Card>
          {wide && shown !== null && <ApplicationDetail key={shown} id={shown} onClose={() => navigate(`/applications${qs || "?tab=tracked"}`)} />}
        </div>
      )}
    </>
  );
}

function ApplicationDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [viewMail, setViewMail] = useState<{ accountId: number; gmailId: string } | null>(null);
  const app = useQuery({ queryKey: ["application", id], queryFn: () => api.getApplication(id) });
  const timeline = useQuery({ queryKey: ["timeline", id], queryFn: () => api.timeline(id) });
  const [notes, setNotes] = useState<string | null>(null);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["applications"] });
    qc.invalidateQueries({ queryKey: ["summary"] });
    qc.invalidateQueries({ queryKey: ["application", id] });
    qc.invalidateQueries({ queryKey: ["timeline", id] });
  };

  const undo = useMutation({
    mutationFn: (eventId: number) => api.undo(eventId),
    onSuccess: (r) => {
      refresh();
      toast({ text: `Back to ${STATUS_LABEL[r.status]}` });
    },
    onError: () => toast({ text: "That change can no longer be undone" }),
  });
  const setStatus = useMutation({
    mutationFn: (s: Status) => api.setStatus(id, s),
    onSuccess: (r) => {
      refresh();
      const eventId = r.event_id;
      toast({ text: `Moved to ${STATUS_LABEL[r.application.status]}`, ...(eventId ? { action: { label: "Undo", run: () => undo.mutate(eventId) } } : {}) });
    },
  });
  const saveNotes = useMutation({
    mutationFn: (value: string) => api.updateApplication(id, { notes: value || null }),
    onSuccess: (a) => {
      qc.setQueryData(["application", id], a);
      setNotes(null);
      toast({ text: "Notes saved" });
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteApplication(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["applications"] });
      qc.invalidateQueries({ queryKey: ["summary"] });
      toast({ text: "Application deleted" });
      onClose();
    },
  });

  const a: Application | undefined = app.data;
  const wide = useWide();
  const back = !wide && <button type="button" onClick={onClose} className="lnk -mb-3 inline-flex min-h-11 cursor-pointer items-center gap-1.5 self-start"><ChevronLeft size={16} />All applications</button>;
  if (app.isPending) return <div className="flex flex-col gap-6">{back}<Card className="pt-2"><SkeletonRows rows={4} label="Loading application" /></Card></div>;
  if (app.isError || !a) return <div className="flex flex-col gap-6">{back}<Card><ErrorState onRetry={() => app.refetch()} message="This application couldn’t be loaded. It may have been deleted." /></Card></div>;

  return (
    <div className="fade-in flex min-w-0 flex-col gap-6">
      {back}
      <Card as="article" className="flex flex-col gap-8 p-5 sm:p-8" aria-label="Application detail">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-[1_1_260px]">
            <h2 className="h-item m-0 break-words">{a.company}</h2>
            <p className="m-0 mt-1.5 text-[16px]">{a.role ?? <button type="button" onClick={() => setEditing(true)} className="lnk cursor-pointer">Add the role you applied for</button>}</p>
            <p className="m-0 text-muted">{a.applied_at ? `Applied ${formatShort(a.applied_at)}` : "Date not set"}{a.source === "manual" ? "" : `, through ${SOURCE[a.source] ?? a.source}`}</p>
          </div>
          <span className="relative inline-flex items-center">
            <span className="pointer-events-none absolute left-5 z-10 flex"><Bead tone={STATUS_THEME[a.status].dot} status={a.status} /></span>
            <SelectBox raised aria-label="Change status" value={a.status} disabled={setStatus.isPending} onChange={(e) => setStatus.mutate(e.target.value as Status)} className="!pl-10">
              {STATUS_ORDER.map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}
            </SelectBox>
          </span>
        </div>

        {a.stale && <p className="well m-0 rounded-[14px] px-5 py-3.5 font-medium text-amber-text">No reply for {daysSince(a.last_event_at ?? a.applied_at)} days. A polite follow-up might help.</p>}
        {a.next_action && <p className="well m-0 rounded-[14px] px-5 py-3.5"><span className="text-muted">Next: </span><span className="font-semibold">{a.next_action}</span></p>}

        <div className="grid gap-8 xl:grid-cols-2">
          <section aria-labelledby="d-history">
            <h3 id="d-history" className="h-sec m-0 mb-3">What happened</h3>
            {timeline.isPending ? <p className="m-0 text-muted">Loading…</p> : (
              <ol className="m-0 list-none p-0">
                {timeline.data?.items.map((e, i, arr) => {
                  const canUndo = e.type.startsWith("status:") && !e.undone && e.prev_status && Date.now() / 1000 - e.at < 86400;
                  return (
                    <li key={e.id} className="grid grid-cols-[14px_minmax(0,1fr)] gap-3.5">
                      <span className="flex flex-col items-center"><Bead tone={e.type.startsWith("status:") && !e.undone ? "bg-accent" : "bg-track"} className="mt-[7px]" />{i < arr.length - 1 && <span className="mt-1 w-px flex-1 bg-line-strong" />}</span>
                      <div className="pb-5">
                        <p className={cx("m-0 font-semibold", e.undone === 1 && "text-muted line-through")}>{eventLabel(e.type, e.prev_status)}</p>
                        <p className="m-0 text-muted">{formatDateTime(e.at)}, {e.auto_applied ? "from an email" : "by you"}</p>
                        {(canUndo || (e.gmail_id && e.account_id)) && (
                          <div className="mt-2 flex flex-wrap gap-2.5">
                            {e.gmail_id && e.account_id && <Button size="sm" onClick={() => setViewMail({ accountId: e.account_id as number, gmailId: e.gmail_id as string })}>View email</Button>}
                            {canUndo && <Button size="sm" onClick={() => undo.mutate(e.id)} disabled={undo.isPending}>Undo</Button>}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
          <InterviewPanel appId={a.id} onChanged={refresh} />
        </div>

        <div className="flex flex-col gap-3 border-t border-line pt-6">
          <TextArea label="Private notes · encrypted" rows={4} maxLength={5000} value={notes ?? a.notes ?? ""} onChange={(e) => setNotes(e.target.value)} />
          {notes !== null && notes !== (a.notes ?? "") && (
            <div className="flex gap-3">
              <Button variant="primary" onClick={() => saveNotes.mutate(notes)} disabled={saveNotes.isPending}>Save notes</Button>
              <Button variant="quiet" onClick={() => setNotes(null)}>Discard</Button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-3 border-t border-line pt-6">
          <Button onClick={() => setEditing(true)}>Edit details</Button>
          <Button variant="danger" onClick={() => setConfirmDelete(true)}>Delete</Button>
        </div>
      </Card>

      <MuseFindings appId={a.id} company={a.company} role={a.role} />

      {viewMail && <MailViewer accountId={viewMail.accountId} gmailId={viewMail.gmailId} onClose={() => setViewMail(null)} />}
      <ApplicationForm open={editing} onClose={() => setEditing(false)} existing={a} />
      <ConfirmDialog open={confirmDelete} onClose={() => setConfirmDelete(false)} title={`Delete ${a.company}?`} body="This removes the application, its history and its notes. It can’t be undone." confirmLabel="Delete application" danger onConfirm={() => remove.mutate()} />
    </div>
  );
}

const TAB_KEYS = ["apply", "other", "tracked", "board"] as const;

/** Opens on "Apply today" (good matches ready to apply). Links that carry a filter land on the tracked list. */
export function ApplicationsPage() {
  const { id } = useParams();
  const wide = useWide();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const asked = params.get("tab");
  const filtered = ["status", "stale", "q"].some((k) => params.has(k));
  const tab = id ? "tracked" : (TAB_KEYS.find((k) => k === asked) ?? (filtered ? "tracked" : "apply"));
  const [adding, setAdding] = useState(false);
  const queue = useQuery({ queryKey: ["jobs", "queue", ""], queryFn: () => api.jobQueue(), staleTime: 30_000 });
  const summary = useQuery({ queryKey: ["summary"], queryFn: api.summary });
  const ready = queue.data?.items.length ?? 0;
  const total = Object.values(summary.data?.counts ?? {}).reduce((x, y) => x + (y ?? 0), 0);
  const jobs = tab === "apply" || tab === "other";
  const quiet = summary.data?.stale ?? 0;
  const subtitle = tab === "apply" ? (queue.data ? `${ready} good match${ready === 1 ? "" : "es"} ready to apply for. You always apply yourself.` : "Good matches, best first.")
    : tab === "other" ? "Everything else GRU found that could suit you."
    : tab === "board" ? "Drag a card to move it, or use its menu."
    : summary.data ? `${total} tracked. ${quiet === 0 ? "None need a follow-up." : quiet === 1 ? "1 needs a follow-up." : `${quiet} need a follow-up.`}` : "Everything you’ve applied for.";
  return (
    <>
      {(wide || !id) && (
        <>
          <PageHeader title={jobs ? "Jobs" : "Applications"} subtitle={subtitle} actions={<Button variant={jobs ? "secondary" : "primary"} onClick={() => setAdding(true)}><PlusIcon size={16} />{jobs ? "Add job" : "Add application"}</Button>} />
          <Segmented label="Jobs and applications" value={tab} items={[
            { key: "apply", label: "Apply today", to: "/applications", count: ready },
            { key: "other", label: "Other jobs", to: "/applications?tab=other" },
            { key: "tracked", label: "Tracked", to: "/applications?tab=tracked", count: total },
            { key: "board", label: "Board", to: "/applications?tab=board" },
          ]} />
        </>
      )}
      {tab === "tracked" ? <TrackedApplications onAdd={() => setAdding(true)} /> : tab === "board" ? <PipelineBoard /> : <JobsPanel key={tab} mode={tab} adding={adding} onAdded={() => setAdding(false)} />}
      {!jobs && <ApplicationForm open={adding} onClose={() => setAdding(false)} onSaved={(a) => navigate(`/applications/${a.id}?status=all`)} />}
    </>
  );
}
