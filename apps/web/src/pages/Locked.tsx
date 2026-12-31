import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { LockIcon, WarningIcon } from "../components/Icons.tsx";
import { Card, EmptyState, btnClass } from "../components/ui.tsx";
import { ApiError, api } from "../lib/api.ts";

/** Locked (keys absent), wiping, or wiped. Each state says plainly what happened and what to do. */
export function LockedPage() {
  const health = useQuery({ queryKey: ["health", "locked-page"], queryFn: api.health, retry: false });
  const state = health.error instanceof ApiError ? health.error.code : health.data?.locked ? "locked" : health.data ? "ok" : "loading";
  const copy =
    state === "wiped"
      ? { title: "GRU has been wiped", body: "All records were deleted and Gmail access was revoked. Nothing is readable through GRU any more. To start again, follow the setup guide." }
      : state === "wiping"
        ? { title: "Wipe in progress", body: "GRU is deleting your data. Check back in a minute." }
        : state === "ok"
          ? { title: "GRU is unlocked", body: "Everything is available again." }
          : { title: "GRU is locked", body: "Your data is encrypted and the keys aren’t loaded. Run scripts/unlock with the keys from your password manager." };
  return (
    <div className="harbour grid min-h-dvh place-items-center px-4 text-ink">
      <main className="panel flex w-full max-w-[420px] flex-col items-start gap-4 rounded-[24px] p-7 sm:p-9">
        <span className="well grid size-12 place-items-center rounded-full text-ink-2">{state === "wiped" ? <WarningIcon size={20} /> : <LockIcon size={20} />}</span>
        <h1 className="h-item m-0">{state === "loading" ? "Checking…" : copy.title}</h1>
        {state !== "loading" && <p className="m-0 text-[16px]">{copy.body}</p>}
        {state === "ok" && <Link to="/" className={btnClass("primary")}>Go to Today</Link>}
      </main>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <Card><EmptyState title="That page doesn’t exist" action={<Link to="/" className={btnClass("primary")}>Back to Today</Link>}>The link may be old, or it was typed wrong.</EmptyState></Card>
  );
}
