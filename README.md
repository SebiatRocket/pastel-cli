# pastel-cli

Tiny Node CLI for getting, reviewing, and resolving [Pastel](https://usepastel.com) design-review comments. Built so AI agents can drive a design-review loop end-to-end from the terminal.

- **No build step** — plain Node ESM, Node 18+
- **No deps** — uses built-in `fetch`
- **AI-friendly** — JSON to stdout, human logs to stderr, deterministic shape
- **Two auth paths** — drive an open browser via AppleScript (macOS, zero config), or pass a session cookie (works anywhere)

## Install

Run anywhere via npx once you've pushed this to a Git remote:

```sh
npx github:<your-username>/pastel-cli list <share-url>
```

Or clone + link for local development:

```sh
git clone https://github.com/<your-username>/pastel-cli ~/code/pastel-cli
cd ~/code/pastel-cli
npm link            # makes `pastel` available globally
pastel help
```

## Subcommands

| Subcommand | Purpose |
|---|---|
| `pastel canvas <share>` | Stats overview: total comments by status / page / user |
| `pastel list <share>` | Pull annotations, filter by `--path` / `--status`, emit JSON / TSV / MD |
| `pastel show <share> <#\|id>` | Fetch a single comment by its visible number or db id |
| `pastel resolve <id...>` | Mark one or more annotations resolved |
| `pastel resolve-from-commits` | Parse `Pastel #<id>` refs from `git log` and resolve them |
| `pastel help [subcommand]` | Detailed help for a subcommand |

The `<share>` argument is either a full URL (`https://usepastel.com/link/abc12345/`) or a bare short code (`abc12345`). You can also default it via the `PASTEL_SHARE` env var.

## Auth

Resolving comments requires authentication. Two paths:

### Browser (default; macOS only)

Drives an already-open Arc or Google Chrome tab via AppleScript:

1. Open the Pastel share link in Arc or Chrome, signed in.
2. In that browser: **View → Developer → Allow JavaScript from Apple Events** → enable.
3. Run `pastel resolve <id>` — the CLI finds the open tab and fires the PUT inside it, inheriting your session.

No config, no token, nothing to leak. If multiple browsers are running, force one with `--browser="Arc"`.

### Cookie (works anywhere — CI, Linux)

1. Open Pastel signed in → DevTools → Network → any request to `api.usepastel.com`.
2. Copy the `Cookie` request header.
3. Pass via flag or env:

```sh
pastel resolve 11485626 --auth=cookie --cookie='...'
PASTEL_COOKIE='...' pastel resolve 11485626
```

## Output shape

Every subcommand emits a single JSON object on stdout. Stable keys:

```json
{
  "ok": true,
  "results": [
    {
      "number": 48,
      "id": 11485626,
      "page": "/extracurriculars",
      "status": "active",
      "user": "Eric Rapps",
      "comment": "Again, this sub-text doesn't seem to have any relation...",
      "commentUrl": "https://usepastel.com/link/abc12345/comment/11485626/",
      "screenshotUrl": "https://user-assets.usepastel.com/screenshot/....jpg",
      "createdAt": "2026-04-29T01:25:14.578Z"
    }
  ]
}
```

Human-readable progress goes to stderr. Pipe stdout straight into `jq`, an AI tool, or another script.

Use `--format=tsv` or `--format=md` on `list` if a human is reviewing.

## Recipes

### "What's open on this canvas?"

```sh
pastel canvas abc12345
```

### "Give me every active comment on /our-team"

```sh
pastel list abc12345 --path=/our-team
```

### "Show me #48"

```sh
pastel show abc12345 48
```

### "Resolve everything I just fixed in this branch"

```sh
pastel resolve-from-commits --range=origin/main..HEAD
```

Add `--dry-run` to preview the ids first.

### "Auto-resolve from commits on push to main" (GitHub Actions)

```yaml
# .github/workflows/pastel-auto-resolve.yml
on:
  push:
    branches: [main]

jobs:
  resolve:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 20 }
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npx -y github:<your-username>/pastel-cli resolve-from-commits \
              --range=${{ github.event.before }}..${{ github.sha }} \
              --auth=cookie
        env:
          PASTEL_COOKIE: ${{ secrets.PASTEL_COOKIE }}
```

## How the API works (and what to know)

- Pastel doesn't publish a public read API. The CLI scrapes the `__NEXT_DATA__` JSON the SPA embeds — same payload the UI uses. No auth needed for reads.
- Resolves hit `PUT https://api.usepastel.com/v1/annotations/<id>` with `{ id, status: "resolved" }`. This endpoint is private; it accepts the user's session cookie (browser or pasted).
- Parallel PUTs sometimes get throttled. The CLI fires sequentially; ~1–3s per comment is normal.

## License

MIT.
