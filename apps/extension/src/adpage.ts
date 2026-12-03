// "Add this job to GRU" from an application form: the form is not the job ad, so fetch the ad behind it and read that instead.
// Pure string work (the background worker has no DOM): unit-tested.

/** The job-ad address behind an application form, or null when the page is already the ad. */
export function adUrlFor(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const seek = /^\/job\/(\d{5,})(?:\/|$)/.exec(u.pathname);
  if (/(^|\.)seek\.(?:co\.nz|com)$/i.test(u.hostname) && seek) return u.pathname === `/job/${seek[1]}` ? null : `https://${u.hostname}/job/${seek[1]}`;
  const stripped = u.pathname.replace(/\/(apply|application|applyManually|autofillWithResume)(?:\/.*)?$/i, "");
  return stripped !== u.pathname ? `${u.origin}${stripped}` : null;
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", middot: "·", rsquo: "'", lsquo: "'", ndash: "-", mdash: "-", hellip: "..." };
export function htmlText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6]|li)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENT[n.toLowerCase()] ?? m)
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\n\s*/g, "\n")
    .trim();
}

const attrBlock = (html: string, attr: string): string | null => {
  const i = html.search(new RegExp(`data-automation=["']${attr}["']`, "i"));
  return i < 0 ? null : html.slice(i, i + 60_000);
};

/** Title, company and posting text from a job-ad page (Seek's markers first, then general ones). */
export function readAd(html: string): { title: string | null; company: string | null; text: string } {
  // The text of the first element carrying the marker (up to its first closing tag).
  const one = (attr: string) => {
    const b = attrBlock(html, attr);
    if (!b) return null;
    const start = b.indexOf(">") + 1;
    const end = b.indexOf("</", start);
    return htmlText(b.slice(start, end < 0 ? start + 300 : end)).trim() || null;
  };
  const og = (p: string) => new RegExp(`<meta[^>]+property=["']og:${p}["'][^>]+content=["']([^"']+)["']`, "i").exec(html)?.[1] ?? null;
  const title = one("job-detail-title") ?? og("title")?.replace(/\s+Job in .*$/i, "") ?? /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1]?.replace(/<[^>]+>/g, "").trim() ?? null;
  const company = one("advertiser-name") ?? og("site_name");
  const details = attrBlock(html, "jobAdDetails");
  const text = htmlText(details ? `<x ${details}` : (/<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html)).slice(0, 30_000);
  return { title, company, text };
}
