/**
 * Output formatters. JSON is the default (AI-friendly) but TSV and
 * Markdown are handy when a human is inspecting things.
 */

export function toTsv(rows) {
  if (!rows.length) return '';
  const headers = Object.keys(rows[0]);
  const escape = (v) => {
    if (v == null) return '';
    const s = Array.isArray(v) ? v.join(',') : String(v);
    // TSV: tabs and newlines must go.
    return s.replace(/\t/g, ' ').replace(/\r?\n/g, ' ');
  };
  const lines = [headers.join('\t')];
  for (const r of rows) lines.push(headers.map((h) => escape(r[h])).join('\t'));
  return lines.join('\n');
}

export function toMd(rows, { groupBy } = {}) {
  if (!rows.length) return '_(no comments)_';
  if (!groupBy) return mdTable(rows);

  const groups = new Map();
  for (const r of rows) {
    const key = r[groupBy] ?? '(none)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const out = [];
  for (const [key, list] of groups) {
    out.push(`## ${key} (${list.length})\n`);
    out.push(mdTable(list));
    out.push('');
  }
  return out.join('\n');
}

function mdTable(rows) {
  const cols = ['number', 'id', 'page', 'user', 'comment', 'status'];
  const visible = cols.filter((c) => c in rows[0]);
  const head = `| ${visible.join(' | ')} |`;
  const sep = `|${visible.map(() => '---').join('|')}|`;
  const body = rows
    .map(
      (r) =>
        `| ${visible
          .map((c) => {
            const v = r[c];
            const s = v == null ? '' : Array.isArray(v) ? v.join(',') : String(v);
            return s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
          })
          .join(' | ')} |`,
    )
    .join('\n');
  return `${head}\n${sep}\n${body}`;
}
