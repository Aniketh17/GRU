// Inbox triage (Revamp 3D): job mail GRU could not classify. Pick what it is, link it, or say it is not job related.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { MailViewer } from "../components/MailViewer.tsx";
import { ClassifyRow, type ClassifyChoice } from "../components/ClassifyRow.tsx";
import { useToast } from "../components/Toast.tsx";
import { Button, Card, EmptyState, ErrorState, PageHeader, Pill, SkeletonRows } from "../components/ui.tsx";
import { api, type InboxItem } from "../lib/api.ts";
import { formatDateTime, formatRelative } from "../lib/format.ts";


export function InboxPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["inbox"], queryFn: api.inbox });
  const [view, setView] = useState<InboxItem | null>(null);
  const done = () => { qc.invalidateQueries({ queryKey: ["inbox"] }); qc.invalidateQueries({ queryKey: ["inboxCount"] }); qc.invalidateQueries({ queryKey: ["applications"] }); qc.invalidateQueries({ queryKey: ["brief"] }); };
  const toast = useToast();
  const ignore = useMutation({
    mutationFn: (v: { it: InboxItem; block: boolean }) => api.inboxIgnore({ account_id: v.it.account_id, gmail_id: v.it.gmail_id, block_sender: v.block }),
    onSuccess: (r) => { done(); toast({ text: r.blocked ? `Forgotten. GRU will no longer read mail from ${r.blocked}.` : "Forgotten. Not job related." }); },
  });
  const classify = useMutation({
    mutationFn: (v: { it: InboxItem; c: ClassifyChoice }) => api.inboxClassify({ account_id: v.it.account_id, gmail_id: v.it.gmail_id, class: v.c.class, ...(v.c.app_id ? { app_id: v.c.app_id } : {}), ...(v.c.create ? { create: v.c.create } : {}) }),
    onSuccess: () => { done(); toast({ text: "Saved" }); },
    onError: () => toast({ text: "Couldn’t save that" }),
  });
  const unblock = useMutation({ mutationFn: api.inboxUnblock, onSuccess: () => { done(); toast({ text: "Sender allowed again" }); } });
  const items = q.data?.items ?? [];

  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-col gap-4">
      <PageHeader title="Inbox" subtitle="Mail GRU could not work out. You decide what it is; wrongly pulled mail can be forgotten, and a sender can be blocked so GRU never reads it again." />
      {q.isPending ? <SkeletonRows rows={3} label="Loading inbox" /> : q.isError ? <ErrorState onRetry={() => q.refetch()} /> : items.length === 0 ? (
        <Card><EmptyState title="Nothing needs sorting">When GRU can’t tell what a job email means, it lands here so you can classify it in one tap.</EmptyState></Card>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {items.map((it) => (
            <li key={`${it.account_id}:${it.gmail_id}`}>
              <Card className="flex flex-col gap-2.5 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="m-0 truncate text-[15px] font-semibold">{it.subject ?? "Subject not kept"}</p>
                    <p className="m-0 truncate text-[13px] text-muted">{it.from ?? it.domain ?? "Unknown sender"}</p>
                  </div>
                  <span className="flex-none text-[12px] text-muted" title={formatDateTime(it.at)}>{formatRelative(it.at)}</span>
                </div>
                <p className="m-0 text-[12.5px] text-ink-2">{it.unreadable ? "GRU couldn’t read the text of this email." : "GRU read it but couldn’t tell what it means."} {it.app_id ? "It looks related to an application you track." : ""}</p>
                <ClassifyRow defaultAppId={it.app_id} busy={classify.isPending} onSave={(c) => c.class === "not_job" ? ignore.mutate({ it, block: false }) : classify.mutate({ it, c })} />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setView(it)}>Open email</Button>
                  <Button size="sm" variant="quiet" onClick={() => ignore.mutate({ it, block: false })}>Not job related</Button>
                  {it.domain && <Button size="sm" variant="quiet" onClick={() => ignore.mutate({ it, block: true })}>Never read {it.domain}</Button>}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {(q.data?.blocked.length ?? 0) > 0 && (
        <Card className="flex flex-col gap-2 p-4">
          <h2 className="m-0 text-[14px] font-semibold">Blocked senders</h2>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {q.data?.blocked.map((d) => <li key={d}><Pill tone="neutral">{d}</Pill> <button type="button" className="cursor-pointer text-[12px] text-accent-text underline" onClick={() => unblock.mutate(d)}>allow</button></li>)}
          </ul>
        </Card>
      )}
      {view && <MailViewer accountId={view.account_id} gmailId={view.gmail_id} onClose={() => setView(null)} />}
    </div>
  );
}

