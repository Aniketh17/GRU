// Desktop (≥1024 px): a floating green rail. Phone: a floating tab bar with Talk to GRU in the middle.
// Seven places and Settings; older addresses (/review, /people, /agenda) still work and light up the place they moved to.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { api } from "../lib/api.ts";
import { sweepBigFeeds } from "../lib/feedsweep.ts";
import { isPhone, startWake, wakeEnabled, wakeSupported } from "../lib/wake.ts";
import { CommandPalette } from "./CommandPalette.tsx";
import { BriefcaseIcon, CalendarIcon, ChartIcon, InboxIcon, Mark, MicIcon, MoreIcon, NoteIcon, PeopleIcon, SearchIcon, SettingsIcon, SunIcon } from "./Icons.tsx";
import { PullToRefresh, RefreshButton, useRefresh } from "./Refresh.tsx";
import { VoiceAssistant } from "./VoiceAssistant.tsx";
import { Banner, cx } from "./ui.tsx";

const NAV = [
  { to: "/", label: "Today", icon: SunIcon, paths: [""] },
  { to: "/applications", label: "Jobs", icon: BriefcaseIcon, paths: ["applications", "jobs"] },
  { to: "/inbox", label: "Inbox", icon: InboxIcon, paths: ["inbox", "review"] },
  { to: "/calendar", label: "Calendar", icon: CalendarIcon, paths: ["calendar", "agenda"] },
  { to: "/network", label: "Network", icon: PeopleIcon, paths: ["network", "people"] },
  { to: "/notes", label: "Notes", icon: NoteIcon, paths: ["notes"] },
  { to: "/insights", label: "Insights", icon: ChartIcon, paths: ["insights"] },
] as const;

const talk = () => window.dispatchEvent(new CustomEvent("gru:voice", { detail: "open" }));
export const openSearch = () => window.dispatchEvent(new Event("gru:search"));

/** Things waiting, shown beside Jobs and Inbox. */
export function useCounts(): { jobs: number; inbox: number } {
  const brief = useQuery({ queryKey: ["brief"], queryFn: api.brief });
  const unsorted = useQuery({ queryKey: ["inboxCount"], queryFn: api.inboxCount });
  const muse = useQuery({ queryKey: ["muse"], queryFn: api.muse, staleTime: 60_000 });
  return { jobs: brief.data?.jobs.queue_count ?? 0, inbox: (brief.data?.review_count ?? 0) + (unsorted.data?.count ?? 0) + (muse.data?.ready.length ?? 0) };
}

function RailLink({ to, label, icon: Icon, on, count }: { to: string; label: string; icon: typeof SunIcon; on: boolean; count?: number }) {
  return (
    <Link to={to} aria-current={on ? "page" : undefined} className={cx("flex min-h-[46px] items-center gap-3 rounded-[14px] px-3.5 no-underline", on ? "rail-on font-semibold" : "font-medium text-[#c9d0c0] hover:text-white")}>
      <Icon size={20} />
      {label}
      {count ? <span className="ml-auto font-semibold tabular-nums">{count}<span className="sr-only"> waiting</span></span> : null}
    </Link>
  );
}

function Sidebar({ section, counts, refresh, busy }: { section: string; counts: { jobs: number; inbox: number }; refresh: () => void; busy: boolean }) {
  const icon = "grid size-10 cursor-pointer place-items-center rounded-full text-[#c9d0c0] hover:text-white";
  return (
    <nav aria-label="Primary" className="rail no-bar sticky top-5 hidden h-[calc(100dvh-40px)] w-[213px] flex-none flex-col gap-1 overflow-y-auto rounded-[24px] px-3.5 pt-5 pb-3.5 lg:flex">
      <div className="flex items-center pr-0 pb-4 pl-2.5">
        <Link to="/" aria-label="GRU, go to Today" className="flex items-center gap-2 font-serif text-[28px] leading-none font-semibold text-[#f0eadb] no-underline"><Mark className="text-[#e9d9b4]" size={32} />GRU</Link>
        <span className="ml-auto flex">
          <button type="button" aria-label="Search" title="Search (Ctrl K)" onClick={openSearch} className={cx(icon, "-mr-2")}><SearchIcon size={18} /></button>
          <RefreshButton onClick={refresh} busy={busy} label="" className={cx(icon, "-mr-1.5")} />
        </span>
      </div>
      {NAV.map((n) => <RailLink key={n.to} to={n.to} label={n.label} icon={n.icon} on={(n.paths as readonly string[]).includes(section)} count={n.label === "Jobs" ? counts.jobs : n.label === "Inbox" ? counts.inbox : 0} />)}
      <span className="mt-auto" />
      <RailLink to="/settings" label="Settings" icon={SettingsIcon} on={section === "settings"} />
      <button type="button" aria-label="Talk to GRU" onClick={talk} className="rail-on mt-2 flex min-h-[60px] flex-none cursor-pointer items-center gap-3 rounded-full px-2 font-semibold">
        <span className="brass grid size-[46px] place-items-center rounded-full"><MicIcon size={22} /></span>
        Talk to GRU
      </button>
    </nav>
  );
}

function TabBar({ section, counts }: { section: string; counts: { jobs: number; inbox: number } }) {
  const more = !["", "applications", "jobs", "inbox", "review"].includes(section);
  const tab = (to: string, label: string, Icon: typeof SunIcon, on: boolean, count = 0) => (
    <Link key={to} to={to} aria-current={on ? "page" : undefined} className={cx("relative flex min-h-[52px] flex-col items-center justify-center gap-[3px] rounded-[20px] no-underline", on ? "rail-on" : "text-[#c9d0c0]")}>
      <Icon size={21} />
      {label}
      {count > 0 && <span className="absolute top-1.5 left-[calc(50%+8px)] min-w-4 rounded-full bg-[#e9d9b4] px-1 text-center text-[11px] leading-4 text-[#23372b]">{count > 99 ? "99" : count}<span className="sr-only"> waiting</span></span>}
    </Link>
  );
  return (
    <nav aria-label="Primary" className="rail fixed inset-x-3 bottom-[max(14px,env(safe-area-inset-bottom))] z-40 grid grid-cols-5 items-center rounded-[26px] p-1.5 text-[12.5px] font-semibold lg:hidden">
      {tab("/", "Today", SunIcon, section === "")}
      {tab("/applications", "Jobs", BriefcaseIcon, section === "applications" || section === "jobs", counts.jobs)}
      <button type="button" aria-label="Talk to GRU" onClick={talk} className="brass grid size-[54px] cursor-pointer place-items-center justify-self-center rounded-full"><MicIcon size={24} /></button>
      {tab("/inbox", "Inbox", InboxIcon, section === "inbox" || section === "review", counts.inbox)}
      {tab("/more", "More", MoreIcon, more)}
    </nav>
  );
}

export function AppShell() {
  const health = useQuery({ queryKey: ["health"], queryFn: api.health, staleTime: 60_000 });
  const { refresh, busy } = useRefresh();
  const counts = useCounts();
  // Big company job feeds are swept here in the browser (quietly, every 6 hours at most) because they are too large for the free Worker.
  const qcShell = useQueryClient();
  // "Hey GRU": on-device wake word, if Ani turned it on for this device. Paused while the assistant is open.
  useEffect(() => {
    if (!isPhone() || !wakeEnabled() || navigator.webdriver) return;
    let stop: (() => void) | null = null;
    let alive = true;
    const arm = () => { void wakeSupported().then((ok) => { if (ok && alive) stop = startWake(() => window.dispatchEvent(new CustomEvent("gru:voice", { detail: "listen" }))); }); };
    const resume = () => { stop?.(); arm(); };
    arm();
    window.addEventListener("gru:assistant-closed", resume);
    window.addEventListener("gru:wake-changed", resume);
    return () => { alive = false; stop?.(); window.removeEventListener("gru:assistant-closed", resume); window.removeEventListener("gru:wake-changed", resume); };
  }, []);
  useEffect(() => {
    const t = window.setTimeout(() => { void sweepBigFeeds().then((n) => { if (n > 0) void qcShell.invalidateQueries({ queryKey: ["jobs"] }); }).catch(() => undefined); }, 4000);
    return () => window.clearTimeout(t);
  }, [qcShell]);
  const [searching, setSearching] = useState(false);
  const section = useLocation().pathname.split("/")[1] ?? "";
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearching((s) => !s); } };
    const onAsk = () => setSearching(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("gru:search", onAsk);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("gru:search", onAsk); };
  }, []);
  return (
    <div className="relative min-h-dvh bg-bg text-ink">
      {section === "" && <div aria-hidden="true" className="sky pointer-events-none absolute inset-x-0 top-0 h-[300px] lg:h-[400px]" />}
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-surface focus:px-5 focus:py-3">
        Skip to content
      </a>
      <div className="relative mx-auto flex max-w-[1520px] items-start lg:gap-8 lg:p-5">
        <Sidebar section={section} counts={counts} refresh={() => void refresh()} busy={busy} />
        <CommandPalette open={searching} onClose={() => setSearching(false)} />
        <VoiceAssistant />
        <PullToRefresh onRefresh={() => void refresh()} busy={busy} />
        <main id="main" className="pt-safe min-w-0 flex-1 px-4 pb-36 sm:px-6 lg:px-0 lg:pt-[22px] lg:pr-3 lg:pb-8">
          <div className="flex flex-col gap-6">
            {health.data?.paused && (
              <Banner tone="amber" title="GRU is paused.">Syncing and reminders are stopped. Resume it in Settings.</Banner>
            )}
            <div key={section} className="page-in flex flex-col gap-6"><Outlet /></div>
          </div>
        </main>
      </div>
      <TabBar section={section} counts={counts} />
    </div>
  );
}
