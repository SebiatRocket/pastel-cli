/**
 * Tiny logger. Everything human-readable goes to stderr so JSON
 * output on stdout stays clean for piping into `jq` or AI tools.
 */
export const log = {
  info: (...a) => process.stderr.write(a.map(fmt).join(' ') + '\n'),
  warn: (...a) => process.stderr.write('[warn] ' + a.map(fmt).join(' ') + '\n'),
  error: (...a) => process.stderr.write('[error] ' + a.map(fmt).join(' ') + '\n'),
};

function fmt(v) {
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/**
 * Print JSON to stdout in a deterministic shape. Always wraps single
 * results in { result } and arrays in { results } so an AI consumer
 * can do one parse regardless of subcommand.
 */
export function emit(payload) {
  process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
}

/**
 * Exit with a structured JSON error to stdout (so an AI piping us
 * still gets a parseable response) and the message on stderr.
 */
export function fail(message, extra = {}) {
  log.error(message);
  process.stdout.write(JSON.stringify({ ok: false, error: message, ...extra }, null, 2) + '\n');
  process.exit(1);
}
