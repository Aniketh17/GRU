// Say what an email is: tap a kind, pick the application, save. Nothing changes until Save.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api.ts";
import { CheckIcon } from "./Icons.tsx";
import { Button, SelectBox, cx, fieldBase } from "./ui.tsx";

export const CLASS_OPTIONS: [string, string][] = [
  ["interview", "Interview"], ["assessment", "Assessment"], ["offer", "Offer"], ["rejection", "Rejection"],
  ["application_received", "Received"], ["update", "Update"], ["recruiter", "Recruiter"], ["alert", "Job alert"],
];
const EFFECT: Record<string, string> = {
  interview: "Moves the application to Interview.", assessment: "Moves the application to Assessment.", offer: "Moves the application to Offer.", rejection: "Moves the application to Rejected.",
  application_received: "Files it as their confirmation.", update: "Files it. The status stays as it is.", recruiter: "Files it as a message from a recruiter.", alert: "Files it with your job alerts.",
};
const NEEDS_APP = new Set(["rejection", "interview", "assessment", "offer", "application_received", "update", "recruiter"]);

export interface ClassifyChoice { class: string; app_id?: number; create?: { company: string; role?: string } }

export function AppPicker({ value, onChange, allowNew = true }: { value: string; onChange: (v: string) => void; allowNew?: boolean }) {
  const apps = useQuery({ queryKey: ["inboxApps"], queryFn: api.inboxApps, staleTime: 60_000 });
  return (
    <SelectBox aria-label="Which application?" value={value} onChange={(e) => onChange(e.target.value)} wrap="flex-[1_1_220px] sm:max-w-[320px]">
      <option value="">{allowNew ? "New application…" : "Which application?"}</option>
      {(apps.data?.items ?? []).map((a) => <option key={a.id} value={a.id}>{a.company}{a.role ? `, ${a.role}` : ""}</option>)}
    </SelectBox>
  );
}

export function ClassifyRow({ defaultAppId, onSave, busy, hide }: { defaultAppId?: number | null; onSave: (c: ClassifyChoice) => void; busy: boolean; hide?: string | undefined }) {
  const [cls, setCls] = useState("");
  const [app, setApp] = useState(defaultAppId ? String(defaultAppId) : "");
  const [company, setCompany] = useState("");
  const needsApp = NEEDS_APP.has(cls);
  const save = () => onSave({
    class: cls,
    ...(needsApp && app ? { app_id: Number(app) } : {}),
    ...(needsApp && !app && company.trim() ? { create: { company: company.trim() } } : {}),
  });
  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label="What is this email?" className="flex flex-wrap gap-2.5">
        {CLASS_OPTIONS.filter(([k]) => k !== hide).map(([k, v]) => (
          <button key={k} type="button" role="radio" aria-checked={cls === k} onClick={() => setCls(cls === k ? "" : k)} className={cx("inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-[18px] font-semibold", cls === k ? "akey" : "key")}>
            {cls === k && <CheckIcon size={15} />}{v}
          </button>
        ))}
      </div>
      {cls && (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-muted">{EFFECT[cls]}</p>
          <div className="flex flex-wrap items-center gap-3">
            {needsApp && <AppPicker value={app} onChange={setApp} />}
            {needsApp && !app && <input aria-label="Company for the new application" placeholder="Company" value={company} onChange={(e) => setCompany(e.target.value)} className={cx(fieldBase, "h-[46px] flex-[1_1_160px] sm:max-w-[220px]")} />}
            <Button variant="primary" disabled={busy || (needsApp && !app && !company.trim())} onClick={save}>Save</Button>
          </div>
        </div>
      )}
    </div>
  );
}
