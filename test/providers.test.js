'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { selectProvider } = require('../src/providers');
const { scopeFor } = require('../src/providers/github');

const CFG = { provider: 'auto', baselineName: 'visual-baseline', defaultBranch: 'main' };

test('selectProvider: auto-detects from the environment', () => {
  assert.equal(selectProvider(CFG, { GITLAB_CI: 'true', CI_API_V4_URL: 'x' }).name, 'gitlab');
  assert.equal(
    selectProvider(CFG, { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'o/r', GITHUB_TOKEN: 't' }).name,
    'github',
  );
  assert.equal(selectProvider(CFG, {}).name, 'none');
});

test('selectProvider: explicit provider overrides detection', () => {
  assert.equal(selectProvider({ ...CFG, provider: 'github' }, {}).name, 'github');
  assert.equal(selectProvider({ ...CFG, provider: 'none' }, { GITLAB_CI: 'true' }).name, 'none');
});

test('none provider: safe local no-ops', async () => {
  const p = selectProvider({ ...CFG, provider: 'none' }, {});
  assert.equal(await p.downloadBaseline(), null);
  assert.equal((await p.publishImages([])).size, 0);
  assert.equal(await p.findOpenPr('x'), null);
  assert.deepEqual(await p.listComments(1), []);
  assert.equal(p.canComment(), false);
  await assert.rejects(() => p.uploadBaseline(Buffer.from('x')), /no CI provider/);
});

test('gitlab provider: context from CI_* env', () => {
  const p = selectProvider({ ...CFG, provider: 'gitlab', defaultBranch: 'master' }, {
    CI_COMMIT_REF_NAME: 'feature/x',
    CI_MERGE_REQUEST_IID: '7',
    CI_COMMIT_SHORT_SHA: 'abc1234',
    CI_PIPELINE_URL: 'https://gl/pipe/1',
  });
  const ctx = p.context();
  assert.equal(ctx.branch, 'feature/x');
  assert.equal(ctx.prNumber, '7');
  assert.equal(ctx.runUrl, 'https://gl/pipe/1');
  assert.equal(ctx.isDefaultBranch, false);
});

test('github provider: context resolves PR number from the event payload', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-evt-'));
  const evt = path.join(dir, 'event.json');
  fs.writeFileSync(evt, JSON.stringify({ pull_request: { number: 42 } }));
  try {
    const p = selectProvider({ ...CFG, provider: 'github' }, {
      GITHUB_REPOSITORY: 'opreto/meeting-genius',
      GITHUB_TOKEN: 't',
      GITHUB_EVENT_PATH: evt,
      GITHUB_HEAD_REF: 'feature/y',
      GITHUB_SHA: 'deadbeefcafe',
      GITHUB_RUN_ID: '99',
      GITHUB_SERVER_URL: 'https://github.com',
    });
    const ctx = p.context();
    assert.equal(ctx.prNumber, 42);
    assert.equal(ctx.branch, 'feature/y');
    assert.equal(ctx.commitSha, 'deadbee');
    assert.equal(ctx.runUrl, 'https://github.com/opreto/meeting-genius/actions/runs/99');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scopeFor: derives the ticket from the branch, lowercased', () => {
  assert.equal(scopeFor({ branch: 'feature/MG-619_Visual_regression', prNumber: 690 }), 'mg-619');
  assert.equal(scopeFor({ branch: 'PROJ-12-fix', prNumber: 5 }), 'proj-12');
});

test('scopeFor: falls back to pr-<n>, then local', () => {
  assert.equal(scopeFor({ branch: 'no-ticket-here', prNumber: 42 }), 'pr-42');
  assert.equal(scopeFor({ branch: null, prNumber: null }), 'local');
});

test('github provider: PR number falls back to refs/pull/N/merge', () => {
  const p = selectProvider({ ...CFG, provider: 'github' }, {
    GITHUB_REPOSITORY: 'o/r',
    GITHUB_TOKEN: 't',
    GITHUB_REF: 'refs/pull/123/merge',
    GITHUB_REF_NAME: 'main',
  });
  const ctx = p.context();
  assert.equal(ctx.prNumber, 123);
  assert.equal(ctx.isDefaultBranch, true);
});
