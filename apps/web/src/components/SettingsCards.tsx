// Settings cards for Phase 5 (resume profiles) and Phase 7 (export).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Allowance, type SearchProfile, type SearchRules } from "../lib/api.ts";
import { ResumeFileError, extractResumeText } from "../lib/resume-file.ts";
import { isPhone, setWakeEnabled, wakeEnabled, wakeSupported } from "../lib/wake.ts";
import { Modal } from "./Dialog.tsx";
import { useToast } from "./Toast.tsx";
import { Button, Card, Field, Pill, TextArea } from "./ui.tsx";

export function ResumeCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ["resumes"], queryFn: api.resumes });
  const [edit, setEdit] = useState<{ id?: number; label: string; text: string } | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["resumes"] });
    qc.invalidateQueries({ queryKey: ["jobs"] });
  };
  const save = useMutation({
    mutationFn: async (e: { id?: number; label: string; text: string }) => {
      if (e.id) await api.updateResume(e.id, e);
      else await api.saveResume(e);
    },
    onSuccess: () => { refresh(); setEdit(null); toast({ text: "Resume saved and activated. Jobs will re-score." }); },
    onError: () => toast({ text: "Couldn’t save (text must be at least 50 characters)" }),
  });
  const activate = useMutation({ mutationFn: api.activateResume, onSuccess: () => { refresh(); toast({ text: "Resume activated" }); } });
  const remove = useMutation({ mutationFn: api.deleteResume, onSuccess: refresh });
  const [reading, setReading] = useState(false);
  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    try {
      const text = await extractResumeText(file);
      const label = file.name.replace(/\.[^.]+$/, "").slice(0, 120);
      setEdit((cur) => ({ ...(cur ?? { label: "", text: "" }), label: cur?.label || label, text }));
    } catch (e) {
      toast({ text: e instanceof ResumeFileError ? e.message : "Couldn’t read that file. Try a PDF, DOCX or TXT." });
    } finally {
      setReading(false);
    }
  };
  const [latex, setLatex] = useState<{ id: number; text: string } | null>(null);
  const openLatex = async (id: number) => setLatex({ id, text: (await api.getResume(id)).latex ?? "" });
  const saveLatex = useMutation({
    mutationFn: (l: { id: number; text: string }) => api.saveLatex(l.id, l.text),
    onSuccess: () => { setLatex(null); qc.invalidateQueries({ queryKey: ["tailor"] }); toast({ text: "LaTeX saved. Tailored .tex files are built from it." }); },
    onError: () => toast({ text: "That doesn’t look like a LaTeX document (it needs \\begin{document})." }),
  });
  const open = async (id: number) => {
    const r = await api.getResume(id);
    setEdit({ id, label: r.label, text: r.text ?? "" });
  };
  return (
    <Card className="flex flex-col gap-3 p-5" aria-labelledby="s-resume">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="s-resume" className="m-0 text-[15px] font-semibold">Resume profiles</h2>
          <p className="m-0 text-[12.5px] text-muted">Upload a file or paste text. Encrypted at rest; used only to score jobs. Skills are listed only if they appear in your text.</p>
        </div>
        <Button size="sm" variant="primary" onClick={() => setEdit({ label: "", text: "" })}>Add</Button>
      </div>
      {list.data?.items.length === 0 && <p className="m-0 text-[13px] text-muted">No resume yet. Jobs will show “Not scored – add a resume”.</p>}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {list.data?.items.map((r) => (
          <li key={r.id} className="flex flex-col gap-1.5 rounded-[10px] border border-line bg-sunken px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{r.label} <span className="text-[12px] text-muted">v{r.version}</span></span>
              {r.active ? <Pill tone="accent">Active</Pill> : <Button size="sm" onClick={() => activate.mutate(r.id)}>Activate</Button>}
            </div>
            <p className="m-0 text-[12px] text-muted">{r.skills.length ? `Skills found: ${r.skills.slice(0, 14).join(", ")}${r.skills.length > 14 ? "…" : ""}` : "No known skills detected yet."}</p>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => open(r.id)}>Edit</Button>
              <Button size="sm" onClick={() => openLatex(r.id)}>LaTeX</Button>
              <Button size="sm" variant="quiet" onClick={() => remove.mutate(r.id)}>Delete</Button>
            </div>
          </li>
        ))}
      </ul>
      {latex && (
        <Modal open onClose={() => setLatex(null)} title="Resume LaTeX source" wide>
          <p className="m-0 text-[12.5px] text-muted">Paste your .tex (from Overleaf: Menu, then Download Source) or pick the file. Stored encrypted; each job’s Tailor CV tab gives you a copy with that job’s edits.</p>
          <input type="file" accept=".tex,text/x-tex,text/plain" className="text-[12.5px]" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then((t) => setLatex({ ...latex, text: t })); e.target.value = ""; }} />
          <TextArea label="LaTeX" rows={12} maxLength={80000} value={latex.text} onChange={(e) => setLatex({ ...latex, text: e.target.value })} />
          <Button variant="primary" disabled={saveLatex.isPending} onClick={() => saveLatex.mutate(latex)}>Save LaTeX</Button>
        </Modal>
      )}
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? "Edit resume" : "Add resume"} wide>
          <label className="flex cursor-pointer flex-col gap-1.5 rounded-[10px] border border-dashed border-line-strong px-4 py-3 text-[13px]">
            <span className="font-semibold">{reading ? "Reading file…" : "Upload your resume (PDF, DOCX or TXT)"}</span>
            <span className="text-[12px] text-muted">Read on this device. The file is never uploaded; only the text below is saved, encrypted.</span>
            <input type="file" accept=".pdf,.docx,.txt,.md,application/pdf,text/plain" className="text-[12.5px]" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          <Field label="Label" value={edit.label} maxLength={120} placeholder="Resume – AI/Software – Nov 2026" onChange={(e) => setEdit({ ...edit, label: e.target.value })} />
          <TextArea label="Resume text (check it looks right)" rows={12} maxLength={40000} value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} />
          <Button variant="primary" disabled={!edit.label.trim() || edit.text.length < 50 || save.isPending} onClick={() => save.mutate(edit)}>Save</Button>
        </Modal>
      )}
    </Card>
  );
}

const TABLES = ["applications", "interviews", "jobs", "notes", "tasks", "resume_profiles", "checkins"] as const;

export function ExportCard() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (table: string) => {
    setBusy(table);
    try {
      const all: unknown[] = [];
      let after = "";
      for (let n = 0; n < 40; n++) {
        const page = await api.exportTable(table, after);
        all.push(...page.items);
        if (!page.next) break;
        after = page.next;
      }
      const url = URL.createObjectURL(new Blob([JSON.stringify(all, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `gru-${table}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast({ text: `Exported ${all.length} ${table}` });
    } catch {
      toast({ text: "Export failed" });
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="flex flex-col gap-3 p-5" aria-labelledby="s-export">
      <div>
        <h2 id="s-export" className="m-0 text-[15px] font-semibold">Export your data</h2>
        <p className="m-0 text-[12.5px] text-muted">Downloads decrypted JSON to this device only. Keep the file somewhere private.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {TABLES.map((t) => <Button key={t} size="sm" disabled={busy !== null} onClick={() => run(t)}>{busy === t ? "Exporting…" : t.replace("_", " ")}</Button>)}
      </div>
    </Card>
  );
}

export function MailToolsCard() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await api.recheckMail();
      toast({ text: r.queued ? `Re-reading ${r.queued} recent emails. This continues over the next few minutes.` : "No recent job mail to re-read." });
    } catch {
      toast({ text: "Couldn’t start that" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-5" aria-labelledby="s-recheck">
      <div className="min-w-0 flex-[1_1_320px]">
        <h2 id="s-recheck" className="m-0 text-[15px] font-semibold">Re-read recent job mail</h2>
        <p className="m-0 text-[12.5px] text-muted">Runs GRU’s understanding again over the last 5 days of job email (status, role, interview details, vacancies). Your own edits and undone changes are kept.</p>
      </div>
      <Button onClick={() => void run()} disabled={busy}>{busy ? "Starting…" : "Re-read now"}</Button>
    </Card>
  );
}

const METERS: [keyof Omit<Allowance, "total" | "free_daily">, string][] = [["voice", "Voice"], ["transcription", "Speech to text"], ["chat", "Chat"], ["tailor", "CV tailoring"], ["writing", "Drafts"]];

/** Today's free AI allowance (Workers AI, 10,000 Neurons a day). GRU stops itself below the limit, so it can never cost money. */
export function AllowanceCard() {
  const q = useQuery({ queryKey: ["allowance"], queryFn: api.aiAllowance, staleTime: 30_000 });
  const a = q.data;
  return (
    <Card className="flex flex-col gap-3 p-5" aria-labelledby="s-ai">
      <div>
        <h2 id="s-ai" className="m-0 text-[15px] font-semibold">Today’s free AI allowance</h2>
        <p className="m-0 text-[12.5px] text-muted">Resets daily at 00:00 UTC (about 1 pm in New Zealand). When a share runs out, that feature switches to its simple fallback; nothing ever costs money.</p>
      </div>
      {a ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {METERS.map(([k, label]) => {
            const m = a[k];
            const pct = Math.min(100, Math.round((m.used / m.cap) * 100));
            return (
              <li key={k} className="flex items-center gap-2 text-[12.5px]">
                <span className="w-28 text-muted">{label}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-sm bg-track"><span className={pct > 85 ? "block h-1.5 bg-amber-text" : "block h-1.5 bg-accent"} style={{ width: `${pct}%` }} /></span>
                <span className="w-12 text-right tabular-nums">{pct}%</span>
              </li>
            );
          })}
        </ul>
      ) : <p className="m-0 text-[13px] text-muted">Loading…</p>}
    </Card>
  );
}

const slug = (s: string): string => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Saved searches: one tap opens the job boards with your roles and place already filled in (you search, GRU never scrapes). */
export function SearchShortcutsCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["prefs"], queryFn: api.prefs });
  const [draft, setDraft] = useState<{ roles: string; location: string } | null>(null);
  const roles = draft ? draft.roles : (q.data?.roles ?? []).join(", ");
  const location = draft ? draft.location : (q.data?.location ?? "");
  const save = useMutation({
    mutationFn: () => api.savePrefs({ roles: roles.split(",").map((r) => r.trim()).filter((r) => r.length > 1).slice(0, 6), location: location.trim() }),
    onSuccess: () => { setDraft(null); qc.invalidateQueries({ queryKey: ["prefs"] }); toast({ text: "Search shortcuts saved" }); },
    onError: () => toast({ text: "Couldn’t save" }),
  });
  const saved = q.data?.roles ?? [];
  const loc = q.data?.location ?? "";
  return (
    <Card className="flex flex-col gap-3 p-5" aria-labelledby="s-search">
      <div>
        <h2 id="s-search" className="m-0 text-[15px] font-semibold">Job search shortcuts</h2>
        <p className="m-0 text-[12.5px] text-muted">The roles and place you’re after. Each shortcut opens the job board with your search already filled in.</p>
      </div>
      <Field label="Roles (comma-separated)" value={roles} placeholder="graduate data analyst, junior software engineer" onChange={(e) => setDraft({ roles: e.target.value, location })} />
      <Field label="Location" value={location} placeholder="Auckland" onChange={(e) => setDraft({ roles, location: e.target.value })} />
      <div><Button variant="primary" size="sm" disabled={!draft || save.isPending} onClick={() => save.mutate()}>Save</Button></div>
      {saved.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {saved.map((r) => (
            <li key={r} className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="w-full font-medium">{r}</span>
              <a className="text-accent-text underline" target="_blank" rel="noopener noreferrer" href={`https://www.seek.co.nz/${slug(r)}-jobs${loc ? `/in-${slug(loc)}` : ""}`}>Seek ↗</a>
              <a className="text-accent-text underline" target="_blank" rel="noopener noreferrer" href={`https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(r)}${loc ? `&location=${encodeURIComponent(loc)}` : ""}&f_TPR=r86400`}>LinkedIn (last 24 h) ↗</a>
              <a className="text-accent-text underline" target="_blank" rel="noopener noreferrer" href={`https://nz.indeed.com/jobs?q=${encodeURIComponent(r)}${loc ? `&l=${encodeURIComponent(loc)}` : ""}&fromage=1`}>Indeed ↗</a>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const list = (v: string): string[] => v.split(",").map((x) => x.trim()).filter(Boolean);

/** What Ani is looking for: decides which feed postings are kept and how every job is judged (Apply / Stretch / Skip). */
export function SearchProfileCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const pq = useQuery({ queryKey: ["searchProfile"], queryFn: api.searchProfile });
  const rq = useQuery({ queryKey: ["searchRules"], queryFn: api.searchRules });
  const [p, setP] = useState<SearchProfile | null>(null);
  const [r, setR] = useState<{ titles: string; exclude: string; locations: string; fresh_days: number } | null>(null);
  const [ex, setEx] = useState<string | null>(null);
  const prof = p ?? pq.data;
  const rules = r ?? (rq.data ? { titles: rq.data.titles.join(", "), exclude: rq.data.exclude.join(", "), locations: rq.data.locations.join(", "), fresh_days: rq.data.fresh_days } : null);
  const save = useMutation({
    mutationFn: async () => {
      if (p || ex !== null) { const base = p ?? (pq.data as SearchProfile); await api.saveSearchProfile({ ...base, ...(ex !== null ? { excluded_employers: list(ex) } : {}) }); }
      if (r) await api.saveSearchRules({ titles: list(r.titles), exclude: list(r.exclude), locations: list(r.locations), fresh_days: r.fresh_days } satisfies SearchRules);
    },
    onSuccess: () => { setP(null); setR(null); setEx(null); for (const k of ["searchProfile", "searchRules", "jobs"]) qc.invalidateQueries({ queryKey: [k] }); toast({ text: "Saved. Jobs are being judged again." }); },
    onError: () => toast({ text: "Couldn’t save. Check the numbers." }),
  });
  if (!prof || !rules) return null;
  const up = (x: Partial<SearchProfile>) => setP({ ...prof, ...x });
  const ur = (x: Partial<typeof rules>) => setR({ ...rules, ...x });
  return (
    <Card className="flex flex-col gap-3 p-5" aria-labelledby="s-profile">
      <div>
        <h2 id="s-profile" className="m-0 text-[15px] font-semibold">What you’re looking for</h2>
        <p className="m-0 text-[12.5px] text-muted">Decides which new postings GRU keeps from company job feeds, and how it judges each job: Apply, Stretch or Skip.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Job title words to look for" value={rules.titles} onChange={(e) => ur({ titles: e.target.value })} />
        <Field label="Title words to leave out" value={rules.exclude} onChange={(e) => ur({ exclude: e.target.value })} />
        <Field label="Places (or remote regions)" value={rules.locations} onChange={(e) => ur({ locations: e.target.value })} />
        <Field label="Only postings from the last (days)" type="number" min={1} max={60} value={rules.fresh_days} onChange={(e) => ur({ fresh_days: Number(e.target.value) })} />
        <Field label="Your years of experience" type="number" min={0} max={40} value={prof.years} onChange={(e) => up({ years: Number(e.target.value) })} />
        <Field label="Lowest salary you’d take (NZD, 0 = any)" type="number" min={0} step={5000} value={prof.salary_floor} onChange={(e) => up({ salary_floor: Number(e.target.value) })} />
        <Field label="Most applications per company in 30 days" type="number" min={0} max={20} value={prof.per_company_limit} onChange={(e) => up({ per_company_limit: Number(e.target.value) })} />
        <label className="flex min-w-0 flex-col gap-1.5 text-[13px] font-medium">Work rights
          <select value={prof.work_rights} onChange={(e) => up({ work_rights: e.target.value as SearchProfile["work_rights"] })} className="h-10 w-full min-w-0 rounded-[10px] border border-line bg-surface px-3 text-[14px] font-normal">
            <option value="open">Open work visa, no sponsorship</option>
            <option value="resident">NZ citizen or resident</option>
            <option value="sponsorship">I need visa sponsorship</option>
          </select>
        </label>
      </div>
      <Field label="Employers to skip (comma-separated)" value={ex ?? prof.excluded_employers.join(", ")} onChange={(e) => setEx(e.target.value)} />
      <div><Button variant="primary" size="sm" disabled={(!p && !r && ex === null) || save.isPending} onClick={() => save.mutate()}>Save</Button></div>
    </Card>
  );
}

const STANDARD_FIELDS: [string, string][] = [
  ["full_name", "Full name"], ["email", "Email"], ["phone", "Phone"], ["city", "City"], ["linkedin", "LinkedIn"], ["portfolio", "Portfolio / GitHub"],
  ["work_rights", "Work rights"], ["notice", "Notice period / start date"], ["salary", "Salary expectation"], ["relocate", "Willing to relocate"], ["heard", "How did you hear about us"],
];

/** Fixed answers for application forms, filled once and shown in every job's Apply pack. Encrypted at rest. */
export function StandardAnswersCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["standardAnswers"], queryFn: api.standardAnswers });
  const [d, setD] = useState<Record<string, string> | null>(null);
  const v = d ?? q.data;
  const save = useMutation({
    mutationFn: () => api.saveStandardAnswers(Object.fromEntries(Object.entries(d ?? {}).map(([k, x]) => [k, x.trim()]))),
    onSuccess: () => { setD(null); qc.invalidateQueries({ queryKey: ["standardAnswers"] }); toast({ text: "Standard answers saved" }); },
    onError: () => toast({ text: "Couldn’t save" }),
  });
  if (!v) return null;
  return (
    <Card className="flex flex-col gap-3 p-5" aria-labelledby="s-answers">
      <div id="s-answers">
        <h2 className="m-0 text-[15px] font-semibold">Standard application answers</h2>
        <p className="m-0 text-[12.5px] text-muted">Filled once, ready to copy into every application form from the job’s Apply pack. Encrypted.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {STANDARD_FIELDS.map(([k, label]) => <Field key={k} label={label} value={v[k] ?? ""} onChange={(e) => setD({ ...v, [k]: e.target.value })} />)}
      </div>
      <div><Button variant="primary" size="sm" disabled={!d || save.isPending} onClick={() => save.mutate()}>Save</Button></div>
    </Card>
  );
}

/** Hands-free: "Hey GRU" on devices that recognise speech on the device, and "Hey Siri, GRU brief" on iPhone. */
export function HandsFreeCard() {
  const toast = useToast();
  const [on, setOn] = useState(wakeEnabled);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [link, setLink] = useState<string | null>(null);
  // Probing on-device speech only on a tap: some browsers crash if it is touched on page load.
  const toggle = async (v: boolean) => {
    if (v) {
      const ok = await wakeSupported();
      setSupported(ok);
      if (!ok) return;
    }
    setWakeEnabled(v); setOn(v); window.dispatchEvent(new Event("gru:wake-changed"));
  };
  const show = async (reset = false) => { try { setLink((reset ? await api.sayLinkReset() : await api.sayLink()).url); } catch { toast({ text: "Couldn’t get the link" }); } };
  return (
    <Card className="flex flex-col gap-3 p-5" aria-labelledby="s-hands">
      <div>
        <h2 id="s-hands" className="m-0 text-[15px] font-semibold">Hands-free</h2>
        <p className="m-0 text-[12.5px] text-muted">{isPhone() ? "Your daily report opens by itself on the first visit of the day and is read aloud as soon as you touch the screen." : "Voice activation is phone-only. On this computer GRU stays manual: the daily report opens as text, and you tap Ask GRU or Play report."}</p>
      </div>
      {isPhone() && <label className="flex items-start gap-2 text-[13px]">
        <input type="checkbox" className="mt-1" checked={on} disabled={supported === false} onChange={(e) => void toggle(e.target.checked)} />
        <span>
          Listen for <strong>“Hey GRU”</strong> while GRU is open on this device. Speech is recognised on the device: no audio leaves it and it costs nothing.
          {supported === false && <span className="block text-amber-text">This browser can’t recognise speech on the device (iPhone and some others), so use Siri below instead.</span>}
        </span>
      </label>}
      <div className="flex flex-col gap-2 rounded-xl bg-sunken p-3 text-[13px]">
        <strong>iPhone: “Hey Siri, GRU brief”</strong>
        <ol className="m-0 flex flex-col gap-1 pl-5 text-ink-2">
          <li>Open the Shortcuts app and tap +.</li>
          <li>Add <em>Get Contents of URL</em> and paste your private link (below).</li>
          <li>Add <em>Speak Text</em> (it uses the contents from the step before).</li>
          <li>Name the shortcut <em>GRU brief</em>. Now say “Hey Siri, GRU brief”.</li>
        </ol>
        {link ? (
          <>
            <code className="block rounded-lg bg-surface px-2 py-1.5 text-[12px] break-all">{link}</code>
            <span className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void navigator.clipboard?.writeText(link).then(() => toast({ text: "Link copied" }))}>Copy link</Button>
              <Button size="sm" variant="quiet" onClick={() => void show(true)}>Make a new link (the old one stops working)</Button>
            </span>
            <span className="text-[12px] text-muted">Anyone with this link can hear your report (company names and times), so keep it private.</span>
          </>
        ) : <div><Button size="sm" onClick={() => void show()}>Show my private link</Button></div>}
      </div>
    </Card>
  );
}

/** GRU for Chrome: connection keys for the extension that fills application forms. */
export function ExtensionCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["extKeys"], queryFn: api.extKeys });
  const [fresh, setFresh] = useState<string | null>(null);
  const create = useMutation({ mutationFn: () => api.extKeyCreate("ext"), onSuccess: (r) => { setFresh(r.key); qc.invalidateQueries({ queryKey: ["extKeys"] }); } });
  const revoke = useMutation({ mutationFn: api.extKeyRevoke, onSuccess: () => { qc.invalidateQueries({ queryKey: ["extKeys"] }); toast({ text: "Key removed. That extension can no longer reach GRU." }); } });
  const keys = (q.data?.items ?? []).filter((k) => k.scope !== "muse");
  return (
    <Card className="flex flex-col gap-3 p-5" aria-labelledby="s-ext">
      <div>
        <h2 id="s-ext" className="m-0 text-[15px] font-semibold">Chrome extension</h2>
        <p className="m-0 text-[12.5px] text-muted">GRU for Chrome fills job application forms with what GRU knows: your details, work rights, a cover letter for the job and your saved answers. You upload your resume and press Submit yourself. It never runs on LinkedIn.</p>
      </div>
      {fresh ? (
        <div className="flex flex-col gap-2 rounded-xl bg-sunken p-3 text-[13px]">
          <strong>Your new connection key (shown once)</strong>
          <code className="block rounded-lg bg-surface px-2 py-1.5 text-[12px] break-all">{fresh}</code>
          <span className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void navigator.clipboard?.writeText(fresh).then(() => toast({ text: "Key copied" }))}>Copy key</Button>
            <Button size="sm" variant="quiet" onClick={() => setFresh(null)}>Done</Button>
          </span>
          <span className="text-[12px] text-muted">Paste it into the extension’s options (right-click the GRU icon, then Options). Keep it private: it lets the extension read your application details.</span>
        </div>
      ) : <div><Button size="sm" variant="primary" disabled={create.isPending} onClick={() => create.mutate()}>Create a connection key</Button></div>}
      {keys.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span>Key #{k.id} · {k.last_used_at ? `last used ${new Date(k.last_used_at * 1000).toLocaleDateString("en-NZ")}` : "not used yet"}</span>
              <Button size="sm" variant="quiet" onClick={() => revoke.mutate(k.id)}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Muse: a scoped connection key for Ani's Muse agent (docs/MUSE.md). */
export function MuseCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["extKeys"], queryFn: api.extKeys });
  const [fresh, setFresh] = useState<string | null>(null);
  const create = useMutation({ mutationFn: () => api.extKeyCreate("muse"), onSuccess: (r) => { setFresh(r.key); qc.invalidateQueries({ queryKey: ["extKeys"] }); } });
  const revoke = useMutation({ mutationFn: api.extKeyRevoke, onSuccess: () => { qc.invalidateQueries({ queryKey: ["extKeys"] }); toast({ text: "Key removed. Muse can no longer reach GRU." }); } });
  const keys = (q.data?.items ?? []).filter((k) => k.scope === "muse");
  return (
    <Card className="flex flex-col gap-3 p-5" aria-labelledby="s-muse">
      <div>
        <h2 id="s-muse" className="m-0 text-[15px] font-semibold">Muse</h2>
        <p className="m-0 text-[12.5px] text-muted">Lets your Muse agent read your pipeline, brief, review queue and new jobs, and suggest classifications for mail it has read. It cannot see your profile, resume or saved answers, send email, or submit applications. Interview, rejection and offer changes still wait for your confirm in Review.</p>
      </div>
      {fresh ? (
        <div className="flex flex-col gap-2 rounded-xl bg-sunken p-3 text-[13px]">
          <strong>Your new Muse key (shown once)</strong>
          <code className="block rounded-lg bg-surface px-2 py-1.5 text-[12px] break-all">{fresh}</code>
          <span className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void navigator.clipboard?.writeText(fresh).then(() => toast({ text: "Key copied" }))}>Copy key</Button>
            <Button size="sm" variant="quiet" onClick={() => setFresh(null)}>Done</Button>
          </span>
          <span className="text-[12px] text-muted">Give it to Muse through its secure entry, not in chat. Keep it private: it can read your applications and review queue.</span>
        </div>
      ) : <div><Button size="sm" variant="primary" disabled={create.isPending} onClick={() => create.mutate()}>Create a Muse key</Button></div>}
      {keys.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span>Key #{k.id} · {k.last_used_at ? `last used ${new Date(k.last_used_at * 1000).toLocaleDateString("en-NZ")}` : "not used yet"}</span>
              <Button size="sm" variant="quiet" onClick={() => revoke.mutate(k.id)}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
