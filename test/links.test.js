'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classify, extractTargets } = require('../src/core/links');

const INTERNAL = new Set(['www.example.com', 'example.com', 'localhost']);

test('classify: root-relative internal path', () => {
  const c = classify('/about/', '/', INTERNAL);
  assert.equal(c.kind, 'internal');
  assert.equal(c.path, '/about/');
});

test('classify: relative path resolves against the file dir', () => {
  const c = classify('../team/', '/about/sub', INTERNAL);
  assert.equal(c.kind, 'internal');
  assert.equal(c.path, '/about/team/');
});

test('classify: absolute URL on an internal host is internal', () => {
  const c = classify('https://www.example.com/pricing/#plans', '/', INTERNAL);
  assert.equal(c.kind, 'internal');
  assert.equal(c.path, '/pricing/');
  assert.equal(c.hash, 'plans');
});

test('classify: absolute URL on a foreign host is external', () => {
  assert.equal(classify('https://github.com/x', '/', INTERNAL).kind, 'external');
});

test('classify: mailto/tel/javascript are skipped', () => {
  for (const v of ['mailto:a@b.com', 'tel:+15551234', 'javascript:void(0)', 'data:x']) {
    assert.equal(classify(v, '/', INTERNAL).kind, 'skip', v);
  }
});

test('classify: custom/app URL schemes are skipped (not treated as paths)', () => {
  // The regression that the Astro site surfaced: meetiq:// must not be a "broken link".
  for (const v of ['meetiq://open', 'intent://x#Intent;end', 'slack://channel']) {
    assert.equal(classify(v, '/', INTERNAL).kind, 'skip', v);
  }
});

test('classify: protocol-relative //host is still classified by host', () => {
  assert.equal(classify('//www.example.com/x/', '/', INTERNAL).kind, 'internal');
  assert.equal(classify('//cdn.other.com/x', '/', INTERNAL).kind, 'external');
});

test('classify: pure #fragment is anchor-self', () => {
  const c = classify('#section', '/', INTERNAL);
  assert.equal(c.kind, 'anchor-self');
  assert.equal(c.hash, 'section');
});

test('extractTargets: pulls href/src and ignores script/style + template placeholders', () => {
  const html = `
    <a href="/a/">A</a>
    <img src='/b.png'>
    <script>var x = "/should-not-match/";</script>
    <style>.x{background:url(/nope/)}</style>
    <a href="/posts/{{ slug }}/">templated</a>
    <a href="/x/\${id}/">js-template</a>
  `;
  const t = extractTargets(html);
  assert.deepEqual(t.sort(), ['/a/', '/b.png']);
});
