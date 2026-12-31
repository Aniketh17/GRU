// The skippable daily check-in (spec section 11). It opens from Today.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { api } from "../lib/api.ts";
import { formatRelative } from "../lib/format.ts";
import { Modal } from "./Dialog.tsx";
import { useToast } from "./Toast.tsx";
import { Button, TextArea } from "./ui.tsx";

export function CheckinWizard({ onClose, onAdd }: { onClose: () => void; onAdd: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ["checkin"], queryFn: api.checkin });
  const [i, setI] = useState(0);
  const [focus, setFocus] = useState("");
  const [off, setOff] = useState<boolean | undefined>();

  const steps: string[] = [];
  if ((data?.review_prompts.length ?? 0) > 0) steps.push("review");
  steps.push("unrecorded");
  if ((data?.interviews_upcoming.length ?? 0) + (data?.missing_debriefs.length ?? 0) > 0) steps.push("interview");
  steps.push("focus");

  const save = useMutation({
    mutationFn: (status: "completed" | "skipped") =>
      api.saveCheckin({ status, ...(focus.trim() ? { today_focus: focus.trim() } : {}), ...(off !== undefined ? { applied_off_email: off } : {}) }),
    onSuccess: (_d, status) => {
      qc.invalidateQueries({ queryKey: ["checkin"] });
      toast({ text: status === "completed" ? "Check-in saved" : "Check-in skipped" });
      onClose();
    },
    onError: () => toast({ text: "Couldn’t save check-in" }),
  });

  const step = steps[i] ?? "focus";
  const last = i >= steps.length - 1;
  const next = () => (last ? save.mutate("completed") : setI(i + 1));

  return (
    <Modal open onClose={onClose} title={`Daily check-in, ${i + 1} of ${steps.length}`}>
      {step === "review" && (
        <>
          <p className="m-0">{data?.review_prompts.length} email{data?.review_prompts.length === 1 ? "" : "s"} still need a decision.</p>
          <Link to="/inbox" onClick={onClose} className="lnk">Open your inbox</Link>
        </>
      )}
      {step === "unrecorded" && (
        <>
          <p className="m-0">Did you apply anywhere yesterday that didn’t come through email?</p>
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => { setOff(true); onClose(); onAdd(); }}>Yes, add it</Button>
            <Button variant={off === false ? "primary" : "secondary"} onClick={() => { setOff(false); next(); }}>No</Button>
          </div>
        </>
      )}
      {step === "interview" && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {data?.interviews_upcoming.map((x) => <li key={x.id}>Interview with <Link to={`/applications/${x.app_id}?status=all`} onClick={onClose} className="lnk">{x.company}</Link> {formatRelative(x.at)}. Ready?</li>)}
          {data?.missing_debriefs.map((x) => <li key={`d${x.id}`}>How did it go with <Link to={`/applications/${x.app_id}?status=all`} onClick={onClose} className="lnk">{x.company}</Link>? Note it down.</li>)}
        </ul>
      )}
      {step === "focus" && (
        <TextArea label="What is the one thing that must happen today?" value={focus} maxLength={280} rows={3} onChange={(e) => setFocus(e.target.value)} />
      )}
      <div className="flex items-center justify-between gap-2">
        <Button onClick={() => save.mutate("skipped")} disabled={save.isPending}>Skip today</Button>
        {step !== "unrecorded" && <Button variant="primary" onClick={next} disabled={save.isPending}>{last ? "Finish" : "Next"}</Button>}
      </div>
    </Modal>
  );
}
