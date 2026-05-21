#!/usr/bin/env node
/**
 * pastel — tiny CLI for listing, inspecting, and resolving
 * Pastel design-review comments. Designed to be driven by AI agents:
 *   - JSON output on stdout by default
 *   - Human logs on stderr
 *   - Deterministic, stable response shape
 *   - Predictable exit codes (0 ok, 1 error)
 *
 * Subcommands:
 *   pastel list <share> [--path=<x>] [--status=active|resolved|all] [--format=json|tsv|md] [--group-by=page]
 *   pastel show <share> <comment-number-or-id>
 *   pastel resolve <id...> [--auth=browser|cookie] [--cookie=<v>] [--share=<url>]
 *   pastel resolve-from-commits [--range=HEAD~1..HEAD] [--auth=browser|cookie] [--cookie=<v>] [--dry-run]
 *   pastel canvas <share>          # summary stats for a share link
 *   pastel help [subcommand]
 *
 * `<share>` accepts either a full URL or a bare short code (e.g. abc12345).
 */
import { fetchCanvas, normalizeAnnotation, normalizeShareUrl } from '../src/canvas.mjs';
import { resolveBatchCookie } from '../src/resolve.mjs';
import { resolveBatchBrowser } from '../src/browser.mjs';
import { idsFromCommits } from '../src/git.mjs';
import { toTsv, toMd } from '../src/output.mjs';
import { log, emit, fail } from '../src/log.mjs';

const argv = process.argv.slice(2);
const subcommand = argv.shift() || 'help';

// Split flags from positional args. Flags look like --foo=bar or --foo bar.
const { flags, positional } = parseArgs(argv);

try {
  switch (subcommand) {
    case 'list':
      await cmdList(positional, flags);
      break;
    case 'show':
      await cmdShow(positional, flags);
      break;
    case 'resolve':
      await cmdResolve(positional, flags);
      break;
    case 'resolve-from-commits':
      await cmdResolveFromCommits(flags);
      break;
    case 'canvas':
      await cmdCanvas(positional, flags);
      break;
    case 'help':
    case '--help':
    case '-h':
      printHelp(positional[0]);
      break;
    case '--version':
    case '-v':
      emit({ ok: true, version: await readVersion() });
      break;
    default:
      fail(`Unknown subcommand: ${subcommand}. Run \`pastel help\`.`);
  }
} catch (err) {
  fail(err?.message || String(err), { stack: err?.stack });
}

// ─── Subcommand handlers ─────────────────────────────────────────

async function cmdList(positional, flags) {
  const share = positional[0] || flags.share || envShare();
  if (!share) fail('Missing share URL. Pass it as the first argument or via --share / PASTEL_SHARE env.');

  const wantStatus = flags.status || 'active';
  const pathFilter = flags.path || null;
  const format = flags.format || 'json';

  log.info(`Fetching ${normalizeShareUrl(share)} …`);
  const { canvas, annotations, replies } = await fetchCanvas(share);
  const linkSlug = canvas?.linkSlug || canvas?.slug || null;

  const rows = annotations
    .map((a) => normalizeAnnotation(a, { replies, linkSlug }))
    .filter((a) => (wantStatus === 'all' ? true : a.status === wantStatus))
    .filter((a) => (pathFilter ? a.page === pathFilter : true))
    .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));

  if (format === 'tsv') {
    process.stdout.write(toTsv(rows) + '\n');
    return;
  }
  if (format === 'md') {
    process.stdout.write(toMd(rows, { groupBy: flags['group-by'] }) + '\n');
    return;
  }
  emit({
    ok: true,
    canvas: canvas ? { name: canvas.name, slug: canvas.linkSlug || canvas.slug } : null,
    filter: { status: wantStatus, path: pathFilter },
    count: rows.length,
    results: rows,
  });
}

async function cmdShow(positional, flags) {
  const share = positional[0] || flags.share || envShare();
  const ref = positional[1] || flags.ref;
  if (!share) fail('Missing share URL.');
  if (!ref) fail('Missing comment reference (number or id).');

  const { annotations, replies, canvas } = await fetchCanvas(share);
  const linkSlug = canvas?.linkSlug || canvas?.slug || null;
  const all = annotations.map((a) => normalizeAnnotation(a, { replies, linkSlug }));

  // Try by number first, then by id. The number is the human-visible
  // counter in the Pastel UI (e.g. "#48"); the id is the long DB id.
  const refNum = Number(ref);
  const match =
    all.find((a) => a.number === refNum) ||
    all.find((a) => a.id === refNum) ||
    all.find((a) => String(a.id) === String(ref));

  if (!match) fail(`No comment matches "${ref}".`, { searched: all.length });
  emit({ ok: true, result: match });
}

async function cmdResolve(positional, flags) {
  const ids = positional.map(Number).filter(Number.isFinite);
  if (!ids.length) {
    fail(
      'No IDs supplied. Pass one or more Pastel ids (the long numeric id, not the short "#" number).',
    );
  }
  const auth = flags.auth || (flags.cookie || process.env.PASTEL_COOKIE ? 'cookie' : 'browser');
  log.info(`Resolving ${ids.length} id(s) via ${auth} …`);

  let results;
  if (auth === 'cookie') {
    const cookie = flags.cookie || process.env.PASTEL_COOKIE;
    if (!cookie) fail('--auth=cookie requires --cookie=<value> or PASTEL_COOKIE env.');
    results = await resolveBatchCookie(ids, cookie);
  } else if (auth === 'browser') {
    results = await resolveBatchBrowser(ids, {
      browser: flags.browser,
      log: (s) => log.info(`  · ${s}`),
    });
  } else {
    fail(`Unknown --auth value: ${auth}. Use 'browser' or 'cookie'.`);
  }

  const failed = results.filter((r) => !r.ok);
  emit({
    ok: failed.length === 0,
    auth,
    requested: ids.length,
    resolved: results.filter((r) => r.ok).length,
    failed: failed.length,
    results,
  });
  if (failed.length) process.exit(1);
}

async function cmdResolveFromCommits(flags) {
  const range = flags.range || 'HEAD~1..HEAD';
  const ids = idsFromCommits(range, flags.cwd || process.cwd());

  if (!ids.length) {
    emit({ ok: true, range, found: 0, results: [] });
    return;
  }
  log.info(`Found ${ids.length} Pastel id(s) in ${range}: ${ids.join(', ')}`);

  if (flags['dry-run']) {
    emit({ ok: true, range, found: ids.length, dryRun: true, ids });
    return;
  }

  await cmdResolve(ids.map(String), flags);
}

async function cmdCanvas(positional, flags) {
  const share = positional[0] || flags.share || envShare();
  if (!share) fail('Missing share URL.');

  const { canvas, annotations, replies } = await fetchCanvas(share);
  const linkSlug = canvas?.linkSlug || canvas?.slug || null;
  const rows = annotations.map((a) => normalizeAnnotation(a, { replies, linkSlug }));
  const byStatus = bucket(rows, 'status');
  const byPage = bucket(rows, 'page');
  const byUser = bucket(rows, 'user');

  emit({
    ok: true,
    canvas: canvas
      ? {
          name: canvas.name,
          slug: canvas.linkSlug || canvas.slug,
          createdAt: canvas.createdAt,
        }
      : null,
    counts: {
      total: rows.length,
      byStatus,
      byPage,
      byUser,
    },
  });
}

// ─── helpers ─────────────────────────────────────────────────────

function parseArgs(rest) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const tok = rest[i];
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=');
      if (eq >= 0) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else {
        const next = rest[i + 1];
        if (next && !next.startsWith('--')) {
          flags[tok.slice(2)] = next;
          i++;
        } else {
          flags[tok.slice(2)] = true;
        }
      }
    } else {
      positional.push(tok);
    }
  }
  return { flags, positional };
}

function envShare() {
  return process.env.PASTEL_SHARE || null;
}

function bucket(rows, key) {
  const out = {};
  for (const r of rows) {
    const k = r[key] ?? '(none)';
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

async function readVersion() {
  // Lazy-import so `pastel help` etc. don't hit fs for no reason.
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const here = dirname(fileURLToPath(import.meta.url));
  const pkg = JSON.parse(await readFile(join(here, '..', 'package.json'), 'utf8'));
  return pkg.version;
}

function printHelp(topic) {
  const sections = {
    _default: `pastel — Pastel design-review CLI

Subcommands:
  list <share> [opts]               List comments on a canvas (default: active only)
  show <share> <#|id>               Fetch one comment by Pastel "#" number or db id
  resolve <id...> [opts]            Mark one or more comments resolved
  resolve-from-commits [opts]       Parse \`Pastel #<id>\` refs from recent git log and resolve
  canvas <share>                    Quick stats: total comments by status, page, user
  help [subcommand]                 Detailed help

Global flags:
  --share=<url>                     Default share link (or set PASTEL_SHARE)
  --format=json|tsv|md              Output format for list (default: json)
  --cookie=<value>                  Pastel session cookie (or set PASTEL_COOKIE)
  --auth=browser|cookie             Force auth method for resolves
                                    (default: cookie if PASTEL_COOKIE set, else browser)
  --browser="Arc"|"Google Chrome"   Force browser when auth=browser

Examples:
  pastel canvas abc12345
  pastel list abc12345 --path=/our-team --format=md --group-by=user
  pastel show abc12345 48
  pastel resolve 11485626 11485628
  PASTEL_COOKIE='...' pastel resolve 11485626 --auth=cookie
  pastel resolve-from-commits --range=origin/main..HEAD --dry-run`,
    list: `pastel list <share> [opts]

Pulls all annotations from a Pastel share link and emits them.

Positional:
  <share>                 Share link URL or short code (abc12345)

Flags:
  --path=<path>           Filter to one page (e.g. --path=/our-team)
  --status=active|resolved|all   Default: active
  --format=json|tsv|md    Default: json
  --group-by=<field>      With --format=md, group sections by field (e.g. page)

Output (json):
  {
    "ok": true,
    "canvas": { "name": "...", "slug": "abc12345" },
    "filter": { "status": "active", "path": "/our-team" },
    "count": 12,
    "results": [ { "number": 77, "id": 11501755, "page": "/our-team", ... } ]
  }`,
    resolve: `pastel resolve <id...> [opts]

Marks each id resolved on Pastel via PUT /v1/annotations/<id>.

Auth options:
  - browser (default): drives an open Arc/Chrome tab on macOS using
    AppleScript. No cookie needed; requires the Pastel tab signed in
    and "Allow JavaScript from Apple Events" enabled in the browser.
  - cookie: uses --cookie=<value> or PASTEL_COOKIE env. Works
    anywhere (CI, Linux). To grab the cookie: open the Pastel UI,
    DevTools → Network → any api.usepastel.com request → copy the
    Cookie header.

Output (json):
  {
    "ok": true,
    "auth": "browser",
    "requested": 2,
    "resolved": 2,
    "failed": 0,
    "results": [ { "id": 11485626, "ok": true, "status": 200 }, ... ]
  }`,
    'resolve-from-commits': `pastel resolve-from-commits [opts]

Parses commit messages in a git range for Pastel references and
resolves each. Conventions matched:
  Pastel #11485626
  Pastel: #11485626 #11485628

Flags:
  --range=<rev-range>   git log range. Default: HEAD~1..HEAD
  --dry-run             Just list ids that would be resolved
  (plus all --auth / --cookie flags from \`resolve\`)`,
    show: `pastel show <share> <#|id>

Fetch a single comment by either the human-visible "#" counter
(e.g. 48) or the long Pastel database id (e.g. 11485626).`,
    canvas: `pastel canvas <share>

Summary stats for a share link — total comments, breakdown by
status / page / user. Useful for an AI to orient before deciding
which subset to fetch with \`list\`.`,
  };
  process.stdout.write((sections[topic] || sections._default) + '\n');
}
