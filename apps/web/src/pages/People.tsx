// Recruiters and hiring contacts, built automatically from the people who email you about jobs.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { useToast } from "../components/Toast.tsx";
import { Button, Card, EmptyState, ErrorState, SkeletonRows, TextArea } from "../components/ui.tsx";
import { api, type Contact } from "../lib/api.ts";
import { daysSince, formatRelative } from "../lib/format.ts";

function ContactRow({ c }: { c: Contact }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [notes, setNotes] = useState(c.notes ?? "");
  const save = useMutation({
    mutationFn: () => api.saveContactNotes(c.id, notes),
    onSuccess: () => { setEditing(false); qc.invalidateQueries({ queryKey: ["contacts"] }); toast({ text: "Saved" }); },
  });
  const remove = useMutation({ mutationFn: () => api.deleteContact(c.id), onSuccess: () => qc.invalidateQueries({ queryKey: ["contacts"] }) });
  const days = daysSince(c.last_contact_at);
  return (
    <li className="flex flex-col gap-3 border-t border-line py-4 first:border-t-0">
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
        <div className="min-w-0 flex-[1_1_240px]">
          <p className="m-0 truncate text-[16px] font-semibold">{c.name ?? "Name not known"}</p>
          <p className="m-0 text-muted">{c.app_id ? <Link to={`/applications/${c.app_id}?status=all`} className="lnk">{c.company ?? "Application"}</Link> : c.company ?? "Company not known"}, wrote {formatRelative(c.last_contact_at).toLowerCase()}{days >= 7 ? <span className="text-amber-text"> (over a week)</span> : ""}</p>
          {c.email && <a href={`mailto:${c.email}`} className="lnk break-all">{c.email}</a>}
        </div>
        {!editing && (
          <div className="flex flex-wrap gap-2.5">
            {c.email && <Button size="sm" onClick={() => { void navigator.clipboard?.writeText(c.email ?? "").then(() => toast({ text: "Address copied" })).catch(() => toast({ text: "Couldn’t copy" })); }}>Copy address</Button>}
            <Button size="sm" onClick={() => setEditing(true)}>{c.notes ? "Edit note" : "Add note"}</Button>
            <Button size="sm" variant="quiet" aria-label={`Remove ${c.name ?? "contact"}`} onClick={() => remove.mutate()}>Remove</Button>
          </div>
        )}
      </div>
      {editing ? (
        <>
          <TextArea label="Private note, encrypted" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="flex gap-3"><Button variant="primary" onClick={() => save.mutate()}>Save note</Button><Button variant="quiet" onClick={() => setEditing(false)}>Cancel</Button></div>
        </>
      ) : c.notes ? <p className="well m-0 rounded-[14px] px-4 py-3 whitespace-pre-wrap">{c.notes}</p> : null}
    </li>
  );
}

/** The Recruiters tab of Network. */
export function Recruiters() {
  const q = useQuery({ queryKey: ["contacts"], queryFn: api.contacts });
  if (q.isPending) return <Card className="pt-2"><SkeletonRows rows={3} label="Loading recruiters" /></Card>;
  if (q.isError) return <Card><ErrorState onRetry={() => q.refetch()} /></Card>;
  if (q.data.items.length === 0) return <Card><EmptyState title="No recruiters yet">When a recruiter or hiring manager emails you, they appear here with their company.</EmptyState></Card>;
  return <Card className="px-5 py-1.5 sm:px-6"><ul className="m-0 list-none p-0">{q.data.items.map((c) => <ContactRow key={c.id} c={c} />)}</ul></Card>;
}
