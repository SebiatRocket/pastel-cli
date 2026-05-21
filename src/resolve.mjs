/**
 * Resolve Pastel annotations via the private REST endpoint that the
 * Pastel SPA itself calls. Two auth paths:
 *
 *   1. Cookie — PASTEL_COOKIE env var (or `--cookie=...` flag).
 *      Works from anywhere (CI, Linux). To get the cookie: open
 *      usepastel.com signed in, DevTools → Network → any request
 *      to api.usepastel.com → copy the Cookie request header.
 *
 *   2. Browser — drive an open Arc / Chrome tab via osascript on
 *      macOS. No config; relies on the user already being signed in.
 *      See ./browser.mjs.
 *
 * Each resolve is one PUT to /v1/annotations/{id} with
 *   { id, status: 'resolved' }
 * Returns { ok, status, id, body? } per attempt.
 */

const ENDPOINT = (id) => `https://api.usepastel.com/v1/annotations/${id}`;

/**
 * Resolve via cookie auth.
 * @param {number|string} id
 * @param {string} cookie
 * @returns {Promise<{ok:boolean,id:number|string,status:number,body?:string}>}
 */
export async function resolveWithCookie(id, cookie) {
  if (!cookie) throw new Error('resolveWithCookie requires a cookie string');

  let res;
  try {
    res = await fetch(ENDPOINT(id), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Accept: 'application/json',
        // Matches what the SPA sends so any Pastel-side request
        // sniffing doesn't reject the call.
        Origin: 'https://usepastel.com',
        Referer: 'https://usepastel.com/',
      },
      body: JSON.stringify({ id: Number(id), status: 'resolved' }),
    });
  } catch (err) {
    return { ok: false, id, status: 0, body: String(err) };
  }

  const text = await res.text().catch(() => '');
  return {
    ok: res.ok,
    id,
    status: res.status,
    body: text.slice(0, 400),
  };
}

/**
 * Resolve a batch of IDs sequentially. Sequential (not parallel)
 * because Pastel's API is slow per-request and parallel fires
 * sometimes get throttled in our experience.
 */
export async function resolveBatchCookie(ids, cookie) {
  const results = [];
  for (const id of ids) {
    results.push(await resolveWithCookie(id, cookie));
  }
  return results;
}
