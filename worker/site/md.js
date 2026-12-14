// Tiny, dependency-free Markdown subset renderer for the docs site.
// Supports: #/##/### headings (with anchors), paragraphs, bold, inline code, links,
// - and 1. lists, ``` fenced code (with copy button), > blockquotes and > [!NOTE]/[!WARNING] callouts,
// | tables |, and --- rules. All text is HTML-escaped; only the constructs above produce tags.

export const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const slugify = t => t.toLowerCase().replace(/<[^>]+>/g, "").replace(/[`*]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function inline(s) {
  const codes = [];
  let out = esc(s).replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  out = out
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, h) => {
      const ext = /^https?:\/\//.test(h);
      return `<a href="${h}"${ext ? ' rel="noopener"' : ""}>${t}</a>`;
    });
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
}

export function md(src, { toc } = {}) {
  const out = [], lines = String(src).replace(/\r/g, "").trim().split("\n");
  let i = 0;
  const isBlockStart = l => /^(#{1,3} |- |\d+\. |```|> |\||---\s*$)/.test(l);
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith("```")) {
      const lang = l.slice(3).trim();
      const buf = []; i++;
      while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
      i++;
      out.push(`<div class="code"><div class="code-bar"><span>${esc(lang || "text")}</span><button class="cp" type="button" aria-label="Copy code">Copy</button></div><pre><code>${esc(buf.join("\n"))}</code></pre></div>`);
      continue;
    }
    if (/^#{1,3} /.test(l)) {
      const n = l.match(/^#+/)[0].length, t = l.slice(n + 1), id = slugify(t);
      if (toc && n === 2) toc.push({ id, title: t.replace(/`/g, "") });
      out.push(`<h${n} id="${id}">${inline(t)}${n > 1 ? ` <a class="anchor" href="#${id}" aria-label="Link to this section">#</a>` : ""}</h${n}>`);
      i++; continue;
    }
    if (/^---\s*$/.test(l)) { out.push("<hr>"); i++; continue; }
    if (l.startsWith("> ")) {
      const buf = [];
      while (i < lines.length && lines[i].startsWith(">")) buf.push(lines[i++].replace(/^>\s?/, ""));
      const m = buf[0].match(/^\[!(NOTE|WARNING|TIP)\]\s*$/);
      if (m) out.push(`<div class="callout ${m[1].toLowerCase()}" role="note"><strong>${m[1] === "WARNING" ? "Warning" : m[1] === "TIP" ? "Tip" : "Note"}</strong>${md(buf.slice(1).join("\n"))}</div>`);
      else out.push(`<blockquote>${md(buf.join("\n"))}</blockquote>`);
      continue;
    }
    if (l.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      const cells = r => r.replace(/^\||\|$/g, "").split("|").map(c => c.trim());
      const head = cells(rows[0]), body = rows.slice(2).map(cells);
      out.push(`<div class="table"><table><thead><tr>${head.map(h => `<th>${inline(h)}</th>`).join("")}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^(- |\d+\. )/.test(l)) {
      const ord = /^\d+\. /.test(l), items = [];
      while (i < lines.length && /^(- |\d+\. )/.test(lines[i])) {
        let item = lines[i++].replace(/^(- |\d+\. )/, "");
        while (i < lines.length && /^ {2,}\S/.test(lines[i])) item += " " + lines[i++].trim();
        items.push(item);
      }
      out.push(`<${ord ? "ol" : "ul"}>${items.map(x => `<li>${inline(x)}</li>`).join("")}</${ord ? "ol" : "ul"}>`);
      continue;
    }
    if (!l.trim()) { i++; continue; }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++]);
    out.push(`<p>${inline(buf.join(" "))}</p>`);
  }
  return out.join("\n");
}
