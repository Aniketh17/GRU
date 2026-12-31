// Jobs that match Ani's resume. "Apply today" = good matches ready to apply, best first; "Other jobs" = the rest, with filters.
// On a computer the list opens beside the job; on a phone the best match is shown whole and the rest open on their own page.
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useDeferredValue, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Modal } from "../components/Dialog.tsx";
import { ChevronRight } from "../components/Icons.tsx";
import { FitLists, JobButtons, VerdictLine, verdictReason, jobDates, jobFacts, useJobActions } from "../components/JobParts.tsx";
import { MailViewer } from "../components/MailViewer.tsx";
import { useToast } from "../components/Toast.tsx";
import { Banner, Button, Card, Dial, EmptyState, ErrorState, Field, fieldBase, Select, SelectBox, SkeletonRows, TextArea, btnClass, cx, useWide } from "../components/ui.tsx";
import { api, type Job, type JobInput } from "../lib/api.ts";
import { dateInputToEpoch, formatRelative } from "../lib/format.ts";
import { FILTERS, NO_FILTERS, SORTS, activeFilters, filterQuery, loadFilters, saveFilters, type JobFilters } from "../lib/jobfilters.ts";

export function JobsPanel({ mode, adding, onAdded }: { mode: "apply" | "other"; adding: boolean; onAdded: () => void }) {
  const wide = useWide();
  const [view, setView] = useState(mode === "apply" ? "queue" : "open");
  const [params] = useSearchParams();
  const nav = useNavigate();
  useEffect(() => {
    const o = Number(params.get("open"));
    if (o > 0) nav(`/jobs/${o}`, { replace: true });
  }, [params, nav]);
  const [picked, setPicked] = useState<number | null>(null);
  const store = `gru:jobfilters:${mode}`;
  const [filters, setFilters] = useState(() => loadFilters(store));
  const change = (f: JobFilters) => { setFilters(f); saveFilters(store, f); setPicked(null); };
  const query = useDeferredValue(filterQuery(filters));
  const active = activeFilters(filters);
  const actions = useJobActions();
  const q = useQuery({ queryKey: ["jobs", view, query], queryFn: async () => (view === "queue" ? api.jobQueue(query) : api.jobs(view, query)), placeholderData: keepPreviousData });

  const items = q.data?.items ?? [];
  const likely = (q.data as { likely_applied?: Job[] } | undefined)?.likely_applied ?? [];
  const threshold = (q.data as { threshold?: number } | undefined)?.threshold ?? 65;
  const total = (q.data as { total?: number } | undefined)?.total ?? items.length;
  const cur = items.find((j) => j.id === picked) ?? items[0];
  const rest = wide ? items : mode === "apply" ? items.slice(1) : items;

  return (
    <>
      {q.data && !q.data.has_resume && (
        <Banner tone="amber" title="Add your resume to see match scores." action={<Link to="/settings#s-resume" className={btnClass("secondary", "sm")}>Open Settings</Link>}>GRU never invents a score.</Banner>
      )}
      <FilterBar filters={filters} onChange={change} active={active} mode={mode}>
        {mode === "other" && (
          <SelectBox raised aria-label="Show" value={view} onChange={(e) => setView(e.target.value)}>
            <option value="open">Open jobs</option><option value="skipped">Skipped by GRU</option><option value="dismissed">Not interested</option><option value="applied">Applied</option>
          </SelectBox>
        )}
      </FilterBar>

      {q.isPending ? <Card className="pt-2"><SkeletonRows rows={4} label="Loading jobs" /></Card> : q.isError ? <Card><ErrorState onRetry={() => q.refetch()} /></Card> : items.length === 0 ? active > 0 ? (
        <Card><EmptyState title="No jobs match these filters" action={<Button onClick={() => change({ ...NO_FILTERS, sort: filters.sort })}>Clear filters</Button>}>Loosen one of them, or clear them all.</EmptyState></Card>
      ) : (
        <Card><EmptyState title={view === "queue" ? "Nothing to apply for right now" : "No jobs here"}>
          {view === "queue" ? `Jobs that match ${threshold} or more, with a link to apply, appear here as soon as they arrive. You can also add one yourself.` : "Try another filter, or add a job you’ve found."}
        </EmptyState></Card>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
          {!wide && mode === "apply" && cur && <JobPane job={items[0] as Job} actions={actions} />}
          {rest.length > 0 && (
            <Card className="flex flex-col p-3" aria-label={mode === "apply" ? "Jobs ready to apply for" : "Other jobs"}>
              {rest.map((j) => {
                const on = wide && j.id === cur?.id;
                return (
                  <button key={j.id} type="button" aria-current={on ? "true" : undefined} onClick={() => (wide ? setPicked(j.id) : nav(`/jobs/${j.id}`))} className={cx("flex cursor-pointer items-center gap-4 rounded-[14px] px-4 py-3.5 text-left", on ? "well" : "hover:bg-line")}>
                    <span className="num w-10 flex-none text-[27px] leading-none">{j.score ?? "–"}</span>
                    <span className="min-w-0 flex-1"><span className="line-clamp-2 text-[16px] leading-snug font-semibold">{j.title}</span><span className="block truncate text-muted">{jobFacts(j)}</span><span className="block text-muted">{j.posted_at ? "Posted" : "Found"} {formatRelative(j.posted_at ?? j.first_seen_at).replace(/^[TY]/, (x) => x.toLowerCase())}{j.verdict === "stretch" ? ", a stretch" : ""}</span>{j.verdict === "skip" && j.verdict_reason && <span className="block text-red-text">{verdictReason(j.verdict_reason)}</span>}</span>
                    {!wide && <span className="text-muted"><ChevronRight size={16} /></span>}
                  </button>
                );
              })}
              {mode === "other" && total > items.length && <p className="m-0 px-4 pt-4 pb-2 text-muted">Showing {items.length} of {total}. Use the filters to narrow it down.</p>}
              {mode === "apply" && <p className="m-0 px-4 pt-4 pb-2 text-muted">Only jobs that match {threshold} or more are here.</p>}
            </Card>
          )}
          {wide && cur && <JobPane key={cur.id} job={cur} actions={actions} />}
        </div>
      )}

      {mode === "apply" && likely.length > 0 && (
        <Card as="div" className="p-5 sm:p-6">
          <details>
            <summary className="h-sec cursor-pointer">Probably applied already, {likely.length}</summary>
            <p className="m-0 mt-2 mb-3 text-muted">Hidden so you don’t apply twice. If GRU got it wrong, put it back.</p>
            {likely.map((j) => (
              <div key={j.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3.5">
                <Link to={`/jobs/${j.id}`} className="min-w-0 flex-[1_1_220px] text-ink no-underline"><span className="block font-semibold">{j.title}{j.company ? `, ${j.company}` : ""}</span><span className="block text-muted">{j.dedupe?.reason}</span></Link>
                <Button size="sm" onClick={() => void api.jobNotSame(j.id).then(actions.refresh)}>Not the same job</Button>
              </div>
            ))}
          </details>
        </Card>
      )}

      {adding && <AddJob onClose={onAdded} onDone={actions.refresh} />}
      {actions.dialog}
    </>
  );
}

/** Sort and filters. On a phone the filters fold away behind one button so the best job stays in view. */
function FilterBar({ filters, onChange, active, mode, children }: { filters: JobFilters; onChange: (f: JobFilters) => void; active: number; mode: "apply" | "other"; children?: ReactNode }) {
  const wide = useWide();
  const [open, setOpen] = useState(false);
  const show = wide || open;
  return (
    <div className="flex flex-wrap gap-3">
      {children}
      <SelectBox raised aria-label="Sort" value={filters.sort} onChange={(e) => onChange({ ...filters, sort: e.target.value })}>
        {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </SelectBox>
      {!wide && <Button aria-expanded={open} onClick={() => setOpen(!open)}>{active ? `Filters, ${active} on` : "Filters"}</Button>}
      {show && FILTERS.map((x) => (
        <SelectBox key={x.key} raised wrap={wide ? "" : "w-[calc(50%-6px)]"} aria-label={x.label} value={filters[x.key]} onChange={(e) => onChange({ ...filters, [x.key]: e.target.value })}>
          {x.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          {x.key === "min" && mode === "other" && <option value="0">Low scores too</option>}
        </SelectBox>
      ))}
      {show && <input type="search" aria-label="Title or company" placeholder="Title or company" maxLength={80} value={filters.q} onChange={(e) => onChange({ ...filters, q: e.target.value })} className={cx(fieldBase, "h-11", wide ? "max-w-[260px] flex-[1_1_180px]" : "!w-[calc(50%-6px)]")} />}
      {active > 0 && <Button variant="quiet" onClick={() => onChange({ ...NO_FILTERS, sort: filters.sort })}>Clear filters</Button>}
    </div>
  );
}

function JobPane({ job, actions }: { job: Job; actions: ReturnType<typeof useJobActions> }) {
  const wide = useWide();
  const [mail, setMail] = useState(false);
  const q = useQuery({ queryKey: ["job", job.id], queryFn: () => api.job(job.id) });
  return (
    <Card className="flex flex-col gap-7 p-5 sm:p-8" aria-label="Selected job">
      <div className="flex items-start justify-between gap-5">
        <div className="min-w-0">
          <h2 className="h-item m-0"><Link to={`/jobs/${job.id}`} className="text-ink no-underline hover:underline">{job.title}</Link></h2>
          <p className="m-0 mt-2 text-[16px]">{jobFacts(job)}</p>
          <p className="m-0 text-muted">{jobDates(job)}{job.confidence === "low" ? ". Score is a first guess until GRU has the full ad" : ""}</p>
        </div>
        {job.score !== null && <Dial value={job.score} size={wide ? 124 : 88} />}
      </div>
      <JobButtons job={job} actions={actions} />
      <VerdictLine j={job} />
      {q.isPending ? <SkeletonRows rows={2} label="Loading match" /> : q.data ? <FitLists j={q.data} limit={wide ? 6 : 4} /> : null}
      <div className="flex flex-wrap gap-3 border-t border-line pt-6">
        <Link to={`/jobs/${job.id}?tab=tailor`} className={btnClass()}>Tailor resume</Link>
        <Link to={`/jobs/${job.id}?tab=apply`} className={btnClass()}>Apply pack</Link>
        {job.alert && <Button variant="quiet" onClick={() => setMail(true)}>See the job alert</Button>}
      </div>
      {mail && job.alert && <MailViewer accountId={job.alert.account_id} gmailId={job.alert.gmail_id} onClose={() => setMail(false)} />}
    </Card>
  );
}

function AddJob({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ title: "", company: "", location: "", work_arrangement: "", url: "", closing: "", description: "" });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: () => {
      const d: JobInput = { title: f.title.trim() };
      if (f.company.trim()) d.company = f.company.trim();
      if (f.location.trim()) d.location = f.location.trim();
      if (f.work_arrangement) d.work_arrangement = f.work_arrangement as "remote" | "hybrid" | "onsite";
      if (f.url.trim()) d.url = f.url.trim();
      if (f.description.trim()) d.description = f.description.trim();
      const c = dateInputToEpoch(f.closing);
      if (c) d.closing_at = c;
      return api.createJob(d);
    },
    onSuccess: (r) => { toast({ text: r.duplicate ? "You already have this one" : "Job added" }); onDone(); onClose(); },
    onError: () => toast({ text: "Couldn’t add the job. Check the link is a full https:// URL." }),
  });
  return (
    <Modal open onClose={onClose} title="Add a job" wide>
      <Field label="Job title" value={f.title} maxLength={200} onChange={(e) => set("title", e.target.value)} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Company" value={f.company} onChange={(e) => set("company", e.target.value)} />
        <Field label="Location" value={f.location} onChange={(e) => set("location", e.target.value)} />
        <Select label="Where you work" value={f.work_arrangement} onChange={(e) => set("work_arrangement", e.target.value)}>
          <option value="">Not stated</option><option value="onsite">On-site</option><option value="hybrid">Hybrid</option><option value="remote">Remote</option>
        </Select>
        <Field label="Closing date (optional)" type="date" value={f.closing} onChange={(e) => set("closing", e.target.value)} />
      </div>
      <Field label="Application link" type="url" placeholder="https://" value={f.url} onChange={(e) => set("url", e.target.value)} />
      <TextArea label="Job description (paste it for an accurate score)" rows={7} maxLength={30000} value={f.description} onChange={(e) => set("description", e.target.value)} />
      <Button variant="primary" disabled={!f.title.trim() || save.isPending} onClick={() => save.mutate()}>Save job</Button>
    </Modal>
  );
}
