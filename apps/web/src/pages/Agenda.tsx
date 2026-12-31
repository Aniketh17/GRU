// Phase 6: tasks and the weekly review (spec section 21 amendment 2).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { ChevronLeft } from "../components/Icons.tsx";
import { Button, Card, EmptyState, ErrorState, Field, PageHeader, Select, SkeletonRows } from "../components/ui.tsx";
import { useToast } from "../components/Toast.tsx";
import { api, type Task } from "../lib/api.ts";
import { dateInputToEpoch, formatRelative } from "../lib/format.ts";

export function AgendaPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const agenda = useQuery({ queryKey: ["agenda"], queryFn: api.agenda });
  const weekly = useQuery({ queryKey: ["weekly"], queryFn: api.weekly });
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState("2");
  const [kind, setKind] = useState("task");
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["agenda"] });
    qc.invalidateQueries({ queryKey: ["calendar"] });
    qc.invalidateQueries({ queryKey: ["brief"] });
    qc.invalidateQueries({ queryKey: ["weekly"] });
  };
  const add = useMutation({
    mutationFn: () => api.createTask({ title: title.trim(), due_at: dateInputToEpoch(due), priority: Number(priority), kind }),
    onSuccess: () => { setTitle(""); setDue(""); refresh(); },
    onError: () => toast({ text: "Couldn’t add task" }),
  });
  const done = useMutation({ mutationFn: (t: Task) => api.patchTask(t.id, { done: true }), onSuccess: () => { refresh(); toast({ text: "Done" }); } });
  const remove = useMutation({ mutationFn: (t: Task) => api.deleteTask(t.id), onSuccess: refresh });

  const row = (t: Task) => {
    const bits = [t.kind === "call" ? "Call" : t.kind === "interview_prep" ? "Interview prep" : null, t.priority === 1 ? "High priority" : t.priority === 3 ? "Low priority" : null, t.due_at ? `due ${formatRelative(t.due_at).replace(/^(To|Yes)/, (x) => x.toLowerCase())}` : null].filter(Boolean);
    return (
      <li key={t.id} className="flex items-center gap-4 border-t border-line py-3">
        <input type="checkbox" checked={false} onChange={() => done.mutate(t)} aria-label={`Complete ${t.title}`} />
        <span className="min-w-0 flex-1"><span className="block text-[16px] font-semibold break-words">{t.title}</span>{bits.length > 0 && <span className="block text-muted">{bits.join(", ").replace(/^./, (c) => c.toUpperCase())}</span>}</span>
        <Button size="sm" variant="quiet" aria-label={`Delete ${t.title}`} onClick={() => remove.mutate(t)}>Delete</Button>
      </li>
    );
  };
  const section = (label: string, items: Task[]) => items.length > 0 && (
    <section key={label} className="px-5 pb-4 sm:px-6"><h2 className="h-sec m-0 pt-5 pb-3">{label}</h2><ul className="m-0 list-none p-0">{items.map(row)}</ul></section>
  );
  const a = agenda.data;
  const w = weekly.data;
  const empty = a && a.overdue.length + a.today.length + a.upcoming.length + a.someday.length === 0;

  return (
    <>
      <PageHeader title="Tasks" subtitle="Small things to remember. Ones with a date also show in your calendar." back={<Link to="/calendar" className="lnk inline-flex min-h-11 items-center gap-1.5"><ChevronLeft size={16} />Calendar</Link>} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="p-5 sm:p-6">
            <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (title.trim()) add.mutate(); }}>
              <Field label="New task" value={title} maxLength={300} placeholder="Call the recruiter back" onChange={(e) => setTitle(e.target.value)} />
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
                <Select label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}><option value="1">High</option><option value="2">Normal</option><option value="3">Low</option></Select>
                <Select label="Type" value={kind} onChange={(e) => setKind(e.target.value)}><option value="task">Task</option><option value="call">Call</option><option value="interview_prep">Interview prep</option></Select>
              </div>
              <div><Button variant="primary" type="submit" disabled={!title.trim() || add.isPending}>Add task</Button></div>
            </form>
          </Card>
          <Card>
            {agenda.isPending ? <div className="pt-2"><SkeletonRows rows={3} label="Loading tasks" /></div> : agenda.isError || !a ? <ErrorState onRetry={() => agenda.refetch()} /> : empty ? <EmptyState title="Nothing to do">Add a task above, or ask GRU to add one for you.</EmptyState> : (
              <>{section("Overdue", a.overdue)}{section("Today", a.today)}{section("Next 7 days", a.upcoming)}{section("Later", a.someday)}</>
            )}
          </Card>
        </div>
        {w && (
          <Card className="p-5 sm:p-6">
            <h2 className="h-sec m-0">Your last 7 days</h2>
            <p className="m-0 mt-1.5 mb-4">{w.focus}</p>
            <dl className="m-0">
              {([
                ["Applications sent", w.applications_added], ["Heard back, last 28 days", w.response_rate === null ? "–" : `${w.response_rate}%`], ["Interviews booked", w.interviews_booked],
                ["Jobs from alerts", w.jobs_from_alerts], ["Rejections", w.rejections], ["Offers", w.offers], ["Tasks done", w.tasks_done], ["Check-ins", w.checkins_done],
              ] as const).map(([l, n]) => <div key={l} className="flex items-baseline justify-between gap-4 border-t border-line py-2.5"><dt>{l}</dt><dd className="num m-0 text-[20px]">{n}</dd></div>)}
            </dl>
          </Card>
        )}
      </div>
    </>
  );
}
