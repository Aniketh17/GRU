// Local stroke icons (design system: 1.7 px stroke). No icon font, no CDN.
import type { ReactNode, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number; label?: string };

function Icon({ size = 18, label, children, strokeWidth = 1.7, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      {...rest}
    >
      {children}
    </svg>
  );
}

export const SunIcon = (p: IconProps) => (
  <Icon {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></Icon>
);
export const MoonIcon = (p: IconProps) => <Icon {...p}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></Icon>;
export const AutoIcon = (p: IconProps) => (
  <Icon {...p}><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor" /></Icon>
);
export const ListIcon = (p: IconProps) => <Icon {...p}><path d="M4 5h16M4 12h16M4 19h10" /></Icon>;
export const SettingsIcon = (p: IconProps) => <Icon {...p}><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></Icon>;
export const PlusIcon = (p: IconProps) => <Icon strokeWidth={2.2} {...p}><path d="M12 5v14M5 12h14" /></Icon>;
export const SearchIcon = (p: IconProps) => <Icon {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Icon>;
export const ChevronLeft = (p: IconProps) => <Icon strokeWidth={2.2} {...p}><path d="m15 18-6-6 6-6" /></Icon>;
export const ChevronDown = (p: IconProps) => <Icon strokeWidth={2.2} {...p}><path d="m6 9 6 6 6-6" /></Icon>;
export const CloseIcon = (p: IconProps) => <Icon strokeWidth={2.2} {...p}><path d="M6 6l12 12M18 6 6 18" /></Icon>;
export const LockIcon = (p: IconProps) => <Icon {...p}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></Icon>;
export const WarningIcon = (p: IconProps) => (
  <Icon {...p}><path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></Icon>
);
export const OfflineIcon = (p: IconProps) => <Icon {...p}><path d="M2 8.8a15 15 0 0 1 20 0M5 12.6a10 10 0 0 1 14 0M8.5 16.4a5 5 0 0 1 7 0M12 20h.01M3 3l18 18" /></Icon>;
export const BriefcaseIcon = (p: IconProps) => (
  <Icon {...p}><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></Icon>
);
export const MoreIcon = (p: IconProps) => (
  <Icon {...p} fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></Icon>
);
export const TrashIcon = (p: IconProps) => <Icon {...p}><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></Icon>;
export const CheckIcon = (p: IconProps) => <Icon strokeWidth={2.4} {...p}><path d="m5 12 5 5 9-10" /></Icon>;
export const InboxIcon = (p: IconProps) => (
  <Icon {...p}><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></Icon>
);

export const NoteIcon = (p: IconProps) => <Icon {...p}><path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5" /></Icon>;
export const MicIcon = (p: IconProps) => <Icon {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></Icon>;

export const PeopleIcon = (p: IconProps) => <Icon {...p}><circle cx="9" cy="8" r="3.2" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5.2a3.2 3.2 0 0 1 0 5.6M18 14.2A6.5 6.5 0 0 1 21.5 20" /></Icon>;

export const CalendarIcon = (p: IconProps) => <Icon {...p}><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></Icon>;

export const RefreshIcon = (p: IconProps) => <Icon {...p}><path d="M20 11a8 8 0 0 0-14.3-4.6L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14.3 4.6l1.7-2.1M20 20v-4.5h-4.5" /></Icon>;
export const ChartIcon = (p: IconProps) => <Icon {...p}><path d="M5 20v-7M12 20V5M19 20v-10" /></Icon>;
export const OutIcon = (p: IconProps) => <Icon {...p}><path d="M8 16 18 6M10 6h8v8" /></Icon>;
export const ChevronRight = (p: IconProps) => <Icon strokeWidth={2.2} {...p}><path d="m9 18 6-6-6-6" /></Icon>;
export const GlassesIcon = (p: IconProps) => <Icon {...p}><circle cx="6.5" cy="14" r="3.8" /><circle cx="17.5" cy="14" r="3.8" /><path d="M10.3 13.2c1-.9 2.4-.9 3.4 0M2.700 13 5 6M21.300 13 19 6" /></Icon>;

/** GRU's mark: a hill on the harbour. */
export const Mark = ({ size = 34, className }: { size?: number; className?: string }) => (
  <svg width={size} height={size} viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true" className={className}>
    <path d="M3 23.5c5 0 7-10 14-10s9 10 14 10M7 28.5h20" />
  </svg>
);
