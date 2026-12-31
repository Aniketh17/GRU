// Phase 4: interviews on an application: schedule, prep notes, debrief (spec sections 11, 12).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type DebriefInput, type Interview } from "../lib/api.ts";
import { epochToDateTimeInput, formatWhen, localDateTimeToEpoch } from "../lib/format.ts";
import { Modal } from "./Dialog.tsx";
import { useToast } from "./Toast.tsx";
import { Button, btnClass, Field, Select, TextArea } from "./ui.tsx";

const FORMATS = [["video", "Video call"], ["phone", "Phone"], ["onsite", "On-site"], ["assessment", "Assessment"]] as const;

const PREP_CHECKLIST = [
  "Re-read the job description and your application",
  "Prepare 3 stories (STAR) that match their top requirements",
  "Research the company: product, team, recent news",
  "Prepare 3 questions to ask them",
  "Test camera, mic and link (or plan your route)",
];

export function InterviewPanel({ appId, onChanged }: { appId: number; onChanged: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["interviews", appId], queryFn: () => api.interviews(appId) });
  const [scheduling, setScheduling] = useState(false);
  const [prepFor, setPrepFor] = useState<Interview | null>(null);
  const [debriefFor, setDebriefFor] = useState<Interview | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["interviews"] });
    qc.invalidateQueries({ queryKey: ["brief"] });
    qc.invalidateQueries({ queryKey: ["agenda"] });
    onChanged();
  };
  const cancel = useMutation({
    mutationFn: (id: number) => api.patchInterview(id, { state: "cancelled" }),
    onSuccess: () => { refresh(); toast({ text: "Interview cancelled" }); },
  });
  const [confirming, setConfirming] = useState<Interview | null>(null);
  const dismiss = useMutation({
    mutationFn: (id: number) => api.patchInterview(id, { state: "cancelled" }),
    onSuccess: () => { refresh(); toast({ text: "Dismissed" }); },
  });
  const items = (q.data?.items ?? []).filter((i) => i.state !== "cancelled");

  return (
    <section aria-labelledby={`iv-${appId}`}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 id={`iv-${appId}`} className="h-sec m-0">Interviews</h3>
        <Button size="sm" onClick={() => setScheduling(true)}>Add interview</Button>
      </div>
      {items.length === 0 && <p className="m-0 text-muted">None yet. Add one when you have a time, and GRU reminds you a day and two hours before.</p>}
      <ul className="m-0 flex list-none flex-col gap-4 p-0">
        {items.map((i) => {
          const past = i.start_utc !== null && i.start_utc < Date.now() / 1000;
          const how = (FORMATS.find((f) => f[0] === i.format)?.[1] ?? "Video call").toLowerCase();
          return (
            <li key={i.id} className="well flex flex-col gap-4 rounded-[14px] p-5">
              <div>
                <p className="m-0 text-[16px] font-semibold first-letter:uppercase">{i.start_utc ? formatWhen(i.start_utc) : "Time not set"}</p>
                <p className="m-0 text-muted first-letter:uppercase">{how}{i.debrief ? `, you rated it ${i.rating} out of 5` : past ? ", how did it go?" : ""}</p>
                {i.state === "proposed" && <p className="m-0 mt-1.5 text-amber-text">{i.start_utc ? "GRU read this in an email. Please check it." : "GRU found an invitation but no time."}</p>}
              </div>
              <div className="flex flex-wrap gap-2.5">
                {i.state === "proposed" && <Button size="sm" variant="primary" onClick={() => setConfirming(i)}>{i.start_utc ? "Confirm" : "Set time"}</Button>}
                {i.link && !past && <a href={i.link.url} target="_blank" rel="noopener noreferrer" className={btnClass(i.state === "proposed" ? "secondary" : "primary", "sm")}>Join {i.link.kind}</a>}
                {!past && <Button size="sm" onClick={() => setPrepFor(i)}>{i.prep ? "Prep notes" : "Start prep"}</Button>}
                {(past || i.debrief) && <Button size="sm" variant={i.debrief ? "secondary" : "primary"} onClick={() => setDebriefFor(i)}>{i.debrief ? "View debrief" : "Debrief"}</Button>}
                {i.state === "proposed" ? <Button size="sm" variant="quiet" onClick={() => dismiss.mutate(i.id)}>Not an interview</Button> : !past && <Button size="sm" variant="quiet" onClick={() => cancel.mutate(i.id)}>Cancel</Button>}
              </div>
            </li>
          );
        })}
      </ul>
      {confirming && <ConfirmModal i={confirming} onClose={() => setConfirming(null)} onDone={refresh} />}
      {scheduling && <ScheduleModal appId={appId} onClose={() => setScheduling(false)} onDone={refresh} />}
      {prepFor && <PrepModal i={prepFor} onClose={() => setPrepFor(null)} onDone={refresh} />}
      {debriefFor && <DebriefModal i={debriefFor} onClose={() => setDebriefFor(null)} onDone={refresh} />}
    </section>
  );
}

function ScheduleModal({ appId, onClose, onDone }: { appId: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [when, setWhen] = useState(epochToDateTimeInput(Math.floor(Date.now() / 1000) + 86400));
  const [format, setFormat] = useState("video");
  const save = useMutation({
    mutationFn: () => api.createInterview({ app_id: appId, start_utc: localDateTimeToEpoch(when) ?? 0, format }),
    onSuccess: () => { toast({ text: "Interview added" }); onDone(); onClose(); },
    onError: () => toast({ text: "Couldn’t add interview" }),
  });
  return (
    <Modal open onClose={onClose} title="Add interview">
      <Field label="Date and time (Auckland)" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
      <Select label="Format" value={format} onChange={(e) => setFormat(e.target.value)}>
        {FORMATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Select>
      <Button variant="primary" disabled={!localDateTimeToEpoch(when) || save.isPending} onClick={() => save.mutate()}>Save interview</Button>
    </Modal>
  );
}

function ConfirmModal({ i, onClose, onDone }: { i: Interview; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [when, setWhen] = useState(epochToDateTimeInput(i.start_utc ?? Math.floor(Date.now() / 1000) + 86400));
  const save = useMutation({
    mutationFn: () => api.patchInterview(i.id, { start_utc: localDateTimeToEpoch(when) ?? 0, state: "scheduled" }),
    onSuccess: () => { toast({ text: "Interview confirmed. I’ll remind you 24 hours and 2 hours before." }); onDone(); onClose(); },
    onError: () => toast({ text: "Couldn’t confirm interview" }),
  });
  return (
    <Modal open onClose={onClose} title={`Confirm the ${i.company} interview`}>
      <Field label="Date and time (Auckland)" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
      <p className="m-0 text-muted">GRU read this from the email and assumes Auckland time. Please check it against the email.</p>
      <Button variant="primary" disabled={!localDateTimeToEpoch(when) || save.isPending} onClick={() => save.mutate()}>Confirm interview</Button>
    </Modal>
  );
}

function PrepModal({ i, onClose, onDone }: { i: Interview; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [text, setText] = useState(i.prep ?? "");
  const save = useMutation({
    mutationFn: () => api.patchInterview(i.id, { prep: text || null }),
    onSuccess: () => { toast({ text: "Prep notes saved" }); onDone(); onClose(); },
  });
  return (
    <Modal open onClose={onClose} title={`Prep for ${i.company}`} wide>
      <ul className="m-0 list-disc pl-5 text-ink-2">{PREP_CHECKLIST.map((c) => <li key={c}>{c}</li>)}</ul>
      <TextArea label="Your prep notes, encrypted" rows={7} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} />
      <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>Save prep</Button>
    </Modal>
  );
}

function DebriefModal({ i, onClose, onDone }: { i: Interview; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const d = i.debrief ?? {};
  const [f, setF] = useState<DebriefInput>({
    rating: i.rating ?? 3, questions: d.questions ?? "", went_well: d.went_well ?? "", improve: d.improve ?? "",
    followup_sent: i.followup_sent, next_step: d.next_step ?? "", next_date: d.next_date ?? null,
  });
  const set = <K extends keyof DebriefInput>(k: K, v: DebriefInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: () => api.debrief(i.id, f),
    onSuccess: () => { toast({ text: "Debrief saved" }); onDone(); onClose(); },
    onError: () => toast({ text: "Couldn’t save debrief" }),
  });
  return (
    <Modal open onClose={onClose} title={`How did ${i.company} go?`} wide>
      <Select label="Rating, 1 to 5" value={f.rating} onChange={(e) => set("rating", Number(e.target.value))}>
        {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
      </Select>
      <TextArea label="Questions they asked" rows={2} value={f.questions} onChange={(e) => set("questions", e.target.value)} />
      <TextArea label="What went well" rows={2} value={f.went_well} onChange={(e) => set("went_well", e.target.value)} />
      <TextArea label="What to improve" rows={2} value={f.improve} onChange={(e) => set("improve", e.target.value)} />
      <Field label="Next step" value={f.next_step} maxLength={500} onChange={(e) => set("next_step", e.target.value)} />
      <Field label="Next step date" type="date" value={f.next_date ?? ""} onChange={(e) => set("next_date", e.target.value || null)} />
      <label className="flex items-center gap-2 "><input type="checkbox" checked={f.followup_sent} onChange={(e) => set("followup_sent", e.target.checked)} /> I sent a thank-you or follow-up</label>
      <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>Save debrief</Button>
    </Modal>
  );
}
