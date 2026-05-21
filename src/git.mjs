/**
 * Parse Pastel IDs out of git commit messages.
 *
 * Convention: any commit body containing `Pastel #<digits>` or
 * `Pastel: #<digits>` references a comment that should be resolved
 * when the commit lands on the target branch. Multiple IDs per
 * commit are supported (`Pastel #11501895 #11501921`).
 *
 * This is the same regex the project's GitHub Actions workflow
 * uses, ported to a standalone module so the CLI's
 * `resolve-from-commits` subcommand reuses it.
 */
import { spawnSync } from 'node:child_process';

const PASTEL_REF_RE = /Pastel(?::|\s)+\#?(\d{4,12})/g;

/**
 * Collect Pastel IDs referenced in the commit range.
 *
 * @param {string} range  any git rev-range expression (default HEAD~1..HEAD)
 * @param {string} [cwd]  repo directory; defaults to process.cwd()
 */
export function idsFromCommits(range = 'HEAD~1..HEAD', cwd = process.cwd()) {
  const r = spawnSync('git', ['log', '--pretty=%B', range], {
    cwd,
    encoding: 'utf8',
  });
  if (r.status !== 0) {
    throw new Error(`git log ${range} failed: ${r.stderr.trim() || 'no stderr'}`);
  }
  const found = new Set();
  let m;
  while ((m = PASTEL_REF_RE.exec(r.stdout)) !== null) {
    found.add(Number(m[1]));
  }
  PASTEL_REF_RE.lastIndex = 0;
  return [...found];
}

/**
 * IDs referenced anywhere in a single commit (by SHA).
 */
export function idsInCommit(sha, cwd = process.cwd()) {
  return idsFromCommits(`${sha}^..${sha}`, cwd);
}
