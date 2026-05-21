/**
 * macOS browser driver — runs JavaScript inside an already-open
 * Pastel tab via AppleScript. Lets the resolve PUT inherit the
 * user's existing session cookies without ever copying them.
 *
 * Requirements:
 *   - macOS (uses osascript)
 *   - Arc or Google Chrome running
 *   - At least one tab open with a usepastel.com URL
 *   - "Allow JavaScript from Apple Events" enabled in the browser's
 *     View → Developer menu (Arc and Chrome both require this).
 *
 * If you're on Linux/Windows/CI, use the cookie auth path in
 * ./resolve.mjs instead.
 */
import { spawnSync } from 'node:child_process';

const SUPPORTED_BROWSERS = ['Arc', 'Google Chrome'];

/**
 * Resolve a batch of IDs via the open Pastel tab.
 *
 * Strategy:
 *   1. Find a tab whose URL contains "usepastel.com".
 *   2. Run an async IIFE that loops over the IDs, PUTting each one.
 *      The IIFE stores progress on window.__pastelCliBulk so we can
 *      poll for completion (osascript can't await a JS Promise
 *      directly — `execute javascript` returns the synchronous value,
 *      which for an async fn is `{}` (the unresolved Promise)).
 *   3. Poll window.__pastelCliBulk every ~5s until it's populated
 *      or we time out.
 *
 * @param {Array<number|string>} ids
 * @param {{ browser?: string, pollMs?: number, timeoutMs?: number, log?: Function }} [opts]
 */
export async function resolveBatchBrowser(ids, opts = {}) {
  const browser = opts.browser || (await detectRunningBrowser());
  if (!browser) {
    throw new Error(
      'No supported browser is running. Open Arc or Google Chrome with a usepastel.com tab signed in, then retry.',
    );
  }

  const tabFound = await findPastelTab(browser);
  if (!tabFound) {
    throw new Error(
      `No usepastel.com tab open in ${browser}. Open the Pastel share link (signed in) and retry.`,
    );
  }

  // Kick off the async bulk-resolve in the page.
  const js = buildBulkResolveJs(ids);
  runJsInPastelTab(browser, js);

  // Poll for completion.
  const pollMs = opts.pollMs ?? 5000;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const start = Date.now();

  for (;;) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Bulk resolve timed out after ${timeoutMs}ms. Some PUTs may still be in flight.`);
    }
    await sleep(pollMs);

    const raw = runJsInPastelTab(
      browser,
      'JSON.stringify({progress: window.__pastelCliProgress, bulk: window.__pastelCliBulk})',
    );

    if (!raw || raw === 'missing value') continue;

    let state;
    try {
      state = JSON.parse(stripQuotes(raw));
    } catch {
      // execute_javascript sometimes returns "" before the iife runs
      continue;
    }
    opts.log?.(state.progress || 'polling');

    if (state.progress === 'done' && Array.isArray(state.bulk)) {
      return state.bulk;
    }
  }
}

// ── internal helpers ──────────────────────────────────────────────

async function detectRunningBrowser() {
  for (const name of SUPPORTED_BROWSERS) {
    const r = spawnSync(
      'osascript',
      ['-e', `tell application "System Events" to (name of processes) contains "${name}"`],
      { encoding: 'utf8' },
    );
    if (r.stdout.trim() === 'true') return name;
  }
  return null;
}

async function findPastelTab(browser) {
  const script = `
tell application "${browser}"
  repeat with w in windows
    repeat with t in tabs of w
      if URL of t contains "usepastel.com" then return URL of t
    end repeat
  end repeat
  return ""
end tell`;
  const r = spawnSync('osascript', ['-e', script], { encoding: 'utf8' });
  return r.stdout.trim().length > 0;
}

/**
 * Run a single JS expression inside the first usepastel.com tab and
 * return whatever osascript surfaces. (Async values from the page
 * come back as the empty object `{}` since osascript can't await.)
 */
function runJsInPastelTab(browser, js) {
  // AppleScript string escaping: backslashes and quotes.
  const escaped = js.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const script = `
tell application "${browser}"
  set targetTab to missing value
  repeat with w in windows
    repeat with t in tabs of w
      if URL of t contains "usepastel.com" then
        set targetTab to t
        exit repeat
      end if
    end repeat
    if targetTab is not missing value then exit repeat
  end repeat
  if targetTab is missing value then return "no-pastel-tab"
  tell targetTab
    return execute javascript "${escaped}"
  end tell
end tell`;
  const r = spawnSync('osascript', ['-e', script], { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`osascript failed: ${r.stderr.trim() || 'unknown error'}`);
  }
  return r.stdout.trim();
}

function buildBulkResolveJs(ids) {
  // Inline IDs as a literal so AppleScript doesn't have to template
  // them into a long string and we avoid quote escaping headaches.
  const idsLiteral = JSON.stringify(ids.map((x) => Number(x)));
  return `
window.__pastelCliBulk = null;
window.__pastelCliProgress = 'starting';
(async () => {
  const IDS = ${idsLiteral};
  const out = [];
  for (const id of IDS) {
    window.__pastelCliProgress = 'resolving ' + id;
    try {
      const r = await fetch('https://api.usepastel.com/v1/annotations/' + id, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status: 'resolved' })
      });
      out.push({ id, status: r.status, ok: r.ok });
    } catch (e) {
      out.push({ id, status: 0, ok: false, error: String(e) });
    }
  }
  window.__pastelCliBulk = out;
  window.__pastelCliProgress = 'done';
})();
`.trim();
}

function stripQuotes(s) {
  // osascript wraps JSON strings in literal double quotes — peel them.
  if (s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return s;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
