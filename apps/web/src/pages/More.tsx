// Phone "More" tab: the sections that don't fit in the bottom bar.
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { openSearch } from "../components/AppShell.tsx";
import { CalendarIcon, ChartIcon, ChevronRight, NoteIcon, PeopleIcon, SearchIcon, SettingsIcon } from "../components/Icons.tsx";
import { RefreshButton, useRefresh } from "../components/Refresh.tsx";
import { ThemePicker } from "../components/ThemeContext.tsx";
import { btnClass, Card, PageHeader } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { formatAgo } from "../lib/format.ts";

const PAGES = [
  { to: "/calendar", label: "Calendar", icon: CalendarIcon },
  { to: "/network", label: "Network", icon: PeopleIcon },
  { to: "/notes", label: "Notes", icon: NoteIcon },
  { to: "/insights", label: "Insights", icon: ChartIcon },
] as const;
const rowCls = "flex min-h-[60px] w-full cursor-pointer items-center gap-4 px-5 text-left text-[17px] font-semibold text-ink no-underline";

export function MorePage() {
  const mail = useQuery({ queryKey: ["mailAccounts"], queryFn: api.mailAccounts });
  const { refresh, busy } = useRefresh();
  const last = Math.max(0, ...(mail.data?.accounts ?? []).map((a) => a.last_sync_at ?? 0));
  return (
    <>
      <PageHeader title="More" />
      <Card>
        <ul className="m-0 list-none p-0">
          {PAGES.map(({ to, label, icon: Icon }) => <li key={to} className="border-t border-line first:border-t-0"><Link to={to} className={rowCls}><Icon size={21} /><span className="flex-1">{label}</span><span className="text-muted"><ChevronRight size={16} /></span></Link></li>)}
        </ul>
      </Card>
      <Card>
        <Link to="/settings" className={rowCls}><SettingsIcon size={21} /><span className="flex-1">Settings</span><span className="text-muted"><ChevronRight size={16} /></span></Link>
        <button type="button" onClick={openSearch} className={`${rowCls} border-t border-line`}><SearchIcon size={21} /><span className="flex-1">Search</span></button>
      </Card>
      <ThemePicker />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-muted">{last > 0 ? `Gmail checked ${formatAgo(last)}` : "You can also pull down on any page"}</span>
        <RefreshButton onClick={() => void refresh()} busy={busy} className={btnClass("secondary", "sm")} />
      </div>
    </>
  );
}
