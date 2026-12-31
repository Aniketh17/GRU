// Today: one thing to do first, where every application stands, what is coming up, and small things for a spare minute.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ApplicationForm } from "../components/ApplicationForm.tsx";
import { openSearch, useCounts } from "../components/AppShell.tsx";
import { CheckinWizard } from "../components/DailyLoop.tsx";
import { PlusIcon, SearchIcon } from "../components/Icons.tsx";
import { OnboardingCard } from "../components/OnboardingCard.tsx";
import { useToast } from "../components/Toast.tsx";
import { Banner, Button, Card, EmptyState, ErrorState, Hero, Row, SkeletonRows, StatusChip, btnClass } from "../components/ui.tsx";
import { api, type Brief, type CalendarItem, type Status } from "../lib/api.ts";
import { STATUS_LABEL, dayParts, daysSince, formatAgo, formatLong, formatRelative, formatTime, formatWhen, greeting, localDay } from "../lib/format.ts";

const PIPELINE: { label: string; statuses: Status[]; to: string }[] = [
  { label: "Applied", statuses: ["applied"], to: "applied" },
  { label: "Assessment", statuses: ["assessment"], to: "assessment" },
  { label: "Interview", statuses: ["interview"], to: "interview" },
  { label: "Offer", statuses: ["offer", "accepted"], to: "all" },
  { label: "Closed", statuses: ["declined", "rejected", "withdrawn"], to: "closed" },
];
const s = (n: number) => (n === 1 ? "" : "s");

interface First { title: string; note: ReactNode; to: string; button: string }
/** The most urgent thing GRU knows about, in plain order: dated work, then decisions, then new work. */
function firstThing(b: Brief, waiting: number): First | null {
  const now = Date.now() / 1000;
  const dl = [...b.deadlines_soon].sort((x, y) => x.due_at - y.due_at)[0];
  const soon = b.interviews_upcoming[0];
  if (soon && soon.at - now < 36 * 3600 && (!dl || soon.at < dl.due_at)) return { title: `Get ready for ${soon.company}`, note: `Your interview is ${formatWhen(soon.at)}.${soon.prep_ready ? "" : " You haven’t started your prep notes."}`, to: `/applications/${soon.app_id}?status=all`, button: soon.prep_ready ? "Open application" : "Start prep" };
  if (dl) {
    const who = dl.company ?? "this one";
    const title = dl.kind === "assessment" ? `Finish the ${who} assessment` : dl.kind === "offer_reply" ? `Reply to the ${who} offer` : dl.kind === "interview_reply" ? `Confirm your ${who} interview` : `Reply to ${who}`;
    return { title, note: `Due ${formatWhen(dl.due_at)}.`, to: dl.app_id ? `/applications/${dl.app_id}?status=all` : "/calendar", button: dl.app_id ? "Open application" : "Open calendar" };
  }
  const prop = b.interviews_proposed[0];
  if (prop) return { title: `Check the ${prop.company} interview`, note: prop.start_utc ? `GRU found a time in an email: ${formatWhen(prop.start_utc)}.` : "GRU found an invitation but no time.", to: `/applications/${prop.app_id}?status=all`, button: "Check it" };
  if (waiting > 0) return { title: waiting === 1 ? "One thing in your inbox needs you" : `${waiting} things in your inbox need you`, note: "GRU has filled in what it can. You make the call.", to: "/inbox", button: "Open inbox" };
  const deb = b.missing_debriefs[0];
  if (deb) return { title: `How did ${deb.company} go?`, note: "Write it down while you still remember.", to: `/applications/${deb.app_id}?status=all`, button: "Add a debrief" };
  const job = b.jobs.top[0];
  if (job && b.jobs.queue_count > 0) return { title: `Apply for ${job.title}`, note: `${job.company ? `${job.company}. ` : ""}${job.score !== null ? `Matches your resume ${job.score} out of 100.` : ""}`, to: `/jobs/${job.id}`, button: "Open job" };
  if (b.tasks_due > 0) return { title: `${b.tasks_due} task${s(b.tasks_due)} due today`, note: "Tick them off when you’re done.", to: "/agenda", button: "Open tasks" };
  return null;
}

function Upcoming() {
  const now = Math.floor(Date.now() / 1000);
  const [from] = useState(now);
  const q = useQuery({ queryKey: ["calendar", "next", localDay(from)], queryFn: () => api.calendar(from, from + 21 * 86400) });
  const items = (q.data?.items ?? []).filter((i) => i.state !== "done").sort((a, b) => a.start - b.start).slice(0, 5);
  const title = (i: CalendarItem) => (i.kind === "interview" ? `${i.company ?? ""} interview` : i.title.replace(" · ", ", "));
  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-3 flex items-baseline justify-between gap-4"><h2 className="h-sec m-0">Coming up</h2><Link to="/calendar" className="lnk">Calendar</Link></div>
      {q.isPending ? <SkeletonRows rows={3} label="Loading calendar" /> : items.length === 0 ? <p className="m-0 border-t border-line pt-4 text-muted">Nothing in the next three weeks. Interviews and deadlines from your email appear here by themselves.</p> : (
        <ul className="m-0 list-none p-0">
          {items.map((i) => {
            const d = dayParts(i.start);
            return (
              <li key={i.key} className="border-t border-line">
                <Link to={i.app_id ? `/applications/${i.app_id}?status=all` : i.job_id ? `/jobs/${i.job_id}` : "/calendar"} className="flex items-center gap-4 py-3 text-ink no-underline">
                  <span className="w-11 flex-none text-center"><span className="num block text-[27px] leading-none">{d.day}</span><span className="mt-1 block text-[14px] text-muted">{d.week}</span></span>
                  <span className="min-w-0"><span className="block font-semibold break-words">{title(i)}</span><span className="block text-muted">{i.state === "proposed" ? "Please check the time" : i.all_day ? (i.kind === "closing" ? "Last day to apply" : "All day") : formatTime(i.start)}</span></span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function SpareMinute({ onAdd }: { onAdd: () => void }) {
  const followUps = useQuery({ queryKey: ["applications", "today", "follow-ups"], queryFn: () => api.listApplications({ status: "active", stale: true }) });
  const net = useQuery({ queryKey: ["net", "overview"], queryFn: api.netOverview, staleTime: 60_000 });
  const checkin = useQuery({ queryKey: ["checkin"], queryFn: api.checkin });
  const [checking, setChecking] = useState(false);
  const o = net.data;
  const toContact = o ? o.week.goals.outreach - o.week.outreach : 0;
  const rows: ReactNode[] = [];
  for (const a of (followUps.data?.items ?? []).slice(0, 3)) {
    rows.push(<Row key={`f${a.id}`} title={`${a.company} is quiet`} note={`No reply for ${daysSince(a.last_event_at ?? a.applied_at)} days`} action={<Link to={`/applications/${a.id}?stale=1`} className={btnClass("secondary", "sm")}>Follow up</Link>} />);
  }
  if (checkin.data?.status === "pending") rows.push(<Row key="c" title="Daily check-in" note="Takes a minute" action={<Button size="sm" onClick={() => setChecking(true)}>Start</Button>} />);
  if (o && o.due.length > 0) rows.push(<Row key="d" title={`${o.due.length} ${o.due.length === 1 ? "person" : "people"} to get back to`} note="From your network" action={<Link to="/network" className={btnClass("secondary", "sm")}>Open</Link>} />);
  else if (o && toContact > 0) rows.push(<Row key="n" title={`Contact ${toContact} ${toContact === 1 ? "person" : "people"}`} note={`${o.week.outreach} of ${o.week.goals.outreach} done this week`} action={<Link to="/network" className={btnClass("secondary", "sm")}>Pick one</Link>} />);
  return (
    <>
      <Card className="p-5 sm:p-6">
        <h2 className="h-sec m-0 mb-3">When you have a minute</h2>
        {rows.length ? rows : <p className="m-0 border-t border-line pt-4 text-muted">Nothing is waiting on you.</p>}
      </Card>
      {checking && <CheckinWizard onClose={() => setChecking(false)} onAdd={onAdd} />}
    </>
  );
}

export function TodayPage() {
  const [adding, setAdding] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const summary = useQuery({ queryKey: ["summary"], queryFn: api.summary });
  const brief = useQuery({ queryKey: ["brief"], queryFn: api.brief });
  const recent = useQuery({ queryKey: ["applications", "today", "recent"], queryFn: () => api.listApplications({ status: "all" }) });
  const recentEvents = useQuery({ queryKey: ["events", "recent"], queryFn: api.recentEvents });
  const accountsQuery = useQuery({ queryKey: ["mailAccounts"], queryFn: api.mailAccounts });
  const inboxCount = useCounts().inbox;

  const undo = useMutation({
    mutationFn: api.undo,
    onSuccess: (data) => {
      for (const k of ["events", "summary", "applications", "muse"]) void qc.invalidateQueries({ queryKey: [k] });
      toast({ text: `Back to ${STATUS_LABEL[data.status]}` });
    },
    onError: () => toast({ text: "That change can no longer be undone" }),
  });

  const counts = summary.data?.counts ?? {};
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const now = Math.floor(Date.now() / 1000);
  // A change GRU made by itself in the last day can be undone right here, on the application it changed.
  const undoable = new Map((recentEvents.data?.items ?? []).filter((e) => e.auto_applied === 1 && e.undone === 0 && e.type.startsWith("status:")).map((e) => [e.app_id, e.id]));

  const accounts = accountsQuery.data?.accounts ?? [];
  const lastSync = Math.max(0, ...accounts.map((a) => a.last_sync_at ?? 0));
  const first = brief.data ? firstThing(brief.data, inboxCount) : null;
  const focus = useQuery({ queryKey: ["checkin"], queryFn: api.checkin }).data?.answers?.today_focus;

  return (
    <>
      <header className="flex min-h-[116px] flex-wrap items-start justify-between gap-4 lg:min-h-[180px]">
        <div>
          <p className="m-0 text-[16px] font-medium">{formatLong(now)}, Auckland</p>
          <h1 className="h-page m-0 text-[38px] lg:text-[54px]">{greeting()}, Ani</h1>
        </div>
        <div className="hidden gap-3 sm:flex">
          <Button onClick={openSearch}><SearchIcon size={17} />Search</Button>
          <Button variant="primary" onClick={() => setAdding(true)}><PlusIcon size={16} />Add application</Button>
        </div>
      </header>

      {accounts.some((a) => a.status === "needs_reauth") && (
        <Banner tone="red" title="Gmail needs reconnecting." action={<Link to="/settings#s-acc" className={btnClass("secondary", "sm")}>Reconnect</Link>}>GRU can’t see new email until you do.</Banner>
      )}

      {summary.isSuccess && total === 0 ? (
        <>
          <Card>
            <EmptyState title="Let’s set up your pipeline" action={<Button variant="primary" onClick={() => setAdding(true)}><PlusIcon size={16} />Add your first application</Button>}>
              Start with the applications you’ve already sent. When Gmail is connected, GRU will spot replies, interviews and rejections for you.
            </EmptyState>
          </Card>
          <OnboardingCard />
        </>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-6">
            {brief.isPending ? <Card className="min-h-[196px] pt-5"><SkeletonRows rows={2} label="Loading your day" /></Card> : brief.isError ? <Card><ErrorState onRetry={() => brief.refetch()} /></Card> : (
              <Hero
                kicker={first ? "Do this first" : "All clear"}
                title={first?.title ?? "Nothing needs you right now"}
                action={<>
                  {first && <Link to={first.to} className={btnClass("brass", "lg", "flex-1 sm:flex-none")}>{first.button}</Link>}
                </>}
              >
                <p className="m-0">{first?.note ?? "GRU is watching your email and new job ads."}</p>
                {focus && <p className="m-0 mt-1">Your focus today: {focus}</p>}
                <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("gru:voice", { detail: "brief" }))} className="mt-2 cursor-pointer font-semibold text-white underline underline-offset-4">Read my brief aloud</button>
              </Hero>
            )}

            <Card className="grid grid-cols-[repeat(5,minmax(0,1fr))] px-1.5 py-1.5 sm:grid-cols-[1.5fr_repeat(5,minmax(0,1fr))]" aria-label="Where your applications stand">
              <h2 className="m-0 col-span-full px-3.5 pt-3 font-serif text-[20px] font-semibold sm:col-auto sm:self-center sm:pt-0">{summary.data ? `${total} application${s(total)}` : "Applications"}</h2>
              {PIPELINE.map((p, i) => (
                <Link key={p.label} to={`/applications?status=${p.to}`} className={`flex min-w-0 flex-col justify-center py-3 pl-2.5 text-ink no-underline hover:underline sm:border-l sm:border-line sm:py-3.5 sm:pl-5 ${i ? "border-l border-line" : ""}`}>
                  <span className="num text-[30px] leading-none sm:text-[34px]">{summary.data ? p.statuses.reduce((a, x) => a + (counts[x] ?? 0), 0) : "–"}</span>
                  <span className="mt-1.5 truncate text-[13px] sm:text-[15px]">{p.label === "Assessment" ? <><span className="sm:hidden">Tests</span><span className="hidden sm:inline">Assessment</span></> : p.label}</span>
                </Link>
              ))}
            </Card>

            <Card className="p-5 sm:p-6">
              <div className="mb-3 flex items-baseline justify-between gap-4"><h2 className="h-sec m-0">Latest changes</h2><Link to="/applications?tab=tracked" className="lnk">All applications</Link></div>
              {recent.isPending ? <SkeletonRows rows={3} label="Loading latest changes" /> : recent.isError ? <ErrorState onRetry={() => recent.refetch()} /> : (
                <ul className="m-0 list-none p-0">
                  {recent.data.items.slice(0, 6).map((a) => (
                    <li key={a.id} className="flex items-center gap-3 border-t border-line">
                      <Link to={`/applications/${a.id}?status=all`} className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-3.5 text-ink no-underline sm:grid-cols-[minmax(0,1fr)_130px_100px]">
                        <span className="min-w-0"><span className="block truncate text-[16px] font-semibold">{a.company}</span><span className="block truncate text-muted">{a.role ?? "Role not set"}</span></span>
                        <span className="max-sm:order-3 max-sm:hidden"><StatusChip status={a.status} /></span>
                        <span className="text-right text-muted"><span className="block sm:hidden"><StatusChip status={a.status} /></span>{formatRelative(a.last_event_at ?? a.created_at)}</span>
                      </Link>
                      {undoable.has(a.id) && <Button size="sm" disabled={undo.isPending} aria-label={`Undo the change to ${a.company}`} onClick={() => undo.mutate(undoable.get(a.id) as number)}>Undo</Button>}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            <Upcoming />
            <SpareMinute onAdd={() => setAdding(true)} />
            <OnboardingCard />
            <p className="m-0 px-2 text-muted">{accounts.length === 0 ? <><Link to="/settings#s-acc" className="lnk">Connect Gmail</Link> and GRU keeps this page up to date by itself.</> : lastSync > 0 ? `Gmail checked ${formatAgo(lastSync)}.` : ""}</p>
          </div>
        </div>
      )}

      <ApplicationForm open={adding} onClose={() => setAdding(false)} />
    </>
  );
}
