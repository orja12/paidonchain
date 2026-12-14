// Tiny, dependency-free Markdown subset renderer for the docs site.
// Supports: #/##/### headings (with anchors), paragraphs, bold, inline code, links,
// - and 1. lists, ``` fenced code (with copy button), > blockquotes and > [!NOTE]/[!WARNING] callouts,
// | tables |, and --- rules. All text is HTML-escaped; only the constructs above produce tags.

export const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const slugify = t => t.toLowerCase().replace(/<[^>]+>/g, "").replace(/[`*]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Minimal syntax highlighter (server-side, no dependencies). Text is escaped first; only token spans are added.
const KW = {
  js: "async await break case catch class const continue default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while yield null true false undefined type interface",
  python: "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield",
  bash: "if then else fi for do done in case esac export echo cd rm npm npx node git curl wrangler",
  sql: "SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE PRIMARY KEY UNIQUE NOT NULL DEFAULT TEXT INTEGER BEGIN COMMIT ROLLBACK FOR ON AND OR",
};
KW.ts = KW.js;
const RULES = {
  js: [["c", /\/\/[^\n]*|\/\*[\s\S]*?\*\//y], ["s", /`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y], ["n", /\b(?:0x[0-9a-fA-F]+n?|\d[\d_]*(?:\.\d+)?n?)\b/y], ["w", /[A-Za-z_$][\w$]*/y]],
  python: [["c", /#[^\n]*/y], ["s", /"""[\s\S]*?"""|'''[\s\S]*?'''|[rbf]?"(?:\\.|[^"\\\n])*"|[rbf]?'(?:\\.|[^'\\\n])*'/y], ["n", /\b(?:0x[0-9a-fA-F]+|\d[\d_]*(?:\.\d+)?)\b/y], ["w", /[A-Za-z_]\w*/y]],
  bash: [["c", /(?<![^\s])#[^\n]*/y], ["s", /"(?:\\.|[^"\\])*"|'[^']*'/y], ["p", /(?<=\s)--?[A-Za-z][\w-]*/y], ["w", /[A-Za-z_][\w-]*/y]],
  json: [["c", /\/\/[^\n]*/y], ["p", /"(?:\\.|[^"\\\n])*"(?=\s*:)/y], ["s", /"(?:\\.|[^"\\\n])*"/y], ["n", /-?\b\d+(?:\.\d+)?\b/y], ["k", /\b(?:true|false|null)\b/y]],
  sql: [["c", /--[^\n]*/y], ["s", /'(?:''|[^'])*'/y], ["n", /\b\d+\b/y], ["w", /[A-Za-z_]\w*/y]],
};
RULES.ts = RULES.js;
export function highlight(src, lang) {
  const rules = RULES[lang];
  if (!rules) return esc(src);
  const kw = new Set((KW[lang] || "").split(" ")), ci = lang === "sql";
  let out = "", i = 0, plain = "";
  const flush = () => { if (plain) { out += esc(plain); plain = ""; } };
  outer: while (i < src.length) {
    for (const [t, re] of rules) {
      re.lastIndex = i;
      const m = re.exec(src);
      if (!m || !m[0]) continue;
      const v = m[0];
      if (t === "w") {
        const isKw = kw.has(ci ? v.toUpperCase() : v);
        const isFn = !isKw && /^\s*\(/.test(src.slice(i + v.length, i + v.length + 3));
        if (isKw || isFn) { flush(); out += `<span class="tk-${isKw ? "k" : "f"}">${esc(v)}</span>`; } else plain += v;
      } else { flush(); out += `<span class="tk-${t}">${esc(v)}</span>`; }
      i += v.length; continue outer;
    }
    plain += src[i++];
  }
  flush();
  return out;
}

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
      out.push(`<div class="code"><div class="code-bar"><span>${esc(lang || "text")}</span><button class="cp" type="button" aria-label="Copy code">Copy</button></div><pre><code>${highlight(buf.join("\n"), lang)}</code></pre></div>`);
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
