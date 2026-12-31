// Inbox: the one place where something waits for Ani (D-079, D-080). "Needs you" is suggestions to confirm, mail GRU could
// not sort and drafts that are ready. "Done for you" is one history of everything GRU and Muse handled, with Undo.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { AppPicker, ClassifyRow, type ClassifyChoice } from "../components/ClassifyRow.tsx";
import { CheckIcon, GlassesIcon } from "../components/Icons.tsx";
import { FORMAT_LABEL, Facts, FollowUpDraft, PickTime, TASK_TITLE, taskOutcome, useMuse, useMuseRefresh } from "../components/Muse.tsx";
import { useToast } from "../components/Toast.tsx";
import { Button, Card, EmptyState, ErrorState, Hero, PageHeader, Row, SectionTitle, Segmented, SkeletonRows, btnClass, cx, useWide } from "../components/ui.tsx";
import { ApiError, api, type InboxItem, type MuseChange, type MuseData, type MuseTask, type ReviewItem, type Status } from "../lib/api.ts";
import { STATUS_LABEL, formatAgo, formatRelative, formatTime, formatWhen } from "../lib/format.ts";

type Entry =
  | { key: string; at: number; from: string; line: string; type: "ready"; task: MuseTask }
  | { key: string; at: number; from: string; line: string; type: "review"; item: ReviewItem }
  | { key: string; at: number; from: string; line: string; type: "mail"; mail: InboxItem };

const CLASS_WORD: Record<string, string> = {
  interview: "interview", assessment: "assessment", offer: "offer", rejection: "rejection", application_received: "confirmation", update: "update",
  recruiter: "recruiter message", alert: "job alert", not_job: "not about a job",
};
/** "Careers <jobs@x.co>" → "Careers". */
const senderName = (from: string | null | undefined): string | null => (from ? from.replace(/<[^>]*>/g, "").replace(/"/g, "").trim() || from : null);
const shortTime = (at: number) => (formatRelative(at) === "Today" ? formatTime(at) : formatRelative(at));

export function InboxPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "done" ? "done" : params.get("tab") === "blocked" ? "blocked" : "needs";
  const review = useQuery({ queryKey: ["review"], queryFn: api.listReview });
  const inbox = useQuery({ queryKey: ["inbox"], queryFn: api.inbox });
  const muse = useMuse();

  const entries: Entry[] = [
    ...(muse.data?.ready ?? []).map((task): Entry => ({ key: `t${task.id}`, at: task.done_at ?? task.created_at, from: task.company, line: task.kind === "reply_check" ? "A follow-up is ready to send" : "Pick an interview time", type: "ready", task })),
    ...(review.data?.items ?? []).map((item): Entry => ({ key: `r${item.id}`, at: item.receivedAt ?? item.createdAt, from: item.company ?? item.proposal?.company ?? senderName(item.context?.from) ?? "Unknown sender", line: item.context?.subject ?? "An email to check", type: "review", item })),
    ...(inbox.data?.items ?? []).map((mail): Entry => ({ key: `m${mail.account_id}:${mail.gmail_id}`, at: mail.at, from: senderName(mail.from) ?? mail.domain ?? "Unknown sender", line: mail.subject ?? "Subject not kept", type: "mail", mail })),
  ].sort((a, b) => b.at - a.at);
  const blocked = inbox.data?.blocked ?? [];
  const setTab = (k: string) => setParams(k === "needs" ? {} : { tab: k }, { replace: true });

  return (
    <>
      <PageHeader title="Inbox" subtitle="Only what needs your decision. GRU files the rest." />
      <Segmented label="Inbox sections" value={tab} onChange={setTab} items={[{ key: "needs", label: "Needs you", count: entries.length }, { key: "done", label: "Done for you" }, { key: "blocked", label: "Blocked", count: blocked.length }]} />
      {tab === "done" ? <DoneForYou muse={muse.data} loading={muse.isPending} onRetry={() => muse.refetch()} />
        : tab === "blocked" ? <Blocked domains={blocked} />
        : review.isPending || inbox.isPending ? <Card className="pt-2"><SkeletonRows rows={4} label="Loading inbox" /></Card>
        : review.isError || inbox.isError ? <Card><ErrorState onRetry={() => { void review.refetch(); void inbox.refetch(); }} /></Card>
        : <NeedsYou entries={entries} />}
    </>
  );
}

function NeedsYou({ entries }: { entries: Entry[] }) {
  const wide = useWide();
  const [key, setKey] = useState<string | null>(null);
  const at = Math.max(0, entries.findIndex((e) => e.key === key));
  const cur = entries[at];
  if (!cur) return <Card><EmptyState icon={<CheckIcon size={20} />} title="You’re all caught up" action={<Link to="/inbox?tab=done" className={btnClass()}>See what was done for you</Link>}>When an email needs your decision, it appears here with everything GRU knows about it.</EmptyState></Card>;
  const next = entries[(at + 1) % entries.length];
  const detail = <Detail key={cur.key} entry={cur} />;
  if (!wide) {
    return (
      <>
        {entries.length > 1 && (
          <div className="-mb-2 flex items-center justify-between gap-3">
            <span className="text-muted">{at + 1} of {entries.length} waiting</span>
            <Button size="sm" onClick={() => setKey(next?.key ?? null)}>Skip for now</Button>
          </div>
        )}
        <Card className="p-5">{detail}</Card>
      </>
    );
  }
  return (
    <div className="grid grid-cols-[minmax(280px,360px)_minmax(0,1fr)] items-start gap-6">
      <Card className="flex flex-col gap-1 p-3.5" aria-label="Waiting for you">
        {entries.map((e) => (
          <button key={e.key} type="button" aria-current={e.key === cur.key ? "true" : undefined} onClick={() => setKey(e.key)} className={cx("flex cursor-pointer items-start justify-between gap-3 rounded-[14px] p-4 text-left", e.key === cur.key ? "well" : "hover:bg-line")}>
            <span className="min-w-0"><span className="block truncate text-[16px] font-semibold">{e.from}</span><span className="block truncate text-muted">{e.line}</span></span>
            <span className="flex-none text-muted">{shortTime(e.at)}</span>
          </button>
        ))}
        <p className="m-0 px-4 pt-6 pb-2 text-muted">Subjects and senders are deleted after 30 days.</p>
      </Card>
      <Card className="p-8">{detail}</Card>
    </div>
  );
}

function Detail({ entry }: { entry: Entry }) {
  if (entry.type === "ready") {
    return (
      <div className="flex flex-col gap-5">
        <h2 className="h-item m-0">{entry.task.kind === "reply_check" ? `Follow up with ${entry.from}` : `When suits you for ${entry.from}?`}</h2>
        {entry.task.kind === "reply_check" ? <FollowUpDraft task={entry.task} bare /> : <PickTime task={entry.task} />}
        {entry.task.app_id && <p className="m-0"><Link to={`/applications/${entry.task.app_id}?status=all`} className="lnk">Open application</Link></p>}
      </div>
    );
  }
  return entry.type === "review" ? <ReviewDetail item={entry.item} from={entry.from} /> : <MailDetail mail={entry.mail} from={entry.from} />;
}

/** The email itself, on paper. Read live from Gmail for this screen only; GRU never stores the text. */
function Letter({ accountId, gmailId, subject, from, at }: { accountId: number | null; gmailId: string | null; subject: string | null; from: string; at: number }) {
  const q = useQuery({ queryKey: ["mail-view", accountId, gmailId], queryFn: () => api.mailView(accountId ?? 0, gmailId ?? ""), enabled: accountId !== null && gmailId !== null, retry: false, staleTime: 5 * 60_000 });
  return (
    <>
      <div>
        <h2 className="h-item m-0 break-words">{subject ?? "Subject not kept"}</h2>
        <p className="m-0 mt-1.5 text-[16px] text-muted">From {from}, {formatRelative(at).toLowerCase()} at {formatTime(at)}</p>
      </div>
      {accountId !== null && gmailId !== null && (
        q.isPending ? <div className="paper rounded-[4px] pt-3"><SkeletonRows rows={2} label="Opening email" /></div>
          : q.data?.text ? <div tabIndex={0} role="region" aria-label="Email text" className="paper max-h-[320px] overflow-y-auto rounded-[4px] px-6 py-5 font-serif text-[17px] leading-[1.55] break-words whitespace-pre-wrap sm:px-7">{q.data.text}</div>
          : <p className="m-0 text-muted">GRU can’t show the text of this one. Find it in Gmail by its subject.</p>
      )}
    </>
  );
}
/** The address comes with the email itself, so it opens the right Google account. */
function GmailLink({ accountId, gmailId }: { accountId: number | null; gmailId: string | null }) {
  const q = useQuery({ queryKey: ["mail-view", accountId, gmailId], queryFn: () => api.mailView(accountId ?? 0, gmailId ?? ""), enabled: accountId !== null && gmailId !== null, retry: false, staleTime: 5 * 60_000 });
  return q.data ? <a href={q.data.gmail_url} target="_blank" rel="noopener noreferrer" className={btnClass("quiet")}>Open in Gmail</a> : null;
}

function ReviewDetail({ item, from }: { item: ReviewItem; from: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = useMuseRefresh();
  const [app, setApp] = useState("");
  const p = item.proposal;
  const cls = p?.class ?? "";
  const byMuse = p?.source === "muse" && Boolean(cls);
  const status = p?.suggested ?? null;
  const target = item.appId ?? p?.app_id ?? null;
  const needsApp = byMuse && status !== null && !target && !p?.create;
  const done = () => { refresh(); void qc.invalidateQueries({ queryKey: ["inboxApps"] }); };
  const resolve = useMutation({
    mutationFn: (action: "confirm" | "dismiss" | "accept") => api.resolveReview(item.id, { action, ...(app ? { appId: Number(app) } : target ? { appId: target } : {}), ...(action === "confirm" && status ? { status } : {}) }),
    onSuccess: (_r, a) => { done(); toast({ text: a === "dismiss" ? "Okay, nothing changed" : cls === "not_job" ? "Forgotten" : p?.interview_at ? "Saved, and in your calendar" : "Saved" }); },
    onError: (e) => toast({ text: e instanceof ApiError && e.code === "needs_application" ? "Choose which application it belongs to first" : "Couldn’t save that. Try again." }),
  });
  const classify = useMutation({
    mutationFn: (choice: ClassifyChoice) => api.reviewClassify(item.id, choice),
    onSuccess: () => { done(); toast({ text: "Saved" }); },
    onError: () => toast({ text: "Couldn’t save that. Try again." }),
  });
  const busy = resolve.isPending || classify.isPending;
  const word = CLASS_WORD[cls] ?? (status ? STATUS_LABEL[status].toLowerCase() : "");
  const reason = p?.reason?.replace(/^Muse \(\d+%\): /, "") ?? "";
  const company = item.company ?? p?.create?.company ?? p?.company ?? null;
  const move = status && item.appStatus && item.appStatus !== status ? `Moves from ${STATUS_LABEL[item.appStatus]} to ${STATUS_LABEL[status]}.` : p?.create && status ? `Adds a new application at ${p.create.company}.` : "";
  const suggests = byMuse || status !== null;

  return (
    <div className="flex flex-col gap-6">
      <Letter accountId={item.accountId} gmailId={item.gmailId} subject={item.context?.subject ?? null} from={senderName(item.context?.from) ?? from} at={item.receivedAt ?? item.createdAt} />

      {suggests && (
        <div className="well flex flex-col gap-4 rounded-[14px] p-5">
          <div className="flex items-start gap-3.5">
            {byMuse && <span className="mt-0.5 text-accent-text"><GlassesIcon size={24} /></span>}
            <div className="min-w-0">
              <p className="m-0 text-[16px] font-semibold">{cls === "not_job" ? "This looks like it’s not about a job" : `This looks like ${/^[aeiou]/.test(word) ? "an" : "a"} ${word}`}{p?.confidence ? `, ${Math.round(p.confidence * 100)}% sure` : ""}</p>
              {reason && <p className="m-0 text-ink-2">{reason}{byMuse ? " Read by Muse." : ""}</p>}
            </div>
          </div>
          {byMuse && <Facts rows={[
            ["For", company ? `${company}${p?.create?.role ? `, ${p.create.role}` : ""}` : null],
            ["When", p?.interview_at ? formatWhen(p.interview_at) : null],
            ["How", p?.interview_format ? (FORMAT_LABEL[p.interview_format] ?? p.interview_format) : null],
            ["With", item.context?.interview_people ?? null],
            ["Link", item.context?.interview_link ?? null],
            ["Due", p?.deadline_at ? formatWhen(p.deadline_at) : null],
            ["Next", p?.next_action ?? null],
          ]} />}
        </div>
      )}

      {suggests && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="m-0 min-w-0 flex-[1_1_220px] text-muted">
            {cls === "not_job" ? "GRU deletes the subject and sender. This can’t be undone." : <>{move} {p?.interview_at ? "Goes in your calendar with reminders." : p?.deadline_at ? "Adds the deadline to your calendar." : ""}</>}
          </p>
          <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
            {needsApp && <AppPicker value={app} onChange={setApp} allowNew={false} />}
            <Button variant={cls === "not_job" ? "danger" : "primary"} className="flex-1 sm:flex-none" disabled={busy || (needsApp && !app)} onClick={() => resolve.mutate(byMuse ? "accept" : "confirm")}>{cls === "not_job" ? "Forget it" : `Confirm ${word}`}</Button>
          </div>
        </div>
      )}

      <div className="border-t border-line pt-6">
        <h3 className="h-sec m-0 mb-4">{suggests ? "Not right? What is it?" : "What is this?"}</h3>
        <ClassifyRow defaultAppId={item.appId} busy={busy} hide={suggests ? cls : undefined} onSave={(c) => classify.mutate(c)} />
      </div>
      <div className="flex flex-wrap gap-3 border-t border-line pt-6">
        <GmailLink accountId={item.accountId} gmailId={item.gmailId} />
        {cls !== "not_job" && <Button variant="quiet" disabled={busy} onClick={() => classify.mutate({ class: "not_job" })}>Not job related</Button>}
        <Button variant="quiet" disabled={busy} onClick={() => resolve.mutate("dismiss")}>Leave it as it is</Button>
      </div>
    </div>
  );
}

function MailDetail({ mail, from }: { mail: InboxItem; from: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const done = () => { for (const k of ["inbox", "inboxCount", "applications", "summary", "brief", "muse"]) void qc.invalidateQueries({ queryKey: [k] }); };
  const ignore = useMutation({
    mutationFn: (block: boolean) => api.inboxIgnore({ account_id: mail.account_id, gmail_id: mail.gmail_id, block_sender: block }),
    onSuccess: (r) => { done(); toast({ text: r.blocked ? `Forgotten. GRU won’t read mail from ${r.blocked} again.` : "Forgotten" }); },
    onError: () => toast({ text: "Couldn’t save that. Try again." }),
  });
  const classify = useMutation({
    mutationFn: (c: ClassifyChoice) => api.inboxClassify({ account_id: mail.account_id, gmail_id: mail.gmail_id, class: c.class, ...(c.app_id ? { app_id: c.app_id } : {}), ...(c.create ? { create: c.create } : {}) }),
    onSuccess: () => { done(); toast({ text: "Saved" }); },
    onError: () => toast({ text: "Couldn’t save that. Try again." }),
  });
  const busy = ignore.isPending || classify.isPending;
  return (
    <div className="flex flex-col gap-6">
      <Letter accountId={mail.account_id} gmailId={mail.gmail_id} subject={mail.subject} from={from} at={mail.at} />
      <div className="border-t border-line pt-6">
        <h3 className="h-sec m-0 mb-1">What is this?</h3>
        <p className="m-0 mb-4 text-muted">{mail.unreadable ? "GRU couldn’t read the text of this email." : "GRU read it but couldn’t tell what it means."}{mail.app_id ? " It looks related to an application you track." : ""}</p>
        <ClassifyRow defaultAppId={mail.app_id} busy={busy} onSave={(c) => classify.mutate(c)} />
      </div>
      <div className="flex flex-wrap gap-3 border-t border-line pt-6">
        <GmailLink accountId={mail.account_id} gmailId={mail.gmail_id} />
        <Button variant="quiet" disabled={busy} onClick={() => ignore.mutate(false)}>Not job related</Button>
        {mail.domain && <Button variant="danger" disabled={busy} onClick={() => ignore.mutate(true)}>Never read {mail.domain}</Button>}
      </div>
    </div>
  );
}

function changeText(c: MuseChange): string {
  const [kind, , cls] = [c.type.split(":")[0], c.type.split(":")[1], c.type.split(":")[2]];
  if (kind === "status") {
    const to = c.type.slice(7) as Status;
    return `${c.from ? `Moved from ${STATUS_LABEL[c.from] ?? c.from} to` : "Set to"} ${STATUS_LABEL[to] ?? to}`;
  }
  return kind === "muse" ? `Filed an email: ${CLASS_WORD[cls ?? ""] ?? "update"}` : "Updated from an email";
}

function DoneForYou({ muse, loading, onRetry }: { muse: MuseData | undefined; loading: boolean; onRetry: () => void }) {
  const toast = useToast();
  const refresh = useMuseRefresh();
  const undo = useMutation({
    mutationFn: api.undo,
    onSuccess: (r) => { refresh(); toast({ text: `Back to ${STATUS_LABEL[r.status]}` }); },
    onError: () => toast({ text: "That change can no longer be undone" }),
  });
  if (loading) return <Card className="pt-2"><SkeletonRows rows={5} label="Loading history" /></Card>;
  if (!muse) return <Card><ErrorState onRetry={onRetry} /></Card>;
  const log = [
    ...muse.changes.map((c) => ({ key: `c${c.id}`, at: c.at, c, t: null as MuseTask | null })),
    ...muse.answered.map((t) => ({ key: `t${t.id}`, at: t.done_at ?? t.created_at, c: null as MuseChange | null, t })),
  ].sort((a, b) => b.at - a.at);
  const checked = muse.accuracy.right + muse.accuracy.changed;
  const n = (v: number, one: string) => `${v} ${one}${v === 1 ? "" : "s"}`;
  return (
    <>
      <Hero title={muse.week.emails + muse.week.jobs === 0 ? "Quiet week. No job email to sort yet." : `GRU read ${n(muse.week.emails, "job email")} and found ${n(muse.week.jobs, "job")} this week.`}>
        {muse.connected ? `Muse helps with research. It last checked ${formatAgo(muse.last_seen)}.` : <>Muse isn’t connected, so research is off. <Link to="/settings#s-muse" className="font-semibold text-white">Connect it in Settings</Link></>}
      </Hero>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_310px]">
        <div className="flex min-w-0 flex-col gap-6">
        <Card>
          <SectionTitle aside={<span className="text-muted">Last two weeks</span>}>What happened</SectionTitle>
          <div className="px-5 pb-3 sm:px-6">
            {log.length === 0 && <p className="m-0 border-t border-line py-4 text-muted">Nothing yet. Every change GRU makes for you is listed here, so you can check it or undo it.</p>}
            {log.map(({ key, at, c, t }) => c ? (
              <Row key={key} title={<Link to={`/applications/${c.app_id}?status=all`} className="text-ink no-underline hover:underline">{c.company}</Link>} note={<span className={cx(c.undone && "line-through")}>{changeText(c)}</span>}
                action={<><span className="text-muted">{c.undone ? "Undone" : `${formatRelative(at)}${c.by === "muse" ? ", by Muse" : ""}`}</span>{c.can_undo && <Button size="sm" disabled={undo.isPending} onClick={() => undo.mutate(c.id)}>Undo</Button>}</>} />
            ) : t ? (
              <Row key={key} title={t.app_id || t.job_id ? <Link to={t.app_id ? `/applications/${t.app_id}?status=all` : `/jobs/${t.job_id}`} className="text-ink no-underline hover:underline">{TASK_TITLE[t.kind](t)}</Link> : TASK_TITLE[t.kind](t)} note={taskOutcome(t)} action={<span className="text-muted">{formatRelative(at)}, by Muse</span>} />
            ) : null)}
          </div>
        </Card>
        <Filed />
        </div>
        <div className="flex flex-col gap-6">
          <Card className="p-6">
            <h2 className="h-sec m-0 mb-3">Being looked into</h2>
            {muse.waiting.length === 0 ? <p className="m-0 text-muted">Nothing right now.</p> : <ul className="m-0 flex list-none flex-col gap-2.5 p-0">{muse.waiting.map((t) => <li key={t.id}><span className="font-semibold">{TASK_TITLE[t.kind](t)}</span></li>)}</ul>}
            {muse.connected && <p className="m-0 mt-4 border-t border-line pt-4 text-muted">Muse checks around 7 in the morning and 7 at night.</p>}
          </Card>
          {checked > 0 && (
            <Card className="p-6">
              <h2 className="h-sec m-0 mb-2">How often it’s right</h2>
              <p className="m-0"><span className="num text-[30px]">{muse.accuracy.right} of {checked}</span></p>
              <p className="m-0 text-muted">Muse suggestions you confirmed unchanged</p>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

/** Job-site mail that isn't about an application: out of the way, but never lost without Ani being able to check. */
function Filed() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ["inboxFiled"], queryFn: api.inboxFiled });
  const keep = useMutation({
    mutationFn: api.inboxKeep,
    onSuccess: () => { for (const k of ["inboxFiled", "inbox", "inboxCount"]) void qc.invalidateQueries({ queryKey: [k] }); toast({ text: "Moved to Needs you" }); },
    onError: () => toast({ text: "Couldn’t move that. Try again." }),
  });
  if (!q.data || q.data.total === 0) return null;
  const { items, total } = q.data;
  return (
    <Card>
      <SectionTitle aside={<Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</Button>}>{`Filed out of your way, ${total}`}</SectionTitle>
      <p className="m-0 px-5 pb-5 text-muted sm:px-6">Connection requests, newsletters and other job-site mail that isn’t about an application. Kept for 30 days.</p>
      {open && (
        <div className="px-5 pb-3 sm:px-6">
          {items.map((m) => <Row key={`${m.account_id}:${m.gmail_id}`} title={m.subject ?? "Subject not kept"} note={`${senderName(m.from) ?? m.domain ?? "Unknown sender"}, ${formatRelative(m.at).toLowerCase()}`} action={<Button size="sm" disabled={keep.isPending} onClick={() => keep.mutate({ account_id: m.account_id, gmail_id: m.gmail_id })}>Move to inbox</Button>} />)}
          {total > items.length && <p className="m-0 border-t border-line py-4 text-muted">These are the newest {items.length}. The rest are in Gmail.</p>}
        </div>
      )}
    </Card>
  );
}

function Blocked({ domains }: { domains: string[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const unblock = useMutation({ mutationFn: api.inboxUnblock, onSuccess: () => { void qc.invalidateQueries({ queryKey: ["inbox"] }); toast({ text: "Sender allowed again" }); } });
  if (domains.length === 0) return <Card><EmptyState title="No blocked senders">Block a sender from an email you don’t want, and GRU never reads their mail again.</EmptyState></Card>;
  return (
    <Card className="max-w-[720px]">
      <SectionTitle>Blocked senders</SectionTitle>
      <div className="px-5 pb-3 sm:px-6">{domains.map((d) => <Row key={d} title={d} action={<Button size="sm" onClick={() => unblock.mutate(d)}>Allow again</Button>} />)}</div>
    </Card>
  );
}
