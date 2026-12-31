// Notes: a list beside a sheet of paper. Encrypted at rest; search runs on blind-index tokens, so it matches whole words.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmDialog } from "../components/Dialog.tsx";
import { ChevronLeft, PlusIcon, SearchIcon } from "../components/Icons.tsx";
import { useToast } from "../components/Toast.tsx";
import { Button, Card, EmptyState, ErrorState, PageHeader, SkeletonRows, cx, useWide } from "../components/ui.tsx";
import { api, type Note } from "../lib/api.ts";
import { formatRelative } from "../lib/format.ts";

const parseTags = (s: string) => [...new Set(s.toLowerCase().split(/[\s,]+/).map((t) => t.replace(/^#/, "").replace(/[^a-z0-9-]/g, "").slice(0, 24)).filter(Boolean))].slice(0, 8);
const firstLine = (n: Note) => (n.body ?? "").split("\n").find((l) => l.trim())?.trim() ?? "Empty note";
const rest = (n: Note) => (n.body ?? "").split("\n").filter((l) => l.trim()).slice(1).join(" ");

export function NotesPage() {
  const wide = useWide();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<number | "new" | null>(null);
  const term = search.trim();
  const q = useQuery({ queryKey: ["notes", term], queryFn: () => (term.length >= 3 ? api.searchNotes(term) : api.notes()) });
  const items = q.data?.items ?? [];
  const shown = open ?? (wide ? (items[0]?.id ?? "new") : null);
  const note = typeof shown === "number" ? items.find((n) => n.id === shown) : undefined;
  const page = shown !== null && (shown === "new" || note) ? <Page key={shown} note={note} onSaved={setOpen} onClose={() => setOpen(null)} /> : null;

  if (!wide && page) return <><button type="button" onClick={() => setOpen(null)} className="lnk -mb-3 inline-flex min-h-11 cursor-pointer items-center gap-1.5 self-start"><ChevronLeft size={16} />All notes</button>{page}</>;
  return (
    <>
      <PageHeader title="Notes" subtitle="Private and encrypted. Muse can’t see them." actions={<Button variant="primary" onClick={() => setOpen("new")}><PlusIcon size={16} />New note</Button>} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <label className="relative">
            <span className="sr-only">Search notes</span>
            <input type="search" placeholder="Search for a word" value={search} onChange={(e) => { setSearch(e.target.value); setOpen(null); }} className="well h-[46px] w-full rounded-full border-0 pr-4 pl-11 text-[15px] text-ink placeholder:text-muted" />
            <span className="pointer-events-none absolute top-[15px] left-4 text-muted"><SearchIcon size={16} /></span>
          </label>
          <Card className="p-3">
            {q.isPending ? <SkeletonRows rows={3} label="Loading notes" /> : q.isError ? <ErrorState onRetry={() => q.refetch()} /> : items.length === 0 ? (
              <EmptyState title={term ? "No notes match" : "No notes yet"}>{term ? "Search finds whole words only." : "Write down anything you want to remember."}</EmptyState>
            ) : (
              <ul className="m-0 list-none p-0">
                {items.map((n) => (
                  <li key={n.id}>
                    <button type="button" aria-current={shown === n.id && wide ? "true" : undefined} onClick={() => setOpen(n.id)} className={cx("w-full cursor-pointer rounded-[14px] px-4 py-3.5 text-left", wide && shown === n.id ? "well" : "hover:bg-line")}>
                      <span className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate text-[16px] font-semibold">{firstLine(n)}</span><span className="flex-none text-muted">{formatRelative(n.updated_at)}</span></span>
                      <span className="block truncate text-muted">{rest(n) || n.tags.join(", ") || "No more text"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        {wide && page}
      </div>
    </>
  );
}

function Page({ note, onSaved, onClose }: { note: Note | undefined; onSaved: (id: number | null) => void; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState(note?.body ?? "");
  const [tags, setTags] = useState(note?.tags.join(" ") ?? "");
  const [asking, setAsking] = useState(false);
  const dirty = body !== (note?.body ?? "") || tags !== (note?.tags.join(" ") ?? "");
  const save = useMutation({
    mutationFn: () => api.saveNote({ body: body.trim(), tags: parseTags(tags) }, note?.id),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["notes"] }); toast({ text: "Note saved" }); if (!note) onSaved(null); },
    onError: () => toast({ text: "Couldn’t save the note. Try again." }),
  });
  const remove = useMutation({ mutationFn: () => api.deleteNote(note?.id ?? 0), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["notes"] }); toast({ text: "Note deleted" }); onClose(); } });
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="paper flex flex-col rounded-[4px] px-5 py-6 sm:px-10 sm:py-9">
        <textarea aria-label={note ? "Note" : "New note"} placeholder="Start writing" maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} className="min-h-[340px] w-full resize-y rounded-[4px] border-0 bg-transparent font-serif text-[19px] leading-[1.6] text-ink placeholder:text-muted" />
        <label className="mt-4 flex items-center gap-3 border-t border-line pt-4"><span className="text-muted">Tags</span><input value={tags} placeholder="interview, salary" onChange={(e) => setTags(e.target.value)} className="min-h-11 min-w-0 flex-1 rounded-[4px] border-0 bg-transparent text-ink placeholder:text-muted" /></label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={!dirty || !body.trim() || save.isPending} onClick={() => save.mutate()}>Save note</Button>
        {note && <Button variant="danger" onClick={() => setAsking(true)}>Delete</Button>}
        {note && !dirty && <span className="text-muted">Saved {formatRelative(note.updated_at).toLowerCase()}</span>}
      </div>
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} title="Delete this note?" body="It can’t be undone." confirmLabel="Delete note" danger onConfirm={() => remove.mutate()} />
    </div>
  );
}
