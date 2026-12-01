// Classify an email by hand (Ani, 2026-12-01): read it, pick what it is from a dropdown, pick the application, save.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api.ts";
import { Button } from "./ui.tsx";

export const CLASS_OPTIONS: [string, string][] = [
  ["rejection", "Rejection (sets Rejected)"], ["interview", "Interview (sets Interview)"], ["assessment", "Assessment (sets Assessment)"],
  ["offer", "Offer (sets Offer)"], ["application_received", "Application received"], ["update", "Status update (no change)"],
  ["recruiter", "Recruiter message"], ["alert", "Job alert"], ["not_job", "Not job related (forget it)"],
];
const NEEDS_APP = new Set(["rejection", "interview", "assessment", "offer", "application_received", "update", "recruiter"]);

export interface ClassifyChoice { class: string; app_id?: number; create?: { company: string; role?: string } }

export function ClassifyRow({ defaultAppId, onSave, busy }: { defaultAppId?: number | null; onSave: (c: ClassifyChoice) => void; busy: boolean }) {
  const apps = useQuery({ queryKey: ["inboxApps"], queryFn: api.inboxApps, staleTime: 60_000 });
  const [cls, setCls] = useState("");
  const [app, setApp] = useState(defaultAppId ? String(defaultAppId) : "");
  const [company, setCompany] = useState("");
  const needsApp = NEEDS_APP.has(cls);
  const save = () => onSave({
    class: cls,
    ...(needsApp && app ? { app_id: Number(app) } : {}),
    ...(needsApp && !app && company.trim() ? { create: { company: company.trim() } } : {}),
  });
  const sel = "h-9 min-w-0 rounded-[10px] border border-line bg-surface px-2 text-[13px]";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="What is this email?" value={cls} onChange={(e) => setCls(e.target.value)} className={`${sel} flex-1 sm:flex-none`}>
        <option value="">What is this email?</option>
        {CLASS_OPTIONS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      {needsApp && (
        <select aria-label="Which application?" value={app} onChange={(e) => setApp(e.target.value)} className={`${sel} flex-1 sm:max-w-[260px]`}>
          <option value="">New application…</option>
          {(apps.data?.items ?? []).map((a) => <option key={a.id} value={a.id}>{a.company}{a.role ? ` · ${a.role}` : ""}</option>)}
        </select>
      )}
      {needsApp && !app && <input aria-label="Company for the new application" placeholder="Company" value={company} onChange={(e) => setCompany(e.target.value)} className={`${sel} flex-1 sm:max-w-[180px]`} />}
      <Button size="sm" variant="primary" disabled={!cls || busy || (needsApp && !app && !company.trim())} onClick={save}>Save</Button>
    </div>
  );
}
