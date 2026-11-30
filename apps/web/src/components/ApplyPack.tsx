// Apply pack (R7c): everything to paste into the application form, so applying (which Ani does himself) is quick.
// Standard answers (filled once in Settings), short "why this role / company" answers grounded in the resume, and referral notes.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { api } from "../lib/api.ts";
import { analyse } from "../lib/tailor.ts";
import { useToast } from "./Toast.tsx";
import { Banner, Button, Card, SkeletonRows, TextArea } from "./ui.tsx";

const FIELDS: [string, string][] = [
  ["full_name", "Full name"], ["email", "Email"], ["phone", "Phone"], ["city", "City"], ["linkedin", "LinkedIn"], ["portfolio", "Portfolio / GitHub"],
  ["work_rights", "Work rights"], ["notice", "Notice period / start date"], ["salary", "Salary expectation"], ["relocate", "Willing to relocate"], ["heard", "How did you hear about us"],
];

export function ApplyPack({ id }: { id: number }) {
  const qc = useQueryClient();
  const toast = useToast();
  const t = useQuery({ queryKey: ["tailor", id], queryFn: () => api.tailorData(id) });
  const std = useQuery({ queryKey: ["standardAnswers"], queryFn: api.standardAnswers });
  const ins = useQuery({ queryKey: ["jobInsights", id], queryFn: () => api.jobInsights(id) });
  const a = useMemo(() => (t.data?.resume && t.data.description ? analyse(t.data.resume.text, t.data.description, t.data.title) : null), [t.data]);
  const gen = useMutation({
    mutationFn: () => api.tailorAnswers(id, (a?.achievements.map((x) => x.text) ?? a?.targets ?? []).slice(0, 3)),
    onSuccess: ({ answers }) => { qc.setQueryData(["tailor", id], (old: typeof t.data) => (old ? { ...old, answers } : old)); },
    onError: () => toast({ text: "Couldn’t write answers right now" }),
  });
  const copy = (text: string, what: string) => { void navigator.clipboard?.writeText(text).then(() => toast({ text: `${what} copied` })).catch(() => toast({ text: "Couldn’t copy" })); };
  if (t.isPending || std.isPending) return <SkeletonRows rows={3} label="Loading" />;
  const answers = t.data?.answers;
  const filled = FIELDS.filter(([k]) => (std.data?.[k] ?? "").trim());

  return (
    <div className="flex flex-col gap-3">
      <Card className="flex flex-col gap-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-[14px] font-semibold">Form answers</h2>
          <Link to="/settings#s-answers" className="text-[12.5px] text-accent-text">Edit in Settings</Link>
        </div>
        {filled.length === 0 ? <p className="m-0 text-[13px] text-muted">Fill in your standard answers once in Settings and they appear here, ready to copy into every form.</p> : (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {filled.map(([k, label]) => (
              <li key={k} className="flex items-center justify-between gap-2 text-[13px]">
                <span className="min-w-0"><span className="text-muted">{label}: </span><span className="break-words">{std.data?.[k]}</span></span>
                <button type="button" className="flex-none cursor-pointer text-[12px] text-accent-text underline" onClick={() => copy(std.data?.[k] ?? "", label)}>Copy</button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="flex flex-col gap-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-[14px] font-semibold">“Why this role?” and “Why us?”</h2>
          <Button size="sm" variant={answers ? "secondary" : "primary"} disabled={gen.isPending || !a} onClick={() => gen.mutate()}>{gen.isPending ? "Writing…" : answers ? "Write again" : "Write answers"}</Button>
        </div>
        {!a ? <p className="m-0 text-[13px] text-muted">Needs your resume and the posting text.</p> : !answers ? (
          <p className="m-0 text-[12.5px] text-muted">Built only from your own resume lines and what the company says about itself. Nothing is added that isn’t true.</p>
        ) : (
          <>
            <AnswerBox label="Why this role" text={answers.why_role} onCopy={copy} />
            <AnswerBox label="Why this company" text={answers.why_company} onCopy={copy} />
            {answers.source === "template" && <p className="m-0 text-[12px] text-muted">Standard wording (the AI allowance was used up or its version added something untrue). Make it yours, especially any [brackets].</p>}
          </>
        )}
      </Card>

      <Card className="flex flex-col gap-2 p-4">
        <h2 className="m-0 text-[14px] font-semibold">Referral</h2>
        {(ins.data?.network.length ?? 0) === 0 ? (
          <p className="m-0 text-[13px] text-muted">You don’t know anyone here yet. A referral gets your resume read by a person first. <Link to="/network">Find someone in Network</Link>, then come back after you apply.</p>
        ) : ins.data?.network.map((p) => <ReferralDrafts key={p.id} personId={p.id} name={p.name} jobId={id} onCopy={copy} />)}
      </Card>
      {!t.data?.resume && <Banner tone="amber" title="Add your resume first" action={<Link to="/settings" className="font-medium underline">Open Settings</Link>}>The answers are built from it.</Banner>}
    </div>
  );
}

function AnswerBox({ label, text, onCopy }: { label: string; text: string; onCopy: (t: string, w: string) => void }) {
  const [v, setV] = useState(text);
  return (
    <div className="flex flex-col gap-1">
      <TextArea label={`${label} (edit freely)`} rows={4} value={v} onChange={(e) => setV(e.target.value)} />
      <div><Button size="sm" onClick={() => onCopy(v, label)}>Copy</Button></div>
    </div>
  );
}

function ReferralDrafts({ personId, name, jobId, onCopy }: { personId: number; name: string; jobId: number; onCopy: (t: string, w: string) => void }) {
  const [text, setText] = useState<{ kind: string; text: string; limit: number | null } | null>(null);
  const get = useMutation({ mutationFn: (kind: string) => api.netDraft(personId, { kind, job_id: jobId }).then((d) => ({ kind, text: d.text, limit: d.limit })), onSuccess: setText });
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-sunken p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-[13px]">{name}</strong>
        <span className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => get.mutate("referral")}>Connection note</Button>
          <Button size="sm" onClick={() => get.mutate("referral_followup")}>Ask for a referral</Button>
        </span>
      </div>
      {text && (
        <>
          <TextArea label={text.kind === "referral" ? "Send the day you apply" : "Send after they accept"} rows={text.kind === "referral" ? 3 : 6} value={text.text} onChange={(e) => setText({ ...text, text: e.target.value })} />
          <div className="flex items-center gap-2"><Button size="sm" onClick={() => onCopy(text.text, "Note")}>Copy</Button>{text.limit && <span className="text-[12px] text-muted">{text.text.length}/{text.limit}</span>}</div>
        </>
      )}
    </div>
  );
}
