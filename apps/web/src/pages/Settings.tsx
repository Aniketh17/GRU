import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { HoldButton, Modal } from "../components/Dialog.tsx";
import { AllowanceCard, ExportCard, ExtensionCard, HandsFreeCard, MailToolsCard, MuseCard, ResumeCard, SearchProfileCard, SearchShortcutsCard, StandardAnswersCard } from "../components/SettingsCards.tsx";
import { ThemePicker } from "../components/ThemeContext.tsx";
import { useToast } from "../components/Toast.tsx";
import { Banner, Button, Card, Field, PageHeader, Pill, Row, Toggle } from "../components/ui.tsx";
import { api, type Settings } from "../lib/api.ts";
import { formatAgo } from "../lib/format.ts";

export function SettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const health = useQuery({ queryKey: ["health"], queryFn: api.health });
  const accountsQuery = useQuery({ queryKey: ["mailAccounts"], queryFn: api.mailAccounts });

  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const [draft, setDraft] = useState<Omit<Settings, "ntfy_configured"> | null>(null);
  const loop = draft ?? settingsQ.data;
  const upd = (p: Partial<Omit<Settings, "ntfy_configured">>) => loop && setDraft({ brief_time: loop.brief_time, stale_days: loop.stale_days, interview_stale_days: loop.interview_stale_days, shortlist_threshold: loop.shortlist_threshold, auto_status_from_text: loop.auto_status_from_text, remember_chat: loop.remember_chat, ...p });
  const saveLoop = useMutation({
    mutationFn: api.saveSettings,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["settings"] });
      qc.invalidateQueries({ queryKey: ["brief"] });
      setDraft(null);
      toast({ text: "Saved" });
    },
    onError: () => toast({ text: "Couldn’t save settings" }),
  });
  const [wipeOpen, setWipeOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [connectEmail, setConnectEmail] = useState("");
  const [phrase, setPhrase] = useState("");

  useEffect(() => {
    if (searchParams.get("connected")) {
      toast({ text: "Gmail connected" });
      searchParams.delete("connected");
      setSearchParams(searchParams, { replace: true });
      qc.invalidateQueries({ queryKey: ["mailAccounts"] });
    }
    const err = searchParams.get("error");
    if (err) {
      toast({ text: `Connection failed: ${err}` });
      searchParams.delete("error");
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams, toast, qc]);

  const connectMail = useMutation({
    mutationFn: (email: string) => api.connectMail(email),
    onSuccess: (data) => {
      location.assign(data.url);
    },
    onError: (err: Error) => {
      toast({ text: err.message || "Failed to start connection" });
    },
  });

  const disconnectMail = useMutation({
    mutationFn: (email: string) => api.disconnectMail(email),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["mailAccounts"] });
      toast({ text: "Mailbox disconnected" });
    },
    onError: (err: Error) => {
      toast({ text: err.message || "Failed to disconnect mailbox" });
    },
  });

  const togglePause = useMutation({
    mutationFn: (pause: boolean): Promise<{ paused: boolean }> => (pause ? api.pause() : api.resume()),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["health"] });
      toast({ text: r.paused ? "GRU paused" : "GRU resumed" });
    },
  });
  const wipe = useMutation({ mutationFn: () => api.wipe(phrase), onSuccess: () => location.assign("/locked") });
  const logout = useMutation({ mutationFn: api.logout, onSettled: () => location.assign("/login") });

  const closeWipe = () => {
    setWipeOpen(false);
    setPhrase("");
  };
  const paused = health.data?.paused ?? false;

  const accounts = accountsQuery.data?.accounts ?? [];
  const { hash } = useLocation();
  // Links such as /settings#s-muse land on that card once the page has its content.
  useEffect(() => { if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "center" }); }, [hash, accountsQuery.isSuccess, settingsQ.isSuccess]);

  return (
    <>
      <PageHeader title="Settings" subtitle="Everything here is yours alone. GRU has no other users." />

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <ResumeCard />

          <Card className="p-5 sm:p-6" aria-labelledby="s-acc">
            <div className="mb-3 flex items-start justify-between gap-4">
              <div>
                <h2 id="s-acc" className="h-sec m-0">Gmail</h2>
                <p className="m-0 mt-1 text-muted">Checked every 5 minutes. GRU only reads job email, and can’t send, change or delete anything.</p>
              </div>
              <Button size="sm" onClick={() => setConnectOpen(true)}>Connect</Button>
            </div>
            {accounts.length === 0 && <p className="m-0 border-t border-line pt-4 text-muted">No mailbox connected yet. Connect the one you use for job hunting.</p>}
            {accounts.map((acc) => (
              <div key={acc.id}>
                <Row title={<span className="break-all">{acc.email}</span>}
                  note={<><Pill tone={acc.status === "active" ? "accent" : acc.status === "needs_reauth" ? "red" : "neutral"}>{acc.status === "active" ? "Connected" : acc.status === "needs_reauth" ? "Needs reconnecting" : "Not connected"}</Pill>{acc.last_sync_at && acc.status === "active" ? <span>, checked {formatAgo(acc.last_sync_at)}</span> : null}</>}
                  action={<>
                    {acc.status !== "active" && <Button size="sm" variant="primary" onClick={() => connectMail.mutate(acc.email)} disabled={connectMail.isPending}>{acc.status === "needs_reauth" ? "Reconnect" : "Connect"}</Button>}
                    {acc.status !== "disconnected" && <Button size="sm" onClick={() => disconnectMail.mutate(acc.email)} disabled={disconnectMail.isPending}>Disconnect</Button>}
                  </>} />
                {acc.status === "active" && !acc.body_access && (
                  <Banner tone="accent" title="Turn on email details." action={<Button size="sm" onClick={() => connectMail.mutate(acc.email)} disabled={connectMail.isPending}>Reconnect</Button>}>Then GRU can find roles, interview times and meeting links by itself.</Banner>
                )}
                {acc.testing_mode_detected && <Banner tone="amber" title="Google test mode.">This connection expires after 7 days until the app is set to Production in Google Cloud Console.</Banner>}
              </div>
            ))}
          </Card>

          <MuseCard />
          <SearchProfileCard />
          <StandardAnswersCard />
          <SearchShortcutsCard />
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-4 p-5 sm:p-6" aria-labelledby="s-theme">
            <div>
              <h2 id="s-theme" className="h-sec m-0">Appearance</h2>
              <p className="m-0 mt-1 text-muted">Automatic is light from 9 am to 6:30 pm, Auckland time.</p>
            </div>
            <ThemePicker />
          </Card>

          <Card className="p-5 sm:p-6" aria-labelledby="s-loop">
            <h2 id="s-loop" className="h-sec m-0">Your day</h2>
            <p className="m-0 mt-1 mb-4 text-muted">Phone alerts are {settingsQ.data?.ntfy_configured ? "on" : "off until NTFY_TOPIC is set"}. They never include names or numbers.</p>
            {loop && (
              <>
                <div className="mb-5 grid gap-4 sm:grid-cols-2">
                  <Field label="Morning brief at" type="time" value={loop.brief_time} onChange={(e) => upd({ brief_time: e.target.value })} />
                  <Field label="Follow up after, days" type="number" min={1} max={90} value={loop.stale_days} onChange={(e) => upd({ stale_days: Number(e.target.value) })} />
                  <Field label="After an interview, days" type="number" min={1} max={90} value={loop.interview_stale_days} onChange={(e) => upd({ interview_stale_days: Number(e.target.value) })} />
                  <Field label="Show jobs that match" type="number" min={30} max={95} value={loop.shortlist_threshold} onChange={(e) => upd({ shortlist_threshold: Number(e.target.value) })} />
                </div>
                <Row className="!flex-nowrap" title="Update statuses by itself" note="When an email clearly says so. You can undo it for a day." action={<Toggle label="Update statuses by itself" checked={loop.auto_status_from_text} onChange={(v) => upd({ auto_status_from_text: v })} />} />
                <Row className="!flex-nowrap" title="Remember conversations" note="Keeps Talk to GRU chats for 30 days. Off means they’re deleted when you close it." action={<Toggle label="Remember conversations" checked={loop.remember_chat} onChange={(v) => upd({ remember_chat: v })} />} />
              </>
            )}
            <div className="border-t border-line pt-5"><Button variant="primary" disabled={!draft || saveLoop.isPending} onClick={() => draft && saveLoop.mutate(draft)}>Save</Button></div>
          </Card>

          <HandsFreeCard />
          <ExtensionCard />
          <AllowanceCard />
          <MailToolsCard />
          <ExportCard />

          <Card className="p-5 sm:p-6" aria-labelledby="s-danger">
            <h2 id="s-danger" className="h-sec m-0 mb-3">Safety</h2>
            <Row title="Sign out" note="You’re also signed out after 7 days without use." action={<Button size="sm" onClick={() => logout.mutate()} disabled={logout.isPending}>Sign out</Button>} />
            <Row className="!flex-nowrap" title="Pause GRU" note="Stops reading Gmail and all reminders. Your data stays." action={<Toggle label="Pause GRU" checked={paused} disabled={health.isPending || togglePause.isPending} onChange={(v) => togglePause.mutate(v)} />} />
            <Row title="Lock" note={<>Makes everything unreadable until you unlock it. Run <code>scripts/lock</code> on your computer.</>} />
            <Row title="Wipe everything" note="Disconnects Gmail and deletes every record." action={<Button size="sm" variant="danger" onClick={() => setWipeOpen(true)}>Wipe</Button>} />
          </Card>
        </div>
      </div>

      <Modal open={connectOpen} onClose={() => setConnectOpen(false)} title="Connect Gmail account">
        <p className="m-0">Google will ask you to allow read-only access. GRU opens only email about your job search, never stores the text, and can’t send or delete anything.</p>
        <Field label="Gmail address" type="email" placeholder="you@gmail.com" value={connectEmail} onChange={(e) => setConnectEmail(e.target.value)} />
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => setConnectOpen(false)}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!connectEmail.includes("@") || connectMail.isPending}
            onClick={() => connectMail.mutate(connectEmail)}
          >
            {connectMail.isPending ? "Connecting…" : "Continue to Google"}
          </Button>
        </div>
      </Modal>

      <Modal open={wipeOpen} onClose={closeWipe} title="Wipe everything?">
        <p className="m-0 text-ink-2">GRU will revoke Gmail access and delete every application, job, note, task, resume and interview record. You will be signed out.</p>
        <p className="m-0 text-muted">This can’t be undone in GRU. Cloudflare may keep restorable backups for up to 7 days; your encryption keys stay in your password manager.</p>
        <Field label="Type WIPE EVERYTHING to continue" value={phrase} autoComplete="off" onChange={(e) => setPhrase(e.target.value)} />
        <HoldButton seconds={10} disabled={phrase !== "WIPE EVERYTHING" || wipe.isPending} onComplete={() => wipe.mutate()}>
          {(left) => (wipe.isPending ? "Wiping…" : left < 10 ? `Keep holding, ${left} seconds` : "Hold for 10 seconds to wipe")}
        </HoldButton>
        {wipe.isError && <p role="alert" className="m-0 text-red-text">The wipe didn’t complete. Try again, or use the full teardown script.</p>}
        <Button onClick={closeWipe}>Cancel</Button>
      </Modal>
    </>
  );
}
