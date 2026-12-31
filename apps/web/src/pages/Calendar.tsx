// Calendar: everything with a date in one place (interviews + meeting links, deadlines found in emails, tasks, job closing dates),
// plus a private feed to subscribe to from Apple / Google Calendar.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Modal } from "../components/Dialog.tsx";
import { ChevronLeft, ChevronRight, PlusIcon } from "../components/Icons.tsx";
import { useToast } from "../components/Toast.tsx";
import { Bead, Button, btnClass, Card, ErrorState, Field, PageHeader, Select, SkeletonRows, cx } from "../components/ui.tsx";
import { api, type CalendarItem } from "../lib/api.ts";
import { dateInputToEpoch, formatRelative, formatTime, localDateTimeToEpoch, localDay } from "../lib/format.ts";

const DOT: Record<CalendarItem["kind"], string> = { interview: "bg-purple", deadline: "bg-amber", task: "bg-accent", closing: "bg-blue" };
const KIND_LABEL: Record<CalendarItem["kind"], string> = { interview: "Interview", deadline: "Deadline", task: "Task", closing: "Last day to apply" };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const monthLabel = (y: number, m: number) => new Intl.DateTimeFormat("en-NZ", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m, 1)));
const dayLabel = (d: string) => new Intl.DateTimeFormat("en-NZ", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

export function CalendarPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const today = localDay(Math.floor(Date.now() / 1000));
  const [ty, tm] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1];
  const [ym, setYm] = useState({ y: ty, m: tm });
  const [selected, setSelected] = useState(today);
  const [adding, setAdding] = useState(false);

  const days = useMemo(() => {
    const first = Date.UTC(ym.y, ym.m, 1);
    const dow = (new Date(first).getUTCDay() + 6) % 7;
    return Array.from({ length: 42 }, (_, i) => new Date(first + (i - dow) * 86400000).toISOString().slice(0, 10));
  }, [ym]);
  const from = localDateTimeToEpoch(`${days[0]}T00:00`) ?? 0;
  const to = (localDateTimeToEpoch(`${days[41]}T23:59`) ?? 0) + 60;

  const q = useQuery({ queryKey: ["calendar", from, to], queryFn: () => api.calendar(from, to) });
  const byDay = useMemo(() => {
    const m = new Map<string, CalendarItem[]>();
    for (const it of q.data?.items ?? []) {
      const d = localDay(it.start);
      m.set(d, [...(m.get(d) ?? []), it]);
    }
    return m;
  }, [q.data]);

  const refresh = () => { qc.invalidateQueries({ queryKey: ["calendar"] }); qc.invalidateQueries({ queryKey: ["brief"] }); qc.invalidateQueries({ queryKey: ["agenda"] }); };
  const doneDeadline = useMutation({ mutationFn: (v: { id: number; done: boolean }) => api.setDeadlineDone(v.id, v.done), onSuccess: refresh });
  const doneTask = useMutation({ mutationFn: (id: number) => api.patchTask(id, { done: true }), onSuccess: () => { refresh(); toast({ text: "Done" }); } });
  const step = (n: number) => setYm((c) => { const d = new Date(Date.UTC(c.y, c.m + n, 1)); return { y: d.getUTCFullYear(), m: d.getUTCMonth() }; });
  const list = (byDay.get(selected) ?? []).slice().sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.start - b.start);

  const agenda = useQuery({ queryKey: ["agenda"], queryFn: api.agenda });
  const tasks = agenda.data ? [...agenda.data.overdue, ...agenda.data.today, ...agenda.data.upcoming, ...agenda.data.someday] : [];
  const items = q.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Calendar"
        subtitle="Interviews, deadlines and closing dates. GRU fills this in from your email."
        actions={<><Button onClick={() => { setYm({ y: ty, m: tm }); setSelected(today); }}>Today</Button><Button variant="primary" onClick={() => setAdding(true)}><PlusIcon size={16} />Add event</Button></>}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-3 sm:p-6">
          <div className="mb-3 flex items-center justify-between gap-3 px-1">
            <h2 className="h-item m-0 !text-[25px]">{monthLabel(ym.y, ym.m)}</h2>
            <div className="flex gap-2.5">
              <Button className="!w-11 !px-0" aria-label="Previous month" onClick={() => step(-1)}><ChevronLeft size={17} /></Button>
              <Button className="!w-11 !px-0" aria-label="Next month" onClick={() => step(1)}><ChevronRight size={17} /></Button>
            </div>
          </div>
          <div className="grid grid-cols-7 text-muted">{WEEKDAYS.map((w) => <span key={w} className="py-2 text-center text-[14px] lg:pl-2.5 lg:text-left">{w}</span>)}</div>
          <div className="grid grid-cols-7">
            {days.map((d) => {
              const list = byDay.get(d) ?? [];
              const inMonth = Number(d.slice(5, 7)) - 1 === ym.m;
              return (
                <button
                  key={d} type="button" aria-pressed={d === selected} onClick={() => setSelected(d)}
                  aria-label={`${dayLabel(d)}${list.length ? `, ${list.length} item${list.length === 1 ? "" : "s"}` : ""}`}
                  className={cx("flex min-h-[52px] min-w-0 cursor-pointer flex-col items-center gap-1 rounded-[14px] p-1.5 lg:min-h-[96px] lg:items-stretch lg:p-2", d === selected ? "well" : "hover:bg-line", !inMonth && "text-muted opacity-60")}
                >
                  <span className={cx("grid size-7 place-items-center rounded-full text-[15px] tabular-nums", d === today && "akey font-semibold")}>{Number(d.slice(8))}</span>
                  <span className="flex gap-1 lg:hidden">{list.slice(0, 3).map((it) => <Bead key={it.key} tone={DOT[it.kind]} className="!size-[7px]" />)}</span>
                  <span className="hidden min-w-0 flex-col gap-0.5 text-left lg:flex">
                    {list.slice(0, 2).map((it) => <span key={it.key} className={cx("flex min-w-0 items-center gap-1.5 text-[13.5px] leading-tight", it.state === "done" && "text-muted line-through")}><Bead tone={DOT[it.kind]} className="!size-[7px]" /><span className="truncate">{it.kind === "interview" ? (it.company ?? it.title) : it.title}</span></span>)}
                    {list.length > 2 && <span className="text-[13.5px] text-muted">{list.length - 2} more</span>}
                  </span>
                </button>
              );
            })}
          </div>
          <ul className="m-0 mt-3 flex list-none flex-wrap gap-x-5 gap-y-1 border-t border-line px-1 pt-4 pb-0 text-muted">
            {(Object.keys(DOT) as CalendarItem["kind"][]).map((k) => <li key={k} className="flex items-center gap-2"><Bead tone={DOT[k]} />{KIND_LABEL[k]}</li>)}
          </ul>
        </Card>

        <div className="flex min-w-0 flex-col gap-6">
          <Card className="p-5 sm:p-6" aria-live="polite">
            <h2 className="h-sec m-0 mb-3">{dayLabel(selected)}</h2>
            {q.isPending ? <SkeletonRows rows={2} label="Loading calendar" /> : q.isError ? <ErrorState onRetry={() => q.refetch()} /> : list.length === 0 ? (
              <p className="m-0 border-t border-line pt-4 text-muted">Nothing on this day.{items.length === 0 ? " Interviews and deadlines appear here as they arrive." : ""}</p>
            ) : (
              <ul className="m-0 list-none p-0">
                {list.map((it) => (
                  <li key={it.key} className="flex flex-col gap-3 border-t border-line py-4 last:pb-0">
                    <div className="flex gap-3">
                      <Bead tone={DOT[it.kind]} className="mt-[7px]" />
                      <div className="min-w-0">
                        <p className={cx("m-0 text-[16px] font-semibold break-words", it.state === "done" && "text-muted line-through")}>{it.title}</p>
                        <p className="m-0 text-muted">{KIND_LABEL[it.kind]}, {it.all_day ? "all day" : formatTime(it.start)}</p>
                        {it.state === "proposed" && <p className="m-0 text-amber-text">Found in an email. Please check it.</p>}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2.5 pl-[21px]">
                      {it.link && <a href={it.link.url} target="_blank" rel="noopener noreferrer" className={btnClass("primary", "sm")}>Join {it.link.kind}</a>}
                      {it.app_id && <Link to={`/applications/${it.app_id}?status=all`} className={btnClass("secondary", "sm")}>Open application</Link>}
                      {it.job_id && <Link to={`/jobs/${it.job_id}`} className={btnClass("secondary", "sm")}>Open job</Link>}
                      {it.kind === "deadline" && <Button size="sm" onClick={() => doneDeadline.mutate({ id: it.ref_id, done: it.state !== "done" })}>{it.state === "done" ? "Not done" : "Mark done"}</Button>}
                      {it.kind === "task" && it.state !== "done" && <Button size="sm" onClick={() => doneTask.mutate(it.ref_id)}>Mark done</Button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-5 sm:p-6">
            <div className="mb-3 flex items-baseline justify-between gap-4"><h2 className="h-sec m-0">Tasks</h2><Link to="/agenda" className="lnk">All tasks</Link></div>
            {tasks.length === 0 ? <p className="m-0 border-t border-line pt-4 text-muted">Nothing to do.</p> : tasks.slice(0, 5).map((t) => (
              <label key={t.id} className="flex min-h-11 cursor-pointer items-center gap-3 border-t border-line py-2.5">
                <input type="checkbox" checked={false} onChange={() => doneTask.mutate(t.id)} aria-label={`Complete ${t.title}`} />
                <span className="min-w-0 flex-1 font-medium break-words">{t.title}</span>
                {t.due_at && <span className="flex-none text-muted">{formatRelative(t.due_at)}</span>}
              </label>
            ))}
          </Card>
        </div>
      </div>

      <FeedCard />
      {adding && <AddEvent defaultDate={selected} onClose={() => setAdding(false)} onDone={refresh} />}
    </>
  );
}

function FeedCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const feed = useQuery({ queryKey: ["calendar-feed"], queryFn: api.calendarFeed });
  const reset = useMutation({ mutationFn: api.resetCalendarFeed, onSuccess: (d) => { qc.setQueryData(["calendar-feed"], d); toast({ text: "New link created. The old one no longer works." }); } });
  const url = feed.data?.url ?? "";
  return (
    <Card className="flex flex-wrap items-start justify-between gap-6 p-5 sm:p-6" aria-labelledby="cal-feed">
      <div className="max-w-[58ch] min-w-0 flex-[1_1_320px]">
        <h2 id="cal-feed" className="h-sec m-0">See this in your phone’s calendar</h2>
        <p className="m-0 mt-1 text-muted">Apple or Google Calendar can follow a private link, so interviews and deadlines show up next to everything else. Anyone with the link can see your event titles, so keep it to yourself.</p>
        <button type="button" className="lnk mt-2 min-h-11 cursor-pointer" onClick={() => reset.mutate()} disabled={reset.isPending}>Make a new link and turn the old one off</button>
      </div>
      {url && (
        <div className="flex flex-wrap gap-3">
          <a href={url.replace(/^https?:/, "webcal:")} className={btnClass()}>Add to Apple Calendar</a>
          <Button onClick={() => { void navigator.clipboard?.writeText(url).then(() => toast({ text: "Link copied. In Google Calendar choose Add calendar, then From URL." })).catch(() => toast({ text: "Couldn’t copy" })); }}>Copy link for Google</Button>
        </div>
      )}
    </Card>
  );
}

function AddEvent({ defaultDate, onClose, onDone }: { defaultDate: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState("");
  const [kind, setKind] = useState("task");
  const save = useMutation({
    mutationFn: () => api.createTask({ title: title.trim(), due_at: time ? localDateTimeToEpoch(`${date}T${time}`) : dateInputToEpoch(date), kind }),
    onSuccess: () => { toast({ text: "Added to your calendar" }); onDone(); onClose(); },
    onError: () => toast({ text: "Couldn’t add the event" }),
  });
  return (
    <Modal open onClose={onClose} title="Add event">
      <Field label="What is it?" value={title} maxLength={300} placeholder="Call recruiter, career fair, send follow-up…" onChange={(e) => setTitle(e.target.value)} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <Field label="Time (optional)" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
      </div>
      <Select label="Type" value={kind} onChange={(e) => setKind(e.target.value)}><option value="task">Task</option><option value="call">Call</option><option value="interview_prep">Interview prep</option></Select>
      <Button variant="primary" disabled={!title.trim() || !date || save.isPending} onClick={() => save.mutate()}>Add</Button>
    </Modal>
  );
}
