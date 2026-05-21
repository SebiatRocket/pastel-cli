import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { normalizeShareUrl, normalizeAnnotation } from '../src/canvas.mjs';
import { toTsv, toMd } from '../src/output.mjs';
import { idsFromCommits } from '../src/git.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const cliPath = join(here, '..', 'bin', 'pastel.mjs');

test('normalizeShareUrl: full URL stripped to canonical', () => {
  assert.equal(
    normalizeShareUrl('https://usepastel.com/link/abc12345/#/our-team'),
    'https://usepastel.com/link/abc12345/',
  );
});

test('normalizeShareUrl: bare code expands to URL', () => {
  assert.equal(normalizeShareUrl('abc12345'), 'https://usepastel.com/link/abc12345/');
});

test('normalizeShareUrl: rejects garbage', () => {
  assert.throws(() => normalizeShareUrl('not a url'));
});

test('normalizeAnnotation: flattens Pastel payload', () => {
  const flat = normalizeAnnotation(
    {
      number: 48,
      id: 11485626,
      path: '/extracurriculars',
      status: 'active',
      userName: 'Eric Rapps',
      targetSelector: 'section > div',
      fallbackTargetSelector: '.foo',
      comment: 'hi',
      Labels: [{ name: 'design' }],
      screenshotUrl: 'https://x/y.jpg',
      createdAt: '2026-04-29T01:25:14.578Z',
      metadata: { element: { tagName: 'DIV' } },
    },
    { linkSlug: 'abc12345' },
  );
  assert.equal(flat.number, 48);
  assert.equal(flat.id, 11485626);
  assert.equal(flat.user, 'Eric Rapps');
  assert.equal(flat.tagName, 'DIV');
  assert.equal(flat.selector, 'section > div');
  assert.deepEqual(flat.labels, ['design']);
  assert.equal(
    flat.commentUrl,
    'https://usepastel.com/link/abc12345/comment/11485626/',
  );
});

test('toTsv: emits headers + rows', () => {
  const out = toTsv([{ a: 1, b: 'x' }, { a: 2, b: 'y' }]);
  assert.equal(out, 'a\tb\n1\tx\n2\ty');
});

test('toMd: groups by field', () => {
  const out = toMd(
    [
      { number: 1, id: 100, page: '/a', user: 'u', comment: 'c', status: 'active' },
      { number: 2, id: 101, page: '/b', user: 'u', comment: 'c', status: 'active' },
    ],
    { groupBy: 'page' },
  );
  assert.ok(out.includes('## /a (1)'));
  assert.ok(out.includes('## /b (1)'));
});

test('idsFromCommits: returns [] for empty range', () => {
  // HEAD..HEAD is always empty; no Pastel refs to find.
  const ids = idsFromCommits('HEAD..HEAD');
  assert.deepEqual(ids, []);
});

test('CLI `help` exits 0', () => {
  const r = spawnSync('node', [cliPath, 'help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Subcommands:/);
});

test('CLI `--version` exits 0 and prints JSON with a version', () => {
  const r = spawnSync('node', [cliPath, '--version'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.match(out.version, /^\d+\.\d+\.\d+$/);
});

test('CLI `list` with no share fails with structured error', () => {
  const r = spawnSync('node', [cliPath, 'list'], {
    encoding: 'utf8',
    env: { ...process.env, PASTEL_SHARE: '' },
  });
  assert.equal(r.status, 1);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, false);
  assert.match(out.error, /Missing share/);
});
