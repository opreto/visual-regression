# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/), and the project adheres to
[Semantic Versioning](https://semver.org/).

## [1.0.1] - 2026-06-17

### Added

- GitHub provider: optional **S3 image host** for the PR comment. Set
  `imageHost: { type: 's3', bucket, region, prefix? }` to upload before/after/diff
  PNGs to a public-read S3 bucket via the `aws` CLI (no SDK dependency; creds from
  `AWS_*` env vars) — so images render in **private**-repo PR comments, where
  `raw.githubusercontent.com` URLs 404. Keys are `<prefix?>/<scope>/<sha>/<name>.png`.
- Image keys are scoped per PR by the branch ticket (e.g. `mg-619`), falling back
  to `pr-<n>`; the commit SHA segment busts GitHub's image-proxy cache.

### Unchanged

- With no `imageHost` set, the default data-branch + `raw.githubusercontent.com`
  path is retained (renders inline for public repos). GitLab is unaffected.

[1.0.1]: https://github.com/opreto/visual-regression/releases/tag/v1.0.1

## [1.0.0] - 2026-06-17

### Added

- Initial release. Cross-platform visual-regression + internal-link integration
  tests for static sites, exposed as a `visual-regression` CLI:
  `links | shots | compare | comment | baseline | enforce`.
- SSG-agnostic core (static server, page inventory, filesystem-driven capture
  list, link/anchor checker, deterministic screenshot capture, pixelmatch diff,
  enforce gate, host-neutral comment builder) driven by a per-project
  `visual-regression.config.js`.
- Provider abstraction for **GitLab CI** (package-registry baseline, `/uploads`
  images, MR notes) and **GitHub Actions** (Release-asset baseline, data-branch
  images, PR comments), auto-detected from the environment, plus a `none`
  provider for local runs.
- `node:test` suite and CI across Node 18 / 20 / 22.

[1.0.0]: https://github.com/opreto/visual-regression/releases/tag/v1.0.0
