// Network (Revamp 3E): build relationships before you need them. Companies to learn about, people to ask about their work,
// curiosity-first drafts, follow-up reminders and weekly goals. GRU never contacts anyone: you do, GRU keeps track.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { Modal } from "../components/Dialog.tsx";
import { PlusIcon } from "../components/Icons.tsx";
import { useToast } from "../components/Toast.tsx";
import { Button, btnClass, Card, EmptyState, ErrorState, Field, PageHeader, Pill, Row, SectionTitle, Segmented, Select, SelectBox, SkeletonRows, TextArea, cx } from "../components/ui.tsx";
import { api, type NetCompany, type NetPerson } from "../lib/api.ts";
import { sweepBigFeeds } from "../lib/feedsweep.ts";
import { formatRelative, formatShort } from "../lib/format.ts";
import { Recruiters } from "./People.tsx";

const CO_STATUS: [string, string][] = [["not_contacted", "Not contacted"], ["researching", "Researching"], ["contacted", "Contacted"], ["conversation", "In conversation"], ["referral", "Referral"], ["applied", "Applied"]];
const STAGES: [string, string][] = [["to_reach", "To reach out"], ["drafted", "Message drafted"], ["sent", "Sent"], ["replied", "Replied"], ["call_booked", "Call booked"], ["call_done", "Call done"], ["thanked", "Thank-you sent"]];
const feedLabel = (c: NetCompany): string =>
  c.feed.status === "found" || c.feed.status === "big" ? `${c.feed.open ?? 0} open job${c.feed.open === 1 ? "" : "s"}`
  : c.feed.status === "elsewhere" ? "GRU can’t read their careers page"
  : c.feed.status === "none" ? "No careers page found"
  : c.feed.status === "error" ? "Careers page not answering" : "Looking for their careers page";
const label = (list: [string, string][], k: string): string => list.find(([x]) => x === k)?.[1] ?? k;
const TABS = [{ key: "week", label: "This week" }, { key: "people", label: "People" }, { key: "companies", label: "Companies" }, { key: "recruiters", label: "Recruiters" }] as const;

export function NetworkPage() {
  const [params, setParams] = useSearchParams();
  const [personId, setPersonId] = useState<number | null>(null);
  const tab = TABS.find((t) => t.key === params.get("tab"))?.key ?? "week";
  const setTab = (k: string) => setParams(k === "week" ? {} : { tab: k }, { replace: true });
  useEffect(() => {
    const p = Number(params.get("person"));
    if (p > 0) { setPersonId(p); setParams({ tab: "people" }, { replace: true }); }
  }, [params, setParams]);
  return (
    <>
      <PageHeader title="Network" subtitle="Ask people about their work, not for a job. GRU keeps track and writes a first draft; you send it." />
      <Segmented label="Network sections" items={TABS} value={tab} onChange={setTab} />
      {tab === "week" && <Week onOpen={setPersonId} />}
      {tab === "companies" && <Companies onOpenPerson={setPersonId} />}
      {tab === "people" && <People onOpen={setPersonId} />}
      {tab === "recruiters" && <Recruiters />}
      {personId !== null && <PersonDialog id={personId} onClose={() => setPersonId(null)} />}
    </>
  );
}

function Meter({ name, value, goal }: { name: string; value: number; goal: number }) {
  const pct = goal > 0 ? Math.min(100, Math.round((value / goal) * 100)) : 0;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-4"><span className="text-[16px]">{name}</span><span className="num text-[20px]">{value} of {goal}</span></div>
      <span className="bar block" aria-hidden="true"><span className="bar-fill block" style={{ width: `${pct}%` }} /></span>
    </div>
  );
}

function Week({ onOpen }: { onOpen: (id: number) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["net", "overview"], queryFn: api.netOverview });
  const [goals, setGoals] = useState<{ outreach: number; conversations: number } | null>(null);
  const save = useMutation({ mutationFn: api.netGoals, onSuccess: () => { setGoals(null); void qc.invalidateQueries({ queryKey: ["net"] }); toast({ text: "Goals saved" }); } });
  if (q.isPending) return <Card className="pt-2"><SkeletonRows rows={3} label="Loading your week" /></Card>;
  const o = q.data;
  if (!o) return <Card><ErrorState onRetry={() => q.refetch()} /></Card>;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <Card>
        <SectionTitle>People to get back to</SectionTitle>
        <div className="px-5 pb-3 sm:px-6">
          {o.due.length === 0 ? <p className="m-0 border-t border-line py-4 text-muted">Nobody is waiting on you. A good next step is one new person at a company you like.</p> : o.due.map((p) => (
            <Row key={p.id} title={p.name} note={[p.role, p.company].filter(Boolean).join(" at ") || label(STAGES, p.stage)} action={<><span className="text-muted">{label(STAGES, p.stage)}</span><Button size="sm" aria-label={`Open ${p.name}`} onClick={() => onOpen(p.id)}>Open</Button></>} />
          ))}
        </div>
      </Card>
      <Card className="flex flex-col gap-6 p-5 sm:p-6">
        <div><h2 className="h-sec m-0">Your goals this week</h2>{o.week.streak > 1 && <p className="m-0 text-muted">{o.week.streak} weeks in a row so far</p>}</div>
        <Meter name="New people contacted" value={o.week.outreach} goal={o.week.goals.outreach} />
        <Meter name="Conversations" value={o.week.conversations} goal={o.week.goals.conversations} />
        <Meter name="Companies on your list" value={o.companies.total} goal={o.companies.target} />
        <div><Button onClick={() => setGoals(o.week.goals)}>Change goals</Button></div>
      </Card>
      {goals && (
        <Modal open onClose={() => setGoals(null)} title="Weekly goals">
          <Field label="New people to contact" type="number" min={0} max={50} value={goals.outreach} onChange={(e) => setGoals({ ...goals, outreach: Number(e.target.value) })} />
          <Field label="Conversations" type="number" min={0} max={20} value={goals.conversations} onChange={(e) => setGoals({ ...goals, conversations: Number(e.target.value) })} />
          <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate(goals)}>Save goals</Button>
        </Modal>
      )}
    </div>
  );
}

function Companies({ onOpenPerson }: { onOpenPerson: (id: number) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["net", "companies"], queryFn: api.netCompanies });
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<NetCompany | null>(null);
  const [starter, setStarter] = useState(false);
  const done = () => qc.invalidateQueries({ queryKey: ["net"] });
  const run = useMutation({ mutationFn: async () => { const r = await api.feedsRun(); await sweepBigFeeds(true).catch(() => 0); return r; }, onSuccess: () => { done(); qc.invalidateQueries({ queryKey: ["jobs"] }); toast({ text: "Checked. New roles that fit appear in Apply today." }); }, onError: () => toast({ text: "Couldn’t check right now" }) });
  const set = useMutation({ mutationFn: (v: { id: number; status: string }) => api.netPatchCompany(v.id, { status: v.status }), onSuccess: done });
  const items = q.data?.items ?? [];
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <Button variant="primary" onClick={() => setAdding(true)}><PlusIcon size={16} />Add companies</Button>
        <Button onClick={() => setStarter(true)}>Starter ideas</Button>
        <Button onClick={() => run.mutate()} disabled={run.isPending}>{run.isPending ? "Checking…" : "Check for jobs now"}</Button>
      </div>
      {q.isPending ? <Card className="pt-2"><SkeletonRows rows={3} label="Loading companies" /></Card> : q.isError ? <Card><ErrorState onRetry={() => q.refetch()} /></Card> : items.length === 0 ? (
        <Card><EmptyState title="Start your list of companies">Add places you’d love to work, or begin with the starter ideas. GRU checks their careers pages for you.</EmptyState></Card>
      ) : (
        <Card className="px-5 pb-2 sm:px-6">
          <FeedSummary items={items} />
          {items.map((c) => (
            <Row key={c.id} title={<button type="button" onClick={() => setOpen(c)} className="cursor-pointer text-left font-semibold hover:underline">{c.name}</button>}
              note={<>{c.people > 0 && `${c.people} ${c.people === 1 ? "person" : "people"}, `}{feedLabel(c)}</>}
              action={<>{c.open_jobs > 0 && <Pill tone="accent">{c.open_jobs} for you</Pill>}<SelectBox raised aria-label={`Status for ${c.name}`} value={c.status} onChange={(e) => set.mutate({ id: c.id, status: e.target.value })} className="!min-h-10">{CO_STATUS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectBox></>} />
          ))}
        </Card>
      )}
      {adding && <AddCompanies onClose={() => setAdding(false)} onDone={done} />}
      {starter && <Starter existing={items.map((c) => c.name.toLowerCase())} onClose={() => setStarter(false)} onDone={done} />}
      {open && <CompanyDialog company={open} onClose={() => setOpen(null)} onOpenPerson={(id) => { setOpen(null); onOpenPerson(id); }} />}
    </>
  );
}

function AddCompanies({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [text, setText] = useState("");
  const names = [...new Set(text.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean))];
  const save = useMutation({ mutationFn: () => api.netBulk(names), onSuccess: (r) => { toast({ text: `Added ${r.added}` }); onDone(); onClose(); } });
  return (
    <Modal open onClose={onClose} title="Add companies">
      <TextArea label="One company per line (or comma-separated)" rows={7} value={text} onChange={(e) => setText(e.target.value)} />
      <Button variant="primary" disabled={names.length === 0 || save.isPending} onClick={() => save.mutate()}>Add {names.length || ""} {names.length === 1 ? "company" : "companies"}</Button>
    </Modal>
  );
}

function Starter({ existing, onClose, onDone }: { existing: string[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const q = useQuery({ queryKey: ["net", "starter"], queryFn: api.netStarter });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const save = useMutation({ mutationFn: (names: string[]) => api.netBulk(names, "starter"), onSuccess: (r) => { toast({ text: `Added ${r.added}. GRU will look for their job feeds automatically.` }); onDone(); onClose(); } });
  const fresh = (list: string[] | undefined) => (list ?? []).filter((n) => !existing.includes(n.toLowerCase()));
  const startups = fresh(q.data?.startups);
  const toggle = (n: string) => setPicked((s) => { const x = new Set(s); if (x.has(n)) x.delete(n); else x.add(n); return x; });
  return (
    <Modal open onClose={onClose} title="Starter ideas">
      <p className="m-0 text-muted">{q.data?.note ?? "Loading…"} Check each one is a fit and still active before reaching out.</p>
      {startups.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] well p-3">
          <span className=""><strong>NZ startups and tech companies</strong> ({startups.length}): GRU checks each for open roles.</span>
          <Button size="sm" variant="primary" disabled={save.isPending} onClick={() => save.mutate(startups)}>Add all {startups.length}</Button>
        </div>
      )}
      <ul className="m-0 grid max-h-[40dvh] list-none grid-cols-2 gap-1 overflow-y-auto p-0">
        {[...startups, ...fresh(q.data?.items).filter((n) => !startups.includes(n))].map((n) => (
          <li key={n}><label className="flex items-center gap-2 "><input type="checkbox" checked={picked.has(n)} onChange={() => toggle(n)} />{n}</label></li>
        ))}
      </ul>
      <Button variant="primary" disabled={picked.size === 0 || save.isPending} onClick={() => save.mutate([...picked])}>Add {picked.size} selected</Button>
    </Modal>
  );
}

function CompanyDialog({ company, onClose, onOpenPerson }: { company: NetCompany; onClose: () => void; onOpenPerson: (id: number) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["net", "people", company.id], queryFn: () => api.netPeople(company.id) });
  const [f, setF] = useState({ name: "", role: "", url: "", how: "" });
  const add = useMutation({
    mutationFn: () => api.netAddPerson({ company_id: company.id, name: f.name, ...(f.role ? { role: f.role } : {}), ...(f.url ? { url: f.url } : {}), ...(f.how ? { how: f.how } : {}) }),
    onSuccess: () => { setF({ name: "", role: "", url: "", how: "" }); qc.invalidateQueries({ queryKey: ["net"] }); toast({ text: "Person added" }); },
    onError: () => toast({ text: "Couldn’t add. The profile link must be a full https:// address." }),
  });
  const del = useMutation({ mutationFn: () => api.netDeleteCompany(company.id), onSuccess: () => { qc.invalidateQueries({ queryKey: ["net"] }); onClose(); } });
  const q1 = encodeURIComponent(company.name);
  const li = (kw: string) => `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${company.name} ${kw}`)}`;
  return (
    <Modal open onClose={onClose} title={company.name} wide>
      {company.why && <p className="m-0">{company.why}</p>}
      {company.about && <p className="m-0">{company.about} <span className="text-muted">(from their website)</span></p>}
      <p className="m-0 text-muted">{feedLabel(company)}{company.open_jobs > 0 ? `, ${company.open_jobs} fit your search` : ""}.{company.careers_url && <> <a href={company.careers_url} target="_blank" rel="noopener noreferrer" className="lnk">Careers page</a></>}</p>
      <CompanyLinks company={company} />
      <div>
        <h3 className="m-0 mb-2.5 text-[16px] font-semibold">Find people on LinkedIn</h3>
        <div className="flex flex-wrap gap-2">
          {[["Engineers", "engineer"], ["Data / AI", "data scientist OR machine learning"], ["Managers", "engineering manager"], ["Founders", "founder OR CTO"], ["Grads", "graduate"]].map(([name, kw]) => (
            <a key={name} href={li(kw as string)} target="_blank" rel="noopener noreferrer" className={btnClass("secondary","sm")}>{name}</a>
          ))}
          <a href={`https://www.google.com/search?q=${q1}+engineering+blog`} target="_blank" rel="noopener noreferrer" className={btnClass("secondary","sm")}>Their engineering blog</a>
        </div>
      </div>
      <div>
        <h3 className="m-0 mb-1 text-[16px] font-semibold">People here</h3>
        {(q.data?.items ?? []).length === 0 ? <p className="m-0 text-muted">Nobody yet. Add someone you found.</p> : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">{q.data?.items.map((p) => <li key={p.id}><button type="button" onClick={() => onOpenPerson(p.id)} className="cursor-pointer lnk">{p.name}</button> <span className="text-muted">{p.role ? `${p.role}, ` : ""}{label(STAGES, p.stage).toLowerCase()}</span></li>)}</ul>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Their name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Field label="Their role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} />
        <Field label="Profile link (optional)" type="url" placeholder="https://" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
        <Field label="How you found them (optional)" value={f.how} onChange={(e) => setF({ ...f, how: e.target.value })} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={!f.name.trim() || add.isPending} onClick={() => add.mutate()}>Add person</Button>
        <Button variant="danger" onClick={() => del.mutate()}>Remove company</Button>
      </div>
    </Modal>
  );
}

function People({ onOpen }: { onOpen: (id: number) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["net", "people", "all"], queryFn: () => api.netPeople() });
  const [stage, setStage] = useState("");
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ name: "", role: "", company: "" });
  const co = useQuery({ queryKey: ["net", "companies"], queryFn: api.netCompanies });
  const add = useMutation({
    mutationFn: async () => {
      const match = co.data?.items.find((c) => c.name.toLowerCase() === f.company.trim().toLowerCase());
      const cid = match?.id ?? (f.company.trim() ? (await api.netAddCompany({ name: f.company.trim() })).id : undefined);
      return api.netAddPerson({ name: f.name, ...(f.role ? { role: f.role } : {}), ...(cid ? { company_id: cid } : {}) });
    },
    onSuccess: () => { setF({ name: "", role: "", company: "" }); setAdding(false); qc.invalidateQueries({ queryKey: ["net"] }); toast({ text: "Person added" }); },
  });
  const items = (q.data?.items ?? []).filter((p) => !stage || p.stage === stage);
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <Button variant="primary" onClick={() => setAdding(true)}><PlusIcon size={16} />Add person</Button>
        <SelectBox raised aria-label="Stage" value={stage} onChange={(e) => setStage(e.target.value)}><option value="">Everyone</option>{STAGES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectBox>
      </div>
      {q.isPending ? <Card className="pt-2"><SkeletonRows rows={3} label="Loading people" /></Card> : q.isError ? <Card><ErrorState onRetry={() => q.refetch()} /></Card> : items.length === 0 ? (
        <Card><EmptyState title={stage ? "Nobody at this stage" : "No one here yet"}>{stage ? "Choose another stage to see more people." : "Find two people at a company who do the work you’re curious about. GRU writes a short first message for you to send."}</EmptyState></Card>
      ) : (
        <Card className="px-5 sm:px-6">
          {items.map((p, i) => (
            <Row key={p.id} className={i === 0 ? "border-t-0" : ""} title={p.name} note={[p.role, p.company].filter(Boolean).join(" at ") || "No details yet"}
              action={<><span className="text-right text-muted">{label(STAGES, p.stage)}{p.next_followup_at && <span className="block">Follow up {formatShort(p.next_followup_at)}</span>}</span><Button size="sm" aria-label={`Open ${p.name}`} onClick={() => onOpen(p.id)}>Open</Button></>} />
          ))}
        </Card>
      )}
      {adding && (
        <Modal open onClose={() => setAdding(false)} title="Add person">
          <Field label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Field label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} />
          <Field label="Company" value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} />
          <Button variant="primary" disabled={!f.name.trim() || add.isPending} onClick={() => add.mutate()}>Add</Button>
        </Modal>
      )}
    </>
  );
}

const TOUCHES: [string, string][] = [["sent", "I sent a message"], ["reply", "They replied"], ["call", "We talked"], ["thanks", "I sent a thank-you"], ["note", "Add a note"]];
const DRAFTS: [string, string][] = [["connect", "Connection note"], ["coffee", "Coffee-chat request"], ["followup", "Follow-up nudge"], ["thanks", "Thank-you"], ["questions", "Questions to ask"]];

function PersonDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["net", "person", id], queryFn: () => api.netPerson(id) });
  const [kind, setKind] = useState("connect");
  const [polish, setPolish] = useState(false);
  const [draft, setDraft] = useState<{ text: string; limit: number | null; source: string; note: string | null } | null>(null);
  const [note, setNote] = useState("");
  const done = () => qc.invalidateQueries({ queryKey: ["net"] });
  const gen = useMutation({ mutationFn: () => api.netDraft(id, { kind, polish }), onSuccess: setDraft, onError: () => toast({ text: "Couldn’t write a draft" }) });
  const touch = useMutation({
    mutationFn: (k: string) => api.netTouch(id, { kind: k, ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: () => { setNote(""); done(); toast({ text: "Logged" }); },
  });
  const patch = useMutation({ mutationFn: (d: { stage?: string; warmth?: number; next_followup_at?: number | null }) => api.netPatchPerson(id, d), onSuccess: done });
  const del = useMutation({ mutationFn: () => api.netDeletePerson(id), onSuccess: () => { done(); onClose(); } });
  const p = q.data;
  const copy = (t: string) => { void navigator.clipboard?.writeText(t).then(() => { toast({ text: "Copied. Paste it into LinkedIn or email yourself." }); if (p?.stage === "to_reach") patch.mutate({ stage: "drafted" }); }).catch(() => toast({ text: "Couldn’t copy" })); };
  return (
    <Modal open onClose={onClose} title={p?.name ?? "Person"} wide>
      {!p ? <SkeletonRows rows={3} label="Loading" /> : (
        <>
          <p className="m-0 text-muted">{[p.role, p.company].filter(Boolean).join(" at ")}{p.url && <> <a href={p.url} target="_blank" rel="noopener noreferrer" className="lnk">Open profile</a></>}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select label="Stage" value={p.stage} onChange={(e) => patch.mutate({ stage: e.target.value })}>{STAGES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
            <Select label="Warmth" value={String(p.warmth)} onChange={(e) => patch.mutate({ warmth: Number(e.target.value) })}><option value="1">Cold</option><option value="2">Warm</option><option value="3">Hot</option></Select>
            <Select label="Remind me" value="" onChange={(e) => e.target.value && patch.mutate({ next_followup_at: e.target.value === "off" ? null : Math.floor(Date.now() / 1000) + Number(e.target.value) * 86400 })}>
              <option value="">{p.next_followup_at ? `Due ${formatShort(p.next_followup_at)}` : "No reminder"}</option><option value="2">In 2 days</option><option value="7">In a week</option><option value="14">In 2 weeks</option><option value="off">Clear</option>
            </Select>
          </div>

          <div className="flex flex-col gap-4 rounded-[14px] border border-line p-5">
            <h3 className="m-0 text-[16px] font-semibold">Write a message</h3>
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-48"><Select label="Kind" value={kind} onChange={(e) => { setKind(e.target.value); setDraft(null); }}>{DRAFTS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
              <label className="flex items-center min-h-11 gap-2.5"><input type="checkbox" checked={polish} onChange={(e) => setPolish(e.target.checked)} />Polish with AI</label>
              <Button size="sm" variant="primary" disabled={gen.isPending} onClick={() => gen.mutate()}>Draft it</Button>
            </div>
            {draft && (
              <>
                <TextArea label={draft.source === "ai" ? "Draft (polished by AI, edit freely)" : "Draft (edit freely)"} rows={kind === "connect" ? 4 : 8} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={() => copy(draft.text)}>Copy</Button>
                  {draft.limit && <span className={cx(draft.text.length > draft.limit ? "text-red-text" : "text-muted")}>{draft.text.length}/{draft.limit}</span>}
                  {draft.note && <span className="text-muted">{draft.note}</span>}
                </div>
              </>
            )}
            <p className="m-0 text-muted">GRU never sends anything. Paste it into LinkedIn or an email yourself.</p>
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="m-0 text-[16px] font-semibold">What happened?</h3>
            <TextArea label="Notes from the conversation" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex flex-wrap gap-2">{TOUCHES.map(([k, v]) => <Button key={k} size="sm" disabled={touch.isPending || (k === "note" && !note.trim())} onClick={() => touch.mutate(k)}>{v}</Button>)}</div>
            {p.touches.length > 0 && (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {p.touches.map((t) => <li key={t.id} className="text-ink-2"><strong className="font-semibold">{TOUCHES.find(([k]) => k === t.kind)?.[1] ?? t.kind}</strong>, {formatRelative(t.at).toLowerCase()}{t.note ? <span className="block whitespace-pre-wrap text-muted">{t.note}</span> : null}</li>)}
              </ul>
            )}
          </div>
          <div><Button variant="danger" onClick={() => del.mutate()}>Remove this person</Button></div>
        </>
      )}
    </Modal>
  );
}

export type { NetPerson };

function FeedSummary({ items }: { items: NetCompany[] }) {
  const read = items.filter((c) => c.feed.status === "found" || c.feed.status === "big").length;
  const roles = items.reduce((n, c) => n + c.open_jobs, 0);
  return <p className="m-0 py-4 text-muted">GRU checks {read} of your {items.length} companies for new jobs every few hours. {roles} open job{roles === 1 ? " fits" : "s fit"} your search.</p>;
}

/** Careers link (names the job feed when it is on Greenhouse, Lever or Ashby) and website (for "what they do"). */
function CompanyLinks({ company }: { company: NetCompany }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [careers, setCareers] = useState("");
  const [site, setSite] = useState(company.website ?? "");
  const save = useMutation({
    mutationFn: () => api.netPatchCompany(company.id, { ...(careers.trim() ? { careers_url: careers.trim() } : {}), ...(site.trim() && site.trim() !== company.website ? { website: site.trim() } : {}) }),
    onSuccess: () => { setCareers(""); qc.invalidateQueries({ queryKey: ["net"] }); toast({ text: "Saved. GRU checks it on its next run, within a few minutes." }); },
    onError: () => toast({ text: "GRU can read careers links on Greenhouse, Lever or Ashby only, and the website must start with https://" }),
  });
  return (
    <details>
      <summary className="lnk cursor-pointer">Careers link and website</summary>
      <div className="mt-2 grid gap-4 sm:grid-cols-2">
        <Field label="Careers page link (Greenhouse, Lever or Ashby)" type="url" placeholder="https://jobs.lever.co/…" value={careers} onChange={(e) => setCareers(e.target.value)} />
        <Field label="Website" type="url" placeholder="https://" value={site} onChange={(e) => setSite(e.target.value)} />
      </div>
      <Button size="sm" className="mt-2" disabled={save.isPending || (!careers.trim() && site.trim() === (company.website ?? ""))} onClick={() => save.mutate()}>Save links</Button>
    </details>
  );
}
