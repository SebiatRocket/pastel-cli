/**
 * Pull annotations from a Pastel share link by scraping its
 * server-rendered `__NEXT_DATA__` JSON blob.
 *
 * Pastel doesn't publish a public read API for share links, but the
 * Next.js page embeds the full annotation set at SSR time so the
 * client can render it. We just parse that out — same payload the
 * Pastel UI uses, no auth needed.
 */

/**
 * @param {string} shareUrl  e.g. https://usepastel.com/link/abc12345/
 * @returns {Promise<{ canvas: object, annotations: Array<object> }>}
 */
export async function fetchCanvas(shareUrl) {
  const url = normalizeShareUrl(shareUrl);

  const res = await fetch(url, {
    headers: {
      // Pastel returns a stripped page for non-browser UAs sometimes;
      // identify as a recent Chrome to get the full SSR payload.
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    },
  });
  if (!res.ok) {
    throw new Error(`Pastel returned HTTP ${res.status} ${res.statusText} for ${url}`);
  }
  const html = await res.text();

  const match = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]+?)<\/script>/,
  );
  if (!match) {
    throw new Error(
      `Could not find __NEXT_DATA__ in the Pastel response. The page layout may have changed, or the share link is invalid.`,
    );
  }

  const nextData = JSON.parse(match[1]);
  const pageProps = nextData?.props?.pageProps || {};
  const canvas = pageProps.canvas || pageProps.link || null;
  const annotations =
    pageProps.annotations ||
    pageProps.canvas?.annotations ||
    pageProps.link?.annotations ||
    [];

  if (!Array.isArray(annotations)) {
    throw new Error(
      `Found __NEXT_DATA__ but no annotations array. Page props keys: ${Object.keys(pageProps).join(', ') || '(none)'}.`,
    );
  }

  return { canvas, annotations };
}

/**
 * Normalize the share URL so we always hit the canonical link page
 * even if the user pasted a path-suffixed URL like /link/abc123/#/page.
 */
export function normalizeShareUrl(input) {
  if (typeof input !== 'string') throw new TypeError('shareUrl must be a string');

  // If the user gave us just a short code, expand it.
  if (/^[a-z0-9]{4,16}$/i.test(input)) {
    return `https://usepastel.com/link/${input}/`;
  }

  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error(`Not a valid URL or short code: ${input}`);
  }

  // Strip hash + trailing path beyond /link/<code>/
  const pathMatch = parsed.pathname.match(/^\/link\/([^/]+)\/?/);
  if (!pathMatch) {
    throw new Error(
      `URL doesn't look like a Pastel share link. Expected /link/<code>/, got ${parsed.pathname}`,
    );
  }
  parsed.pathname = `/link/${pathMatch[1]}/`;
  parsed.hash = '';
  parsed.search = '';
  return parsed.toString();
}

/**
 * Convert a raw Pastel annotation into the flat shape this CLI
 * exposes via `list` / `show`. Keeps the keys stable so AI agents
 * downstream can rely on the schema.
 */
export function normalizeAnnotation(a) {
  return {
    number: a.number ?? null,
    id: a.id ?? null,
    page: a.path ?? a.page ?? null,
    status: a.status ?? null,
    user: a.user?.displayName || a.user?.name || a.user?.email || null,
    tagName: a.targetTagName || a.tagName || null,
    selector: a.targetSelector || a.selector || null,
    fallbackSelector: a.targetFallbackSelector || null,
    comment: a.comment ?? a.text ?? '',
    labels: Array.isArray(a.labels) ? a.labels.map((l) => l.name || l.title || l) : [],
    commentUrl: a.id ? buildCommentUrl(a) : null,
    screenshotUrl: a.screenshotUrl || a.screenshot?.url || null,
    createdAt: a.createdAt || null,
    replies: Array.isArray(a.replies) ? a.replies.length : 0,
  };
}

function buildCommentUrl(annotation) {
  const linkSlug = annotation.canvas?.linkSlug || annotation.linkSlug;
  if (!linkSlug || !annotation.id) return null;
  return `https://usepastel.com/link/${linkSlug}/comment/${annotation.id}/`;
}
