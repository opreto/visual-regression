'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { applyCapture, slugify } = require('../src/core/pages');

test('slugify maps paths to filesystem-safe slugs', () => {
  assert.equal(slugify('/'), 'home');
  assert.equal(slugify('/services/cloud-dev-ops/'), 'services__cloud-dev-ops');
  assert.equal(slugify('/404.html'), '404-html');
});

test('applyCapture: no rules -> everything minus ignorePaths', () => {
  const inv = ['/', '/about/', '/404.html'];
  const caps = applyCapture(inv, { ignorePaths: ['/404.html'] });
  assert.deepEqual(caps, ['/', '/about/']);
});

test('applyCapture: sampleCollections thins members, keeps excluded structural pages', () => {
  const inv = [
    '/',
    '/blog/',
    '/blog/authors/jane/',
    '/blog/post-a/',
    '/blog/post-b/',
    '/blog/post-c/',
    '/blog/post-d/',
  ];
  const cfg = {
    ignorePaths: [],
    sampleCollections: [
      { match: '^/blog/([^/]+)/$', exclude: ['authors'], sample: 2 },
    ],
  };
  const caps = applyCapture(inv, cfg);
  // 4 posts sampled to 2 (first 2 alphabetically); structural + nested kept.
  const posts = caps.filter((p) => /^\/blog\/post-[a-d]\/$/.test(p));
  assert.equal(posts.length, 2);
  assert.deepEqual(posts, ['/blog/post-a/', '/blog/post-b/']);
  assert.ok(caps.includes('/blog/'), 'index kept');
  assert.ok(caps.includes('/blog/authors/jane/'), 'nested author page kept');
});

test('applyCapture: extraPaths added, result sorted + deduped', () => {
  const caps = applyCapture(['/b/', '/a/'], { extraPaths: ['/a/', '/c/'] });
  assert.deepEqual(caps, ['/a/', '/b/', '/c/']);
});
