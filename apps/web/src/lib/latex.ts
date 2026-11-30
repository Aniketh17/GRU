// Tailored LaTeX resume (R7c). Applies approved bullet rewrites to Ani's own .tex as exact replacements, on this device.
// Only the text inside a matched \item / \resumeItem{...} changes; layout, fonts and every other line stay as they are.

/** LaTeX to readable text, good enough to recognise which bullet is which. */
export function latexToPlain(s: string): string {
  return s
    .replace(/(?<!\\)%.*$/gm, "")
    .replace(/\\href\{[^}]*\}\{([^}]*)\}/g, "$1")
    .replace(/\\(?:textbf|textit|emph|underline|texttt|textsc|small|footnotesize|large|Large|mbox|text)\{([^}]*)\}/g, "$1")
    .replace(/\\\\/g, " ")
    .replace(/\\([%&$#_{}])/g, "$1")
    .replace(/\\textasciitilde\{\}|\\~\{\}/g, "~")
    .replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, " ")
    .replace(/[{}]/g, "")
    .replace(/--/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export function escapeLatex(s: string): string {
  return s
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

export interface TexItem { start: number; end: number; plain: string }

/** Every bullet in the source: the span of its text (after `\item ` or inside `\resumeItem{...}`). */
export function findItems(tex: string): TexItem[] {
  const out: TexItem[] = [];
  const re = /\\(item|resumeItem|cvitem)\b\s*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tex))) {
    let start = m.index + m[0].length;
    let end: number;
    if (m[1] !== "item") {
      if (tex[start] !== "{") continue;
      let depth = 0;
      let i = start;
      for (; i < tex.length; i++) {
        if (tex[i] === "\\") { i++; continue; }
        if (tex[i] === "{") depth++;
        else if (tex[i] === "}" && --depth === 0) break;
      }
      start += 1;
      end = i;
    } else {
      if (tex[start] === "[") { const close = tex.indexOf("]", start); if (close > 0) start = close + 1; }
      const rest = tex.slice(start);
      const stop = rest.search(/\\item\b|\\end\{|\\resumeItem|\\resume\w+ListEnd|\n\s*\n/);
      end = start + (stop < 0 ? rest.length : stop);
      while (end > start && /\s/.test(tex[end - 1] as string)) end--;
    }
    out.push({ start, end, plain: latexToPlain(tex.slice(start, end)) });
  }
  return out;
}

const tokens = (s: string): Set<string> => new Set(s.toLowerCase().match(/[a-z0-9+#]+/g) ?? []);
function similarity(a: string, b: string): number {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const t of A) if (B.has(t)) n++;
  return n / (A.size + B.size - n);
}

export interface Edit { original: string; text: string }
export interface Applied { tex: string; applied: Edit[]; notFound: Edit[] }

/** Replaces each original bullet's text with its rewrite. A bullet is matched only when it is clearly the same one. */
export function applyEdits(tex: string, edits: Edit[]): Applied {
  const items = findItems(tex);
  const used = new Set<number>();
  const plan: { item: TexItem; edit: Edit }[] = [];
  const notFound: Edit[] = [];
  for (const e of edits) {
    let best = -1, score = 0;
    items.forEach((it, i) => { if (used.has(i)) return; const s = similarity(it.plain, e.original); if (s > score) { score = s; best = i; } });
    if (best >= 0 && score >= 0.6) { used.add(best); plan.push({ item: items[best] as TexItem, edit: e }); } else notFound.push(e);
  }
  let out = tex;
  for (const p of [...plan].sort((a, b) => b.item.start - a.item.start)) out = out.slice(0, p.item.start) + escapeLatex(p.edit.text) + out.slice(p.item.end);
  return { tex: out, applied: plan.map((p) => p.edit), notFound };
}

/** A rough page estimate from the source (bullets, headings and entries); Overleaf shows the real count. */
export function estimatePages(tex: string): number {
  const body = tex.slice(Math.max(0, tex.indexOf("\\begin{document}")));
  const bullets = findItems(body).reduce((n, it) => n + Math.max(1, Math.ceil(it.plain.length / 105)), 0);
  const heads = (body.match(/\\(?:section|subsection|resumeSubheading|resumeProjectHeading|cventry)\b/g) ?? []).length;
  return Math.max(1, Math.round(((bullets + heads * 2.2 + 8) / 52) * 10) / 10);
}

export const isTechnicalRole = (title: string): boolean => /\b(engineer|developer|software|data|analyst|scientist|machine learning|ml|ai|devops|cloud|platform|security|it)\b/i.test(title);
