// The batch runs write on the owner's Claude subscription. An API key is
// the fallback, and every call on one is money, so a script takes it only
// when the run says it may pay: ALLOW_PAID_API=true, which is the
// allow_paid_api switch on a manual dispatch and nothing a schedule sets.
// These tests pin that switch (scripts/lib/claude-code.mjs and the
// workflows that pass it).
//
//   node --test test/        (or: npm test)

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAID_API_BLOCKED, paidApiAllowed, paidProvider, useSubscription } from '../scripts/lib/claude-code.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');

// What a run looks like the morning the token is gone and a key is left
// behind: the accident this block exists for.
function envWithoutSubscription(extra = {}) {
  const env = { ...process.env, OPENAI_API_KEY: 'sk-not-a-real-key' };
  for (const k of ['CLAUDE_CODE_OAUTH_TOKEN', 'ALLOW_PAID_API', 'AI_PROVIDER', 'ANTHROPIC_API_KEY', 'GOOGLE_API_KEY', 'DEEPL_API_KEY']) delete env[k];
  return Object.assign(env, extra);
}

function runScript(rel, args, env) {
  return spawnSync(process.execPath, [rel, ...args], { cwd: ROOT, env, encoding: 'utf8', timeout: 180000 });
}

function scripts(dir = path.join(ROOT, 'scripts')) {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) out.push(...scripts(p));
    else if (name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

test('only an explicit true lets a run pay for an API call', () => {
  for (const v of ['true', 'TRUE', ' True ']) assert.equal(paidApiAllowed({ ALLOW_PAID_API: v }), true, JSON.stringify(v));
  for (const v of ['', ' ', 'false', 'False', '1', '0', 'yes', 'on', 'allow', 'true!']) {
    assert.equal(paidApiAllowed({ ALLOW_PAID_API: v }), false, JSON.stringify(v));
  }
  assert.equal(paidApiAllowed({}), false);
  assert.equal(paidApiAllowed({ ALLOW_PAID_API: undefined }), false);
});

test('the subscription is still what a run with a token uses', () => {
  assert.equal(useSubscription({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-x' }), true);
  assert.equal(useSubscription({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-x', AI_PROVIDER: 'api' }), false);
  assert.equal(useSubscription({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-x', BLOG_PROVIDER: 'api' }, 'BLOG_PROVIDER'), false);
  assert.equal(useSubscription({}), false);
});

test('paidProvider goes no further than resolveProvider once allowed', () => {
  // No key anywhere: the error is resolveProvider's own, which is how we
  // know the gate let it through rather than stopping it.
  assert.throws(() => paidProvider({ ALLOW_PAID_API: 'true' }), /not set up yet/);
  // And with no allowance it never gets there.
  const exit = process.exit;
  let said = '';
  const write = console.error;
  try {
    process.exit = (code) => { throw Object.assign(new Error('exit ' + code), { code }); };
    console.error = (s) => { said += String(s) + '\n'; };
    assert.throws(() => paidProvider({ OPENAI_API_KEY: 'sk-not-a-real-key' }), /exit 2/);
  } finally {
    process.exit = exit;
    console.error = write;
  }
  assert.match(said, /자동 과금 방지를 위해 유료 API 사용이 차단/);
});

test('a run without a token stops before it calls anyone', () => {
  // Both reach their model setup before the network: the guard is the
  // first thing that happens, so this is fast and offline.
  for (const [rel, args] of [
    ['scripts/generate-sheets.mjs', ['--dry-run', '--only=vocab']],
    ['scripts/generate-drafts.mjs', ['--dry-run']],
    ['scripts/apply-blog-rewrite.mjs', ['--dir=' + path.join(ROOT, 'test')]]
  ]) {
    const r = runScript(rel, args, envWithoutSubscription());
    assert.equal(r.status, 2, rel + ' should exit 2, got ' + r.status + '\n' + r.stdout + r.stderr);
    assert.ok(r.stderr.includes(PAID_API_BLOCKED), rel + ' should say why:\n' + r.stderr);
    assert.ok(!/bearer|authorization/i.test(r.stdout + r.stderr), rel + ' should not have reached the provider');
  }
});

test('no script reaches an API key except through paidProvider', () => {
  const bad = [];
  for (const p of scripts()) {
    const rel = path.relative(ROOT, p);
    if (rel === path.join('scripts', 'lib', 'claude-code.mjs')) continue;   // the gate itself
    const src = fs.readFileSync(p, 'utf8');
    if (/\bresolveProvider\s*\(/.test(src) || /import \{[^}]*\bresolveProvider\b/.test(src)) bad.push(rel);
    if (/\bpaidProvider\s*\(/.test(src) && !/import \{[^}]*\bpaidProvider\b[^}]*\} from '[^']*claude-code\.mjs'/.test(src)) bad.push(rel + ' (calls paidProvider without importing it)');
    // OPENAI_API_KEY and friends by hand: the sim's moderation endpoint is
    // free and reads its key itself, so only that file may.
    if (/process\.env\.(OPENAI|ANTHROPIC|GOOGLE|GEMINI|DEEPL)_API_KEY/.test(src) && rel !== path.join('scripts', 'sim', 'writer.mjs')) bad.push(rel + ' (reads a paid key directly)');
  }
  assert.deepEqual(bad, []);
});

test('a workflow passes the switch only from the dispatch input, and defaults to off', (t) => {
  const files = fs.readdirSync(WORKFLOWS).filter((n) => n.endsWith('.yml'));
  const passing = [];
  for (const name of files) {
    const src = fs.readFileSync(path.join(WORKFLOWS, name), 'utf8');
    const lines = src.split('\n').filter((l) => /ALLOW_PAID_API\s*:/.test(l));
    if (!lines.length) continue;
    passing.push(name);
    for (const line of lines) {
      assert.match(line, /^\s+ALLOW_PAID_API: \$\{\{ inputs\.allow_paid_api \|\| 'false' \}\}$/, name + ': ' + line.trim());
    }
    // The input itself: a boolean that starts off.
    assert.match(src, /\n {6}allow_paid_api:\n(?:.*\n)*? {8}default: false\n/, name + ' should have the allow_paid_api input, default false');
    assert.match(src, /\n {6}allow_paid_api:\n {8}description: '[^']*'\n {8}type: boolean\n/, name + ' should describe a boolean');
  }
  if (!passing.length) {
    // The workflows that can bill are updated apart from this branch (the
    // push carried no `workflows` permission). The guard itself is inert
    // there until they are; this says so instead of passing silently.
    t.diagnostic('no workflow passes ALLOW_PAID_API here yet: the allow_paid_api patch is still to be applied');
    return;
  }
  // The fourteen the scripts can bill through, at least.
  assert.ok(passing.length >= 14, 'expected the paid-capable workflows to pass it, got ' + passing.join(', '));
});
