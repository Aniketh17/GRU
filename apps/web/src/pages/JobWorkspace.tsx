// One job on its own page: how well it fits, a tailored resume, everything to paste into the form, and what GRU knows about the company.
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ApplyPack } from "../components/ApplyPack.tsx";
import { ChevronLeft } from "../components/Icons.tsx";
import { FitLists, JobButtons, VerdictLine, jobDates, jobFacts, useJobActions } from "../components/JobParts.tsx";
import { MailViewer } from "../components/MailViewer.tsx";
import { MuseFindings, SourceLink } from "../components/Muse.tsx";
import { TailorTab } from "../components/TailorTab.tsx";
import { useToast } from "../components/Toast.tsx";
import { Banner, Button, Card, Dial, ErrorState, Segmented, SkeletonRows, TextArea, btnClass, useWide } from "../components/ui.tsx";
import { api, type JobDetail } from "../lib/api.ts";
import { STATUS_LABEL, formatShort } from "../lib/format.ts";

const DIM: Record<string, [string, number]> = { skills: ["Skills", 35], role: ["Role", 20], experience: ["Experience", 15], education: ["Education", 10], location: ["Location", 10], work_type: ["Type of work", 5], domain: ["Industry", 5] };
const TABS = [{ key: "fit", label: "Fit" }, { key: "tailor", label: "Tailor resume" }, { key: "apply", label: "Apply pack" }, { key: "history", label: "History" }] as const;

export function JobWorkspacePage() {
  const id = Number(useParams().id);
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const tab = TABS.find((t) => t.key === asked)?.key ?? "fit";
  const setTab = (k: string) => setParams(k === "fit" ? {} : { tab: k }, { replace: true });
  const wide = useWide();
  const toast = useToast();
  const actions = useJobActions();
  const q = useQuery({ queryKey: ["job", id], queryFn: () => api.job(id), enabled: Number.isInteger(id) });
  const j = q.data;

  if (q.isPending) return <Card className="pt-2"><SkeletonRows rows={4} label="Loading job" /></Card>;
  if (q.isError || !j) return <Card><ErrorState onRetry={() => q.refetch()} message="This job could not be found." /></Card>;

  return (
    <>
      <header className="flex items-start justify-between gap-5">
        <div className="min-w-0">
          <Link to="/applications" className="lnk inline-flex min-h-11 items-center gap-1.5"><ChevronLeft size={16} />All jobs</Link>
          <h1 className="h-page m-0 !text-[30px] sm:!text-[38px]">{j.title}</h1>
          <p className="m-0 mt-2 text-[16px]">{jobFacts(j)}{j.employment_type ? `, ${j.employment_type}` : ""}</p>
          <p className="m-0 text-muted">{jobDates(j)}</p>
        </div>
        {j.score !== null && <Dial value={j.score} size={wide ? 132 : 88} />}
      </header>

      {j.dedupe && j.status !== "applied" && (
        <Banner tone="amber" title="You may have applied for this already." action={<span className="flex flex-wrap gap-2.5">
          {j.dedupe.app_id && <Link to={`/applications/${j.dedupe.app_id}?status=all`} className={btnClass("secondary", "sm")}>Open application</Link>}
          {j.dedupe.status === "likely_applied" && <Button size="sm" onClick={() => void api.jobNotSame(id).then(() => { actions.refresh(); toast({ text: "Okay, treating it as a different job" }); })}>Not the same job</Button>}
        </span>}>{j.dedupe.reason}</Banner>
      )}

      <JobButtons job={j} actions={actions} />
      <Segmented label="Job sections" items={TABS} value={tab} onChange={setTab} />

      {tab === "fit" && <Fit id={id} j={j} refresh={actions.refresh} />}
      {tab === "tailor" && <TailorTab id={id} onNeedPosting={() => setTab("fit")} />}
      {tab === "apply" && <ApplyPack id={id} />}
      {tab === "history" && <><MuseFindings jobId={id} company={j.company} role={j.title} /><Insights id={id} /></>}
      {actions.dialog}
    </>
  );
}

function Fit({ id, j, refresh }: { id: number; j: JobDetail; refresh: () => void }) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [mail, setMail] = useState(false);
  const m = j.match;
  const flags = m?.verdict?.flags ?? [];
  const found = useQuery({ queryKey: ["museResults", 0, id], queryFn: () => api.museResults({ job_id: id }) });
  const source = found.data?.items.find((t) => t.kind === "job_text" && t.result?.source_url)?.result?.source_url;
  const save = useMutation({
    mutationFn: () => api.jobDescription(id, text),
    onSuccess: () => { setText(""); refresh(); toast({ text: "Saved, and the score is up to date" }); },
    onError: () => toast({ text: "Couldn’t save that. It needs at least 20 characters." }),
  });
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex min-w-0 flex-col gap-6">
        <Card className="flex flex-col gap-7 p-5 sm:p-8">
          <VerdictLine j={j} />
          {flags.length > 0 && <div className="well rounded-[14px] p-5"><h3 className="m-0 mb-1.5 text-[16px] font-semibold text-amber-text">Check before you apply</h3><ul className="m-0 flex list-disc flex-col gap-1 pl-5">{flags.map((f) => <li key={f}>{f}</li>)}</ul></div>}
          <FitLists j={j} />
        </Card>
        {j.description ? (
          <Card className="p-5 sm:p-8">
            <h2 className="h-sec m-0 mb-1">The job ad</h2>
            {source && <p className="m-0 text-muted">Read by Muse on <SourceLink url={source} /></p>}
            <p className="m-0 mt-3 max-w-[70ch] break-words whitespace-pre-wrap">{j.description}</p>
          </Card>
        ) : (
          <Card className="flex flex-col gap-4 p-5 sm:p-8">
            <div><h2 className="h-sec m-0">Paste the job ad</h2><p className="m-0 mt-1 text-muted">{j.confidence === "low" ? "Right now the score only uses the job title. " : ""}With the full text GRU can score it properly and tailor your resume.</p></div>
            <TextArea label="Job description" rows={7} maxLength={30000} value={text} onChange={(e) => setText(e.target.value)} />
            <div><Button variant="primary" disabled={text.trim().length < 20 || save.isPending} onClick={() => save.mutate()}>Save and score again</Button></div>
          </Card>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        {m && (
          <Card className="p-5 sm:p-6">
            <h2 className="h-sec m-0 mb-4">How it scored {j.score}</h2>
            <ul className="m-0 flex list-none flex-col gap-3.5 p-0">
              {Object.entries(m.components).map(([k, v]) => {
                const [label, max] = DIM[k] ?? [k, 10];
                return <li key={k}><span className="mb-1.5 flex justify-between gap-3"><span>{label}</span><span className="text-muted tabular-nums">{v} of {max}</span></span><span className="bar block"><span className="bar-fill block" style={{ width: `${Math.round((v / max) * 100)}%` }} /></span></li>;
              })}
            </ul>
          </Card>
        )}
        {j.alert && <Card className="p-5 sm:p-6"><h2 className="h-sec m-0 mb-1">Where it came from</h2><p className="m-0 mb-4 text-muted">A job alert in your email, {formatShort(j.first_seen_at)}.</p><Button onClick={() => setMail(true)}>See the email</Button></Card>}
      </div>
      {mail && j.alert && <MailViewer accountId={j.alert.account_id} gmailId={j.alert.gmail_id} onClose={() => setMail(false)} />}
    </div>
  );
}

function Insights({ id }: { id: number }) {
  const q = useQuery({ queryKey: ["jobInsights", id], queryFn: () => api.jobInsights(id) });
  if (q.isPending) return <SkeletonRows rows={3} label="Loading history" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <Card className="flex flex-col gap-1 p-5 sm:p-6">
        <h2 className="m-0 h-sec">Have I applied already?</h2>
        {d.applied ? <p className="m-0 text-ink-2">{d.applied.reason ?? "Yes, this job is linked to an application."}</p> : <p className="m-0 text-ink-2">No match found among your applications.</p>}
      </Card>
      <Card className="flex flex-col gap-1.5 p-5 sm:p-6">
        <h2 className="m-0 h-sec">History with this company</h2>
        {d.company_history.length === 0 ? <p className="m-0 text-muted">No earlier applications here.</p> : (
          <>
            <p className="m-0 text-ink-2">{d.company_summary}</p>
            <ul className="m-0 pl-5 flex list-disc flex-col gap-1.5">{d.company_history.map((a) => <li key={a.id}><Link to={`/applications/${a.id}?status=all`} className="lnk">{a.role ?? "Role not set"}</Link>, {(STATUS_LABEL[a.status as keyof typeof STATUS_LABEL] ?? a.status).toLowerCase()}{a.applied_at ? `, applied ${formatShort(a.applied_at)}` : ""}</li>)}</ul>
          </>
        )}
        {d.network.length > 0 && <p className="m-0 text-ink-2">You’re building a relationship with {d.network.map((p) => p.name).join(", ")} here. <Link to="/network" className="lnk">Open Network</Link> and ask about the work first; a referral can follow once you’ve talked.</p>}
        {d.known_contacts > 0 && <p className="m-0 text-ink-2">You’ve had mail from {d.known_contacts} {d.known_contacts === 1 ? "person" : "people"} at this company. Worth asking about a referral.</p>}
      </Card>
      <Card className="flex flex-col gap-1.5 p-5 sm:p-6">
        <h2 className="m-0 h-sec">Same role elsewhere</h2>
        {d.same_role_elsewhere.length === 0 ? <p className="m-0 text-muted">GRU hasn’t seen this role on another board.</p> : (
          <ul className="m-0 pl-5 flex list-disc flex-col gap-1.5">{d.same_role_elsewhere.map((o) => <li key={o.id}><Link to={`/jobs/${o.id}`} className="lnk">On {o.source}</Link></li>)}</ul>
        )}
        {d.other_roles_here.length > 0 && <p className="m-0 text-muted">Also open here: {d.other_roles_here.map((o) => o.title).join(", ")}</p>}
      </Card>
      <Card className="flex flex-col gap-1 p-5 sm:p-6">
        <h2 className="m-0 h-sec">Timing</h2>
        <p className="m-0 text-ink-2">
          Found {d.first_seen_days === 0 ? "today" : `${d.first_seen_days} day${d.first_seen_days === 1 ? "" : "s"} ago`}.{" "}
          {d.closing ? (d.closing.days_left < 0 ? "It has closed." : d.closing.days_left === 0 ? "It closes today." : `Closes in ${d.closing.days_left} day${d.closing.days_left === 1 ? "" : "s"} (${formatShort(d.closing.at)}).`) : "No closing date stated."}
        </p>
      </Card>
    </div>
  );
}
