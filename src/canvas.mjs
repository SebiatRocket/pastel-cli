/**
 * Pull annotations from a Pastel share link by scraping its
 * server-rendered `__NEXT_DATA__` JSON blob.
 *
 * Pastel doesn't publish a public read API for share links, but the
 * Next.js page embeds the full Redux-style `initialState` at SSR
 * time so the client can hydrate immediately. We parse that out —
 * same payload the Pastel UI uses, no auth needed.
 *
 * Shape (as of 2026-05):
 *   __NEXT_DATA__.props.pageProps.initialState = {
 *     annotations: { "<id>": { id, number, comment, status, path, ... } },
 *     annotationReplies: { "<id>": { id, AnnotationId, ... } },
 *     canvas: { id, name, slug, linkSlug, ... },
 *     ...
 *   }
 *
 * Things to know if Pastel changes their schema:
 *   - `annotations` is a map keyed by id, NOT an array.
 *   - The user-visible "#" number is `annotation.number`; the long
 *     database id is `annotation.id`.
 *   - Tag name lives nested under `metadata.element.tagName`.
 */

/**
 * @param {string} shareUrl  e.g. https://usepastel.com/link/abc12345/
 * @returns {Promise<{ canvas: object|null, annotations: Array<object>, replies: Map<number, Array<object>> }>}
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
      'Could not find __NEXT_DATA__ in the Pastel response. The page layout may have changed or the share link is password-protected.',
    );
  }

  const nextData = JSON.parse(match[1]);
  const state = nextData?.props?.pageProps?.initialState;
  if (!state) {
    throw new Error('Pastel data did not include initialState (page format may have changed).');
  }

  const annotationsMap =
    state.annotations && typeof state.annotations === 'object' ? state.annotations : {};
  const replyMap =
    state.annotationReplies && typeof state.annotationReplies === 'object'
      ? state.annotationReplies
      : null;

  // Build a reply index keyed by AnnotationId.
  const repliesByAnnotation = new Map();
  if (replyMap) {
    for (const id of Object.keys(replyMap)) {
      const r = replyMap[id];
      if (!r || !r.AnnotationId) continue;
      const arr = repliesByAnnotation.get(r.AnnotationId) || [];
      arr.push(r);
      repliesByAnnotation.set(r.AnnotationId, arr);
    }
  }

  const annotations = [];
  for (const id of Object.keys(annotationsMap)) {
    const a = annotationsMap[id];
    if (a) annotations.push(a);
  }

  // Canvas metadata lives under a few possible keys depending on
  // the SSR path. Try them in order.
  const canvas =
    state.canvas ||
    state.link ||
    state.share ||
    (state.canvases && Object.values(state.canvases)[0]) ||
    null;

  return { canvas, annotations, replies: repliesByAnnotation };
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
 *
 * @param {object} a               raw annotation from Pastel
 * @param {object} [opts]
 * @param {Map<number,Array>} [opts.replies]   id → replies map (built by fetchCanvas)
 * @param {string} [opts.linkSlug]             canvas slug, used to build commentUrl
 */
export function normalizeAnnotation(a, opts = {}) {
  const replies = opts.replies?.get(a.id) || [];
  const tagName = a.metadata?.element?.tagName || null;

  return {
    number: a.number ?? null,
    id: a.id ?? null,
    page: a.path ?? null,
    status: a.status ?? null,
    user: a.userName || null,
    tagName,
    selector: a.targetSelector ?? null,
    fallbackSelector: a.fallbackTargetSelector ?? null,
    comment: a.comment ?? '',
    labels: Array.isArray(a.Labels) ? a.Labels.map((l) => l.name || l.title || '') : [],
    commentUrl: a.fullCommentUrl || buildCommentUrl(a, opts.linkSlug),
    screenshotUrl: a.screenshotUrl ?? null,
    createdAt: a.createdAt ?? null,
    replyCount: replies.length,
    replies: replies
      .slice()
      .sort((x, y) => +new Date(x.createdAt) - +new Date(y.createdAt))
      .map((r) => ({
        user: r.userName || 'Unknown',
        text: r.comment || '',
        createdAt: r.createdAt,
      })),
  };
}

function buildCommentUrl(a, linkSlug) {
  if (a.fullCommentUrl) return a.fullCommentUrl;
  if (linkSlug && a.id) return `https://usepastel.com/link/${linkSlug}/comment/${a.id}/`;
  return null;
}
