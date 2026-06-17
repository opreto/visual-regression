'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildInventory } = require('../src/core/inventory');

test('buildInventory: maps built HTML files to routable URLs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-inv-'));
  try {
    const write = (rel) => {
      const f = path.join(dir, rel);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, '<html></html>');
    };
    write('index.html');
    write('about/index.html');
    write('blog/page2/index.html');
    write('404.html');
    write('assets/app.js'); // non-HTML, ignored
    write('images/logo.png'); // ignored

    const inv = buildInventory(dir);
    assert.deepEqual(inv, ['/', '/404.html', '/about/', '/blog/page2/']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
