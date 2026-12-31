// Opens a job email inside GRU (instead of bouncing to the Gmail app, which can't open a specific message on iPhone).
// The text is fetched live, shown and never stored. Only emails GRU already filed as job mail can be opened.
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api.ts";
import { formatDateTime } from "../lib/format.ts";
import { Modal } from "./Dialog.tsx";
import { btnClass, ErrorState, SkeletonRows } from "./ui.tsx";

const CLASS_LABEL: Record<string, string> = {
  application_received: "Application received", application_update: "Application update", assessment: "Assessment",
  interview_invite: "Interview invite", interview_update: "Interview update", rejection: "Rejection", offer: "Offer",
  recruiter_outreach: "Recruiter", info_request: "Info request", alert: "Job alert",
};

function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https:\/\/[^\s<>"')\]]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^https:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="break-all lnk">{p.length > 70 ? `${p.slice(0, 67)}…` : p}</a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

export function MailViewer({ accountId, gmailId, onClose }: { accountId: number; gmailId: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ["mail-view", accountId, gmailId], queryFn: () => api.mailView(accountId, gmailId), retry: false, staleTime: 5 * 60_000 });
  const m = q.data;
  return (
    <Modal open onClose={onClose} title="Email" wide>
      {q.isPending ? <SkeletonRows rows={4} label="Opening email" /> : q.isError || !m ? <ErrorState onRetry={() => q.refetch()} message="Couldn’t open that email. Gmail may be unreachable, or it was deleted." /> : (
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h3 className="h-sec m-0">{m.subject || "No subject"}</h3>
            <p className="m-0 text-muted">From {m.from}{m.date ? `, ${formatDateTime(m.date)}` : ""}{m.class ? `. Filed as ${(CLASS_LABEL[m.class] ?? m.class).toLowerCase()}` : ""}</p>
          </div>
          {m.meeting_link && (
            <a href={m.meeting_link.url} target="_blank" rel="noopener noreferrer" className={btnClass("primary","md")}>Join {m.meeting_link.kind}</a>
          )}
          {m.text !== null ? (
            <div tabIndex={0} role="region" aria-label="Email text" className="paper max-h-[46dvh] overflow-y-auto rounded-[4px] px-5 py-5 font-serif text-[17px] leading-[1.55] break-words whitespace-pre-wrap sm:px-7"><Linkified text={m.text} /></div>
          ) : (
            <p className="well m-0 rounded-[14px] px-5 py-3.5 text-amber-text">GRU can’t show the text of this one. Reconnect Gmail in Settings, or open it in Gmail.</p>
          )}
          <div><a href={m.gmail_url} target="_blank" rel="noopener noreferrer" className={btnClass()}>Open in Gmail</a></div>
        </div>
      )}
    </Modal>
  );
}
