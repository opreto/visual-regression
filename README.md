# @opreto/visual-regression

Cross-platform visual-regression + internal-link integration tests for static
sites. Renders a built site at desktop / tablet / mobile, diffs each page against
the default branch's baseline, posts a side-by-side before/after/diff report on
the PR/MR, and **fails** on broken internal links, pages that stopped being
generated, or pages that fail to render.

Works with any static output (Jekyll `_site`, Astro `dist`, …) on either
**GitLab CI** or **GitHub Actions** — the SSG-specific and host-specific parts
are behind a small config file and a provider interface.

## What it catches

1. **Visual changes** — *reported* (side-by-side comment) so intended redesigns can be eyeballed.
2. **Broken internal links / anchors** — *fails* the pipeline.
3. **Disappeared pages** — pages present on the baseline that stopped being generated (e.g. broken pagination). *Fails*.
4. **Render failures** — a page that errors/4xx while rendering. *Fails*.

Each step is best-effort (writes a report file, never aborts the job) so the
comment is always posted; a final `enforce` step is the single authoritative gate.

## Install

Consumed as a `git+https` devDependency (no registry):

```jsonc
// package.json
"devDependencies": {
  "@opreto/visual-regression": "git+https://github.com/opreto/visual-regression.git#v1.0.0"
}
```

For local development against a checkout, install via a path: `npm i -D ../visual-regression`.

## Configure

Add `visual-regression.config.js` next to where you'll run the CLI (its directory
roots all relative paths — `siteDir`, `outputDir`, `allowedMissingFile`):

```js
module.exports = {
  siteDir: '_site',                 // built output (Astro: 'dist' or 'apps/website/dist')
  internalHosts: ['www.example.com', 'example.com'],
  maskSelectors: ['time[datetime]'],// non-deterministic regions, painted over before capture
  // viewports: [...],              // defaults to desktop 1440 / tablet 834 / mobile 390
  diffThresholdPct: 0.2,            // % of pixels that must differ to flag "changed"
  minBaselinePages: 20,             // refuse to seed a baseline smaller than this
  ignorePaths: ['/404.html', '/404/'],
  // Thin a templated set (e.g. blog posts sharing one layout) to N representatives.
  // The regex's first capture group is the discriminating segment; `exclude`d
  // segments are structural pages kept in full (e.g. /blog/authors/).
  sampleCollections: [
    { match: '^/blog/([^/]+)/$', exclude: ['authors', 'tags', 'page'], sample: 3 },
  ],
  defaultBranch: 'master',          // baseline refreshes on this branch (GitHub: e.g. 'dev')
  provider: 'auto',                 // 'gitlab' | 'github' | 'auto' | 'none'
  baselineName: 'visual-baseline',  // GitLab package name / GitHub release tag
}
```

## CLI

```
visual-regression <command> [siteDir] [--config <path>]

  links      internal link + anchor check        -> output/links.json   (exit 1 on broken)
  shots      capture screenshots per viewport     -> output/shots/, output/shot-failures.json
  compare    diff vs baseline + page inventory    -> output/report.json
  comment    post/update the PR/MR comment        (no-op without a host/open PR)
  baseline   publish current shots as the baseline (run on the default branch)
  enforce    authoritative pass/fail gate         (exit 1 on links/missing/render failures)
```

`links` is browser-free and standalone — the quickest smoke test. Run it, `shots`,
`compare`, then `enforce` locally with no CI env (`provider` resolves to `none`,
so `compare` reports everything as "new" and `comment`/`baseline` are skipped).

## CI hosts

The provider is auto-detected: GitLab CI (`CI_API_V4_URL`) or GitHub Actions
(`GITHUB_ACTIONS`). What each needs:

| | GitLab | GitHub |
|---|---|---|
| Baseline store | Generic Package Registry (`CI_JOB_TOKEN`) | asset on a `visual-baseline` Release (`GITHUB_TOKEN`) |
| Comment images | `/uploads` endpoint → inline URL | committed to an orphan data branch, embedded via raw URL (`cfg.githubRawBase` overrides the base) |
| PR/MR comment | MR notes API (needs `GITLAB_API_TOKEN`, scope `api`) | issues/comments API (`GITHUB_TOKEN`, `pull-requests: write`) |
| Baseline branch | runs on `master` | runs on `defaultBranch` (e.g. `dev`), `contents: write` |

GitLab needs one masked CI variable `GITLAB_API_TOKEN` (project/group access
token, `api` scope) to post notes and upload images — the job token can't. GitHub
needs no extra secret; the workflow's `GITHUB_TOKEN` with `contents: write` +
`pull-requests: write` covers the Release, the data branch, and PR comments.

> **Private repos (GitHub):** the default image URL (`raw.githubusercontent.com`)
> renders in PR comments for **public** repositories only — GitHub's image proxy
> can't authenticate to a private repo's raw content, so the images won't display.
> For a private repo, set an **`imageHost`** that resolves to a public URL:
>
> ```js
> imageHost: { type: 's3', bucket: 'my-vr-bucket', region: 'us-east-1' }
> ```
>
> PNGs are then uploaded to that (public-read) S3 bucket via the `aws` CLI on
> `PATH` (no SDK dependency; creds from the standard `AWS_*` env vars) and the
> comment embeds the public URLs. Keys are `<prefix?>/<scope>/<sha>/<name>.png`,
> where `<scope>` is the branch ticket (e.g. `mg-619`) or `pr-<n>` and `<sha>`
> busts GitHub's image cache. The baseline (a Release asset) and the comment text
> are unaffected — they authenticate via `GITHUB_TOKEN`.

### Intentionally removing a page

A page present on the baseline that stops being generated fails `enforce`. To
remove/rename one deliberately, add its path to the file named by
`allowedMissingFile` (one per line, `#` comments). Remove the entry after merge —
the baseline refreshes on the default branch.

## Layout

```
src/
├── cli.js               # command dispatch
├── config.js            # load project config + defaults + derived paths
├── core/
│   ├── server.js        # static server honoring pretty permalinks
│   ├── inventory.js     # full list of generated pages (missing-page detection)
│   ├── pages.js         # capture list, derived from the inventory + sampleCollections
│   ├── links.js         # internal link + anchor checker
│   ├── screenshot.js    # capture per viewport (animations/video/feeds frozen)
│   ├── compare.js       # pixelmatch vs baseline + inventory diff -> report.json
│   ├── report.js        # host-neutral PR/MR comment builder
│   ├── enforce.js       # the gate
│   ├── baseline.js      # publish the baseline
│   └── archive.js       # tar helpers
└── providers/
    ├── index.js         # detect/select (gitlab | github | none)
    ├── gitlab.js
    └── github.js
```

## Releasing

Distribution is by **git tag** (consumers pin `…/visual-regression.git#vX.Y.Z`) —
there is no npm-registry publish step. To cut a release:

```bash
npm version <major|minor|patch>   # bumps package.json + creates the vX.Y.Z tag
git push origin main --follow-tags
```

Pushing the `v*` tag triggers `.github/workflows/release.yml`, which creates the
GitHub Release. Then bump the `#vX.Y.Z` ref in each consumer
(`_tests/package.json` here, `apps/website/visual-tests/package.json` in
meeting-genius). Add an entry to [CHANGELOG.md](CHANGELOG.md) in the same change.

## License

MIT — see [LICENSE](LICENSE).
