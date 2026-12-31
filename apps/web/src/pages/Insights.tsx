// Insights: what the search is telling Ani. Plain bars, no chart library, every number readable as text too.
import { useQuery } from "@tanstack/react-query";
import { Bead, Card, EmptyState, ErrorState, Hero, PageHeader, SkeletonRows, cx } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { formatShort, skillName } from "../lib/format.ts";

function Bar({ name, value, max, note }: { name: string; value: number; max: number; note?: string }) {
  const pct = max > 0 ? Math.max(value > 0 ? 4 : 0, Math.round((value / max) * 100)) : 0;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3"><span className="min-w-0 truncate">{name}</span><span className="flex-none tabular-nums"><strong className="font-semibold">{value}</strong>{note ? <span className="text-muted"> {note}</span> : null}</span></div>
      <span className="bar block" aria-hidden="true"><span className="bar-fill block" style={{ width: `${pct}%` }} /></span>
    </div>
  );
}
const pct = (a: number, b: number): string => (b > 0 ? `${Math.round((a / b) * 100)}%` : "–");

export function InsightsPage() {
  const q = useQuery({ queryKey: ["insights"], queryFn: api.insights });
  const d = q.data;
  const days = d?.median_days_to_reply != null ? Math.round(d.median_days_to_reply) : null;
  const top = Math.max(1, ...(d?.weekly ?? []).map((w) => w.applied));
  const n = (v: number, one: string) => `${v} ${one}${v === 1 ? "" : "s"}`;
  return (
    <>
      <PageHeader title="Insights" subtitle="What your search is telling you." />
      {q.isPending ? <Card className="pt-2"><SkeletonRows rows={4} label="Loading insights" /></Card> : q.isError || !d ? <Card><ErrorState onRetry={() => q.refetch()} /></Card> : d.funnel.applied === 0 && d.network.tracked === 0 ? (
        <Card><EmptyState title="Nothing to show yet">This page fills in once you have a few applications.</EmptyState></Card>
      ) : (
        <>
          <Hero title={d.funnel.applied === 0 ? "No applications yet." : d.funnel.replied === 0 ? `${n(d.funnel.applied, "application")} sent. No replies yet.` : `${pct(d.funnel.replied, d.funnel.applied)} of your applications got a reply.`}>
            {days !== null ? `A first reply usually takes ${n(days, "day")}. ` : ""}Tailoring your resume and talking to someone there first both help.
          </Hero>
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Card className="flex flex-col gap-4 p-5 sm:p-6">
              <h2 className="h-sec m-0">How far your applications got</h2>
              <Bar name="Applied" value={d.funnel.applied} max={d.funnel.applied} />
              <Bar name="Heard back" value={d.funnel.replied} max={d.funnel.applied} />
              <Bar name="Assessment" value={d.funnel.assessment} max={d.funnel.applied} />
              <Bar name="Interview" value={d.funnel.interview} max={d.funnel.applied} />
              <Bar name="Offer" value={d.funnel.offer} max={d.funnel.applied} />
            </Card>
            <Card className="flex flex-col gap-5 p-5 sm:p-6">
              <h2 className="h-sec m-0">Applications each week</h2>
              <ol className="m-0 flex h-[210px] list-none items-end gap-2 p-0 sm:gap-3">
                {d.weekly.map((w, i) => (
                  <li key={w.week_start} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2">
                    <span className="num text-[18px] leading-none">{w.applied}</span>
                    <span aria-hidden="true" className={cx("w-full max-w-[44px] rounded-[8px]", w.applied ? "bar-fill" : "bg-track")} style={{ height: w.applied ? `${Math.max(8, Math.round((w.applied / top) * 72))}%` : 4 }} />
                    <span className="text-[13.5px] whitespace-nowrap text-muted"><span className="sr-only">Week of </span><span className={cx(i % 2 === 1 && "max-sm:invisible")}>{formatShort(w.week_start)}</span></span>
                  </li>
                ))}
              </ol>
            </Card>
            {d.demand.length > 0 && (
              <Card className="p-5 sm:p-6">
                <h2 className="h-sec m-0">Skills your best matches ask for</h2>
                <p className="m-0 mt-1 mb-3 text-muted">From your {d.sample} newest good matches.</p>
                <ul className="m-0 list-none p-0">
                  {d.demand.slice(0, 10).map((x) => {
                    const have = x.have === x.asked;
                    return <li key={x.skill} className="flex items-center justify-between gap-4 border-t border-line py-2.5"><span className="flex min-w-0 items-center gap-3 font-medium"><Bead tone={have ? "bg-green" : "bg-amber"} />{skillName(x.skill)}</span><span className={have ? "text-muted" : "text-amber-text"}>{have ? "On your resume" : "Not on your resume"}, {x.asked} job{x.asked === 1 ? "" : "s"}</span></li>;
                  })}
                </ul>
              </Card>
            )}
            <div className="flex min-w-0 flex-col gap-6">
              {d.by_source.length > 0 && (
                <Card className="flex flex-col gap-4 p-5 sm:p-6">
                  <h2 className="h-sec m-0">Where replies come from</h2>
                  {d.by_source.map((x) => <Bar key={x.source} name={x.source === "manual" ? "Added by you" : x.source.replace(/^./, (c) => c.toUpperCase())} value={x.replied} max={Math.max(1, x.total)} note={`of ${x.total} replied`} />)}
                </Card>
              )}
              <Card className="flex flex-col gap-4 p-5 sm:p-6">
                <h2 className="h-sec m-0">Your network</h2>
                <Bar name="People you track" value={d.network.tracked} max={Math.max(1, d.network.tracked)} />
                <Bar name="Contacted" value={d.network.contacted} max={Math.max(1, d.network.tracked)} />
                <Bar name="Replied" value={d.network.replied} max={Math.max(1, d.network.tracked)} />
                <Bar name="Had a conversation" value={d.network.talked} max={Math.max(1, d.network.tracked)} />
              </Card>
            </div>
          </div>
        </>
      )}
    </>
  );
}
