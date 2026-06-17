// Captures full-page screenshots of every target page at each configured
// viewport. Determinism is the whole game: a screenshot must be byte-stable
// across runs so pixel diffs reflect real content changes, not animation frames
// or video. Animations/transitions are frozen, videos pinned, lazy media forced.

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { startServer } = require('./server');
const { getCapturePaths, slugify } = require('./pages');

// CSS injected before any page script runs: kills animations/transitions and
// forces lazy images to load eagerly so full-page shots are complete.
const FREEZE_CSS = `
  *, *::before, *::after {
    animation-duration: 0s !important;
    animation-delay: 0s !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0s !important;
    transition-delay: 0s !important;
    scroll-behavior: auto !important;
    caret-color: transparent !important;
  }
`;

// Runs in the page context to neutralise time-based and media nondeterminism.
function freezePage() {
  document.querySelectorAll('img[loading="lazy"], iframe[loading="lazy"]').forEach((el) => {
    el.loading = 'eager';
  });
  const pinVideos = () => {
    document.querySelectorAll('video').forEach((v) => {
      try {
        v.autoplay = false;
        v.pause();
        v.currentTime = 0;
        v.removeAttribute('autoplay');
      } catch (_) {
        /* ignore */
      }
    });
  };
  pinVideos();
  document.addEventListener(
    'play',
    (e) => {
      if (e.target && e.target.tagName === 'VIDEO') e.target.pause();
    },
    true,
  );
  window.addEventListener('load', () => setTimeout(pinVideos, 50));
}

async function waitNetworkIdle(page, timeoutMs) {
  await page.waitForLoadState('networkidle', { timeout: timeoutMs }).catch(() => {});
}

async function settle(page, timeoutMs) {
  await waitNetworkIdle(page, timeoutMs);
  await page
    .evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve()))
    .catch(() => {});
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      let y = 0;
      const step = () => {
        window.scrollTo(0, y);
        y += window.innerHeight;
        if (y < document.body.scrollHeight) {
          requestAnimationFrame(step);
        } else {
          window.scrollTo(0, 0);
          resolve();
        }
      };
      step();
    });
  });
  await waitNetworkIdle(page, timeoutMs);
  await page.waitForTimeout(150);
}

async function run(cfg) {
  const {
    siteDir,
    viewports,
    shotsDir,
    maskSelectors,
    outputDir,
    shotFailuresPath,
    networkIdleTimeoutMs,
  } = cfg;
  const paths = getCapturePaths(siteDir, cfg);
  console.log(`[screenshot] site=${siteDir}`);
  console.log(`[screenshot] capturing ${paths.length} pages x ${viewports.length} viewports`);

  const server = await startServer(siteDir);
  const browser = await chromium.launch();
  let captured = 0;
  const failures = [];

  try {
    for (const vp of viewports) {
      const outDir = path.join(shotsDir, vp.name);
      fs.mkdirSync(outDir, { recursive: true });

      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: 1,
        reducedMotion: 'reduce',
      });
      await context.addInitScript(freezePage);
      const page = await context.newPage();
      await page.addStyleTag({ content: FREEZE_CSS }).catch(() => {});

      for (const p of paths) {
        const dest = path.join(outDir, `${slugify(p)}.png`);
        try {
          const resp = await page.goto(server.url + p, {
            waitUntil: 'domcontentloaded',
            timeout: 30000,
          });
          if (resp && resp.status() >= 400) {
            throw new Error(`HTTP ${resp.status()}`);
          }
          await page.addStyleTag({ content: FREEZE_CSS }).catch(() => {});
          await settle(page, networkIdleTimeoutMs);
          const masks = maskSelectors.map((s) => page.locator(s));
          await page.screenshot({
            path: dest,
            fullPage: true,
            animations: 'disabled',
            mask: masks,
            maskColor: '#FF00FF',
          });
          captured += 1;
        } catch (err) {
          failures.push({ viewport: vp.name, path: p, slug: slugify(p), error: err.message });
          console.warn(`[screenshot] FAILED ${vp.name} ${p}: ${err.message}`);
        }
      }
      await context.close();
      console.log(`[screenshot] ${vp.name} done`);
    }
  } finally {
    await browser.close();
    await server.close();
  }

  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(shotFailuresPath, JSON.stringify({ failures }, null, 2));
  console.log(`[screenshot] captured=${captured} failed=${failures.length}`);
  return 0;
}

module.exports = { run };
