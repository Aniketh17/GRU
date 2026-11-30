import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyEdits, escapeLatex, estimatePages, findItems, isTechnicalRole, latexToPlain } from "../../apps/web/src/lib/latex.ts";

const TEX = String.raw`\documentclass{article}
\begin{document}
\section{Projects}
\resumeSubheading{GRU}{2026}{Personal}{Auckland}
\resumeItemListStart
  \resumeItem{Built \textbf{GRU}, a job-search assistant on Cloudflare Workers handling 5,000 emails a day}
  \resumeItem{Cut sync time by 40\% using batched D1 writes}
\resumeItemListEnd
\begin{itemize}
  \item Trained a PyTorch classifier reaching 92\% accuracy
  \item Organised weekly robotics club meetings for 40 members
\end{itemize}
\end{document}`;

describe("tailored LaTeX", () => {
  it("finds every bullet and reads it as plain text", () => {
    const items = findItems(TEX).map((i) => i.plain);
    assert.deepEqual(items, [
      "Built GRU, a job-search assistant on Cloudflare Workers handling 5,000 emails a day",
      "Cut sync time by 40% using batched D1 writes",
      "Trained a PyTorch classifier reaching 92% accuracy",
      "Organised weekly robotics club meetings for 40 members",
    ]);
    assert.equal(latexToPlain(String.raw`\href{https://x.y}{Portfolio} \& more`), "Portfolio & more");
  });
  it("replaces only the matched bullets, escaping LaTeX, and leaves everything else byte for byte", () => {
    const r = applyEdits(TEX, [
      { original: "Cut sync time by 40% using batched D1 writes", text: "Reduced sync time 40% with batched D1 writes & retries" },
      { original: "Trained a PyTorch classifier reaching 92% accuracy", text: "Trained a PyTorch image classifier (92% accuracy)" },
      { original: "Led a team at Google", text: "x" },
    ]);
    assert.equal(r.applied.length, 2);
    assert.equal(r.notFound.length, 1);
    assert.ok(r.tex.includes(String.raw`\resumeItem{Reduced sync time 40\% with batched D1 writes \& retries}`));
    assert.ok(r.tex.includes(String.raw`\item Trained a PyTorch image classifier (92\% accuracy)` + "\n"));
    assert.ok(r.tex.includes(String.raw`\resumeItem{Built \textbf{GRU}, a job-search`)); // untouched
    assert.ok(r.tex.includes(String.raw`\item Organised weekly robotics club`));
  });
  it("escapes special characters and classifies technical roles", () => {
    assert.equal(escapeLatex("50% of C# & R_D {x}"), String.raw`50\% of C\# \& R\_D \{x\}`);
    assert.equal(isTechnicalRole("Graduate Data Analyst"), true);
    assert.equal(isTechnicalRole("Marketing Coordinator"), false);
    assert.ok(estimatePages(TEX) >= 1 && estimatePages(TEX) < 2);
  });
});
