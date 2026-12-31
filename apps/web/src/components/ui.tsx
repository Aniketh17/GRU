// Design-system primitives (D-080, soft skeuomorphism). Raised = you can press it; sunken = you type in it or it is selected.
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { useId, useSyncExternalStore } from "react";
import { Link } from "react-router";
import type { Status } from "../lib/api.ts";
import { STATUS_LABEL } from "../lib/format.ts";
import { ChevronDown, OfflineIcon } from "./Icons.tsx";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

const WIDE = "(min-width: 1024px)";
const subscribeWide = (cb: () => void) => { const m = window.matchMedia(WIDE); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); };
/** True on a computer-sized window, where lists open beside their detail instead of on a new page. */
export const useWide = (): boolean => useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches);

type Variant = "primary" | "secondary" | "quiet" | "danger" | "brass";
type Size = "sm" | "md" | "lg";
const VARIANT: Record<Variant, string> = {
  primary: "akey",
  secondary: "key",
  quiet: "key text-ink-2",
  danger: "key text-red-text",
  brass: "brass",
};
const SIZE: Record<Size, string> = { sm: "min-h-10 px-4 text-[14.5px]", md: "min-h-11 px-5 text-[15px]", lg: "min-h-12 px-6 text-[16px]" };

/** The same raised key for buttons and for links that act like buttons. */
export const btnClass = (variant: Variant = "secondary", size: Size = "md", extra?: string): string =>
  cx("inline-flex cursor-pointer items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap no-underline disabled:cursor-not-allowed disabled:opacity-55", SIZE[size], VARIANT[variant], extra);

export function Button({ variant = "secondary", size = "md", className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return <button type="button" className={btnClass(variant, size, className)} {...rest} />;
}

export function Card({ className, children, as: As = "section", ...rest }: { className?: string; children: ReactNode; as?: "section" | "div" | "article" | "aside" } & Record<string, unknown>) {
  return <As className={cx("panel min-w-0 rounded-[20px]", className)} {...rest}>{children}</As>;
}

/** The green panel for the one thing a page wants to say. */
export function Hero({ kicker, title, children, action }: { kicker?: string; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <section className="hero-panel flex flex-wrap items-end justify-between gap-5 rounded-[20px] p-6 sm:p-8">
      <div className="min-w-0 flex-[1_1_300px]">
        {kicker && <p className="m-0 text-[15px] font-medium text-[#dfe6d8]">{kicker}</p>}
        <h2 className="h-item m-0 max-w-[24ch] text-white sm:max-w-[30ch]">{title}</h2>
        {children && <div className="mt-2.5 text-[16px] text-[#e4e9dd]">{children}</div>}
      </div>
      {action && <div className="flex w-full flex-wrap gap-3 sm:w-auto">{action}</div>}
    </section>
  );
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pt-5 pb-3 sm:px-6">
      <h2 className="h-sec m-0">{children}</h2>
      {aside}
    </div>
  );
}

/** One colour per status, so a glance tells you where each application stands (and it changes when the status does). */
export const STATUS_THEME: Record<Status, { text: string; dot: string; hint: string }> = {
  applied: { text: "text-blue-text", dot: "bg-blue", hint: "Applied, waiting to hear back" },
  assessment: { text: "text-amber-text", dot: "bg-amber", hint: "An assessment to complete" },
  interview: { text: "text-purple-text", dot: "bg-purple", hint: "In the interview stage" },
  offer: { text: "text-green-text", dot: "bg-green", hint: "You have an offer" },
  accepted: { text: "text-teal", dot: "bg-teal", hint: "You accepted. Congratulations" },
  declined: { text: "text-clay", dot: "bg-clay", hint: "You declined this one" },
  rejected: { text: "text-red-text", dot: "bg-red", hint: "Not moving forward" },
  withdrawn: { text: "text-muted", dot: "bg-muted", hint: "You withdrew" },
};

export function Bead({ tone, className, status }: { tone: string; className?: string; status?: Status }) {
  return <span aria-hidden="true" data-status={status} className={cx("size-[9px] flex-none rounded-full transition-colors duration-500 shadow-[inset_0_1px_1px_rgba(255,255,255,.45),0_1px_1px_rgba(0,0,0,.25)]", tone, className)} />;
}

export function StatusChip({ status }: { status: Status }) {
  return (
    <span className={cx("inline-flex items-center gap-2 font-semibold whitespace-nowrap transition-colors duration-500", STATUS_THEME[status].text)}>
      <Bead tone={STATUS_THEME[status].dot} />
      {STATUS_LABEL[status]}
    </span>
  );
}

type Tone = "neutral" | "accent" | "amber" | "red" | "purple";
export function Pill({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  const t: Record<Tone, string> = { neutral: "text-muted", accent: "text-accent-text", amber: "text-amber-text", red: "text-red-text", purple: "text-purple-text" };
  return <span className={cx("inline-flex items-center text-[14px] font-semibold", t[tone])}>{children}</span>;
}

/** GRU's honest verdict on a job: Apply, Stretch (a reach) or Skip (a must-have you lack). */
export function VerdictPill({ verdict }: { verdict: "apply" | "stretch" | "skip" | null | undefined }) {
  if (!verdict) return null;
  return <Pill tone={verdict === "apply" ? "accent" : verdict === "stretch" ? "amber" : "red"}>{verdict === "apply" ? "Apply" : verdict === "stretch" ? "Stretch" : "Skip"}</Pill>;
}

/** The match dial. The number is always readable as text; the arc is decoration. */
export function Dial({ value, size = 132 }: { value: number; size?: number }) {
  const pt = (deg: number) => { const q = ((deg - 90) * Math.PI) / 180; return `${(60 + 49 * Math.cos(q)).toFixed(1)} ${(60 + 49 * Math.sin(q)).toFixed(1)}`; };
  const v = Math.max(0, Math.min(100, value));
  return (
    <div role="img" aria-label={`${v} out of 100 match`} className="well relative flex-none rounded-full" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 120 120" fill="none" aria-hidden="true">
        <path d={`M ${pt(-120)} A 49 49 0 1 1 ${pt(120)}`} stroke="var(--dial)" strokeWidth="7" strokeLinecap="round" />
        {v > 0 && <path d={`M ${pt(-120)} A 49 49 0 ${v > 75 ? 1 : 0} 1 ${pt(-120 + 2.4 * v)}`} stroke="var(--bar)" strokeWidth="7" strokeLinecap="round" />}
      </svg>
      <span className="num absolute inset-[15%] grid place-items-center rounded-full bg-linear-to-b from-(--p1) to-(--p2) leading-none shadow-(--key)" style={{ fontSize: Math.round(size * 0.3) }}>{v}</span>
    </div>
  );
}

export interface SegItem { key: string; label: string; to?: string; count?: number | undefined }
/** Sunken track, raised thumb. Used for every set of tabs and for the theme. */
export function Segmented({ items, value, onChange, label, role = "tablist" }: { items: readonly SegItem[]; value: string; onChange?: (key: string) => void; label: string; role?: "tablist" | "radiogroup" }) {
  const wide = useWide();
  return (
    <div role={role} aria-label={label} className="well no-bar flex w-full overflow-x-auto rounded-[26px] p-1 sm:w-fit sm:max-w-full">
      {items.map((t) => {
        const on = t.key === value;
        const cls = cx("flex min-h-11 flex-[1_0_auto] cursor-pointer items-center justify-center rounded-full px-3 text-[14.5px] font-semibold whitespace-nowrap no-underline sm:px-[18px] sm:text-[15px]", on ? "key" : "text-muted hover:text-ink");
        const text = wide && t.count ? `${t.label}, ${t.count}` : t.label;
        return t.to !== undefined
          ? <Link key={t.key} role="tab" aria-selected={on} to={t.to} className={cls}>{text}</Link>
          : <button key={t.key} type="button" {...(role === "tablist" ? { role: "tab", "aria-selected": on } : { role: "radio", "aria-checked": on })} onClick={() => onChange?.(t.key)} className={cls}>{text}</button>;
      })}
    </div>
  );
}

export function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} className="relative h-11 w-[60px] flex-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-55">
      <span className={cx("absolute inset-x-0 top-1.5 h-8 rounded-full shadow-(--down) transition-colors", checked ? "bg-(--toggle)" : "bg-sunken")} />
      <span className={cx("absolute top-[9px] size-[26px] rounded-full bg-linear-to-b from-white to-[#e9e0cf] shadow-[0_1px_1px_rgba(0,0,0,.3),0_3px_6px_rgba(0,0,0,.35)] transition-[left]", checked ? "left-[31px]" : "left-[3px]")} />
    </button>
  );
}

/** One line in a panel: what it is, what it means, and at most one or two things to press. */
export function Row({ title, note, action, className }: { title: ReactNode; note?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx("flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-t border-line py-3.5", className)}>
      <div className="min-w-0 flex-[1_1_180px]">
        <div className="text-[16px] font-semibold">{title}</div>
        {note && <div className="text-muted">{note}</div>}
      </div>
      {action && <div className="flex flex-none flex-wrap items-center gap-2.5">{action}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 p-6 sm:p-8">
      {icon && <span className="well grid size-12 place-items-center rounded-full text-ink-2">{icon}</span>}
      <h2 className="h-sec m-0">{title}</h2>
      {children && <div className="m-0 max-w-[56ch] text-muted">{children}</div>}
      {action}
    </div>
  );
}

export function ErrorState({ onRetry, message }: { onRetry?: () => void; message?: string }) {
  return (
    <EmptyState icon={<span className="text-red-text"><OfflineIcon size={20} /></span>} title="Couldn’t reach GRU" action={onRetry && <Button variant="primary" onClick={onRetry}>Try again</Button>}>
      {message ?? "You may be offline. Nothing you entered was lost."}
    </EmptyState>
  );
}

export function SkeletonRows({ rows = 3, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div aria-busy="true" aria-label={label} role="status" className="px-5 pb-4 sm:px-6">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex flex-col gap-2.5 border-t border-line py-4 first:border-t-0">
          <span className="h-3.5 rounded-full bg-track" style={{ width: `${60 - i * 8}%` }} />
          <span className="h-3 rounded-full bg-track opacity-70" style={{ width: `${40 + i * 6}%` }} />
        </div>
      ))}
    </div>
  );
}

export function Banner({ tone, title, children, action }: { tone: "red" | "amber" | "accent"; title: string; children?: ReactNode; action?: ReactNode }) {
  const t = { red: "bg-red-soft text-red-text", amber: "bg-amber-soft text-amber-text", accent: "bg-accent-soft text-accent-text" }[tone];
  return (
    <div role={tone === "red" ? "alert" : "status"} className={cx("flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-[14px] px-5 py-3.5 shadow-(--down)", t)}>
      <strong className="font-semibold">{title}</strong>
      {children && <span className="min-w-[200px] flex-1 text-ink-2">{children}</span>}
      {action}
    </div>
  );
}

export const fieldBase = "w-full min-w-0 rounded-[14px] border-0 well px-4 text-[15px] text-ink placeholder:text-muted";
const labelBase = "text-[15px] font-semibold text-ink";

export function Field({ label, hint, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <label htmlFor={id} className={cx("flex min-w-0 flex-col gap-1.5", labelBase)}>
      {label}
      <input id={id} className={cx(fieldBase, "h-[46px] font-normal")} {...rest} />
      {hint && <span className="font-normal text-muted">{hint}</span>}
    </label>
  );
}

export function TextArea({ label, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  const id = useId();
  return (
    <label htmlFor={id} className={cx("flex flex-col gap-1.5", labelBase)}>
      {label}
      <textarea id={id} className={cx(fieldBase, "resize-y py-3 leading-[1.5] font-normal")} {...rest} />
    </label>
  );
}

/** A native select dressed as a well (choose a value) or a key (press to change something). */
export function SelectBox({ children, raised, className, wrap, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { raised?: boolean; wrap?: string; children: ReactNode }) {
  return (
    <span className={cx("relative inline-flex min-w-0", wrap)}>
      <select className={cx("w-full min-w-0 cursor-pointer appearance-none truncate border-0 pr-10 text-[15px] text-ink", raised ? "key min-h-11 rounded-full pl-5 font-semibold" : "well h-[46px] rounded-[14px] pl-4", className)} {...rest}>{children}</select>
      <span className="pointer-events-none absolute inset-y-0 right-3.5 grid place-items-center text-ink-2"><ChevronDown size={15} /></span>
    </span>
  );
}

export function Select({ label, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; children: ReactNode }) {
  const id = useId();
  // Label is a sibling, not a wrapper: a wrapped <select> leaks its selected option into the accessible name.
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={labelBase}>{label}</label>
      <SelectBox id={id} {...rest}>{children}</SelectBox>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, back }: { title: string; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {back}
        <h1 className="h-page m-0">{title}</h1>
        {subtitle && <p className="mt-1.5 mb-0 max-w-[70ch] text-[16px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
    </header>
  );
}
