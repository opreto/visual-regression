// GitHub provider — implements the host interface on top of GitHub Actions'
// environment and REST API. Auth is the workflow's GITHUB_TOKEN.
//
// Storage choices (see README / approved plan):
//   - baseline tarball -> asset on a 'visual-baseline' Release (downloads
//     authenticate via the token, so it works for private repos).
//   - before/after/diff PNGs -> committed in one Git Data API commit to an
//     orphan data branch, embedded via a raw content URL. The URL base is
//     config-overridable (cfg.githubRawBase) so a repo can point it elsewhere.

const fs = require('fs');
const { execFileSync } = require('child_process');

function detect(env = process.env) {
  return Boolean(env.GITHUB_ACTIONS || (env.GITHUB_REPOSITORY && env.GITHUB_TOKEN));
}

// Per-PR key scope for hosted images: the branch's PR-### ticket (lowercased),
// else pr-<number>, else 'local'. Exported for testing.
function scopeFor(ctx) {
  const m = (ctx.branch || '').match(/[A-Za-z]+-\d+/);
  if (m) return m[0].toLowerCase();
  return ctx.prNumber ? `pr-${ctx.prNumber}` : 'local';
}

function createGithubProvider(cfg, env = process.env) {
  const API = (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');
  const SERVER = (env.GITHUB_SERVER_URL || 'https://github.com').replace(/\/$/, '');
  const repo = env.GITHUB_REPOSITORY; // "owner/name"
  const token = env.GITHUB_TOKEN;
  const tag = cfg.baselineName;
  const dataBranch = cfg.githubDataBranch || 'visual-regression-reports';
  const rawBase = (
    cfg.githubRawBase || `https://raw.githubusercontent.com/${repo}/${dataBranch}`
  ).replace(/\/$/, '');
  const BASELINE_ASSET = 'shots.tar.gz';
  // Optional image host. Default (unset) keeps the data-branch + raw URL path,
  // which renders inline for PUBLIC repos. Set { type: 's3', bucket, region,
  // prefix? } for PRIVATE repos (raw URLs 404 there): PNGs go to a public S3
  // bucket via the `aws` CLI on PATH (no SDK dep; creds from AWS_* env vars).
  const imageHost = cfg.imageHost || null;

  function headers(extra = {}) {
    return {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'opreto-visual-regression',
      ...extra,
    };
  }

  // fetch with bounded exponential backoff on 429 / 5xx. `url` may be a path
  // (prefixed with the API base) or an absolute URL (e.g. a release upload_url).
  async function gh(url, opts = {}, { tries = 4, baseMs = 800 } = {}) {
    const full = /^https?:\/\//.test(url) ? url : `${API}${url}`;
    let last;
    for (let attempt = 0; attempt < tries; attempt += 1) {
      try {
        const res = await fetch(full, { ...opts, headers: headers(opts.headers) });
        if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
          last = new Error(`${res.status} ${res.statusText}`);
        } else {
          return res;
        }
      } catch (err) {
        last = err;
      }
      if (attempt < tries - 1) await new Promise((r) => setTimeout(r, baseMs * 2 ** attempt));
    }
    throw last || new Error(`request failed: ${full}`);
  }

  async function json(res) {
    return res.json();
  }

  function readEventPayload() {
    try {
      return JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    } catch (_) {
      return null;
    }
  }

  function resolvePrNumber() {
    const payload = readEventPayload();
    if (payload) {
      if (payload.pull_request && payload.pull_request.number) return payload.pull_request.number;
      if (payload.number) return payload.number;
    }
    const m = (env.GITHUB_REF || '').match(/^refs\/pull\/(\d+)\//);
    return m ? Number(m[1]) : null;
  }

  // --- Release helpers (baseline storage) ---
  async function getRelease() {
    const res = await gh(`/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`get release failed: ${res.status} ${await res.text()}`);
    return json(res);
  }

  async function ensureRelease() {
    const existing = await getRelease();
    if (existing) return existing;
    const res = await gh(`/repos/${repo}/releases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tag_name: tag,
        name: tag,
        body: 'Visual-regression baseline (auto-managed — do not edit).',
        make_latest: 'false',
      }),
    });
    if (!res.ok) throw new Error(`create release failed: ${res.status} ${await res.text()}`);
    return json(res);
  }

  // --- Git Data helpers (image data branch) ---
  async function getRef(ref) {
    const res = await gh(`/repos/${repo}/git/ref/${ref}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`get ref ${ref} failed: ${res.status} ${await res.text()}`);
    return json(res);
  }

  async function createBlob(buffer) {
    const res = await gh(`/repos/${repo}/git/blobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: buffer.toString('base64'), encoding: 'base64' }),
    });
    if (!res.ok) throw new Error(`create blob failed: ${res.status} ${await res.text()}`);
    return (await json(res)).sha;
  }

  async function createTree(treeEntries, baseTree) {
    const body = { tree: treeEntries };
    if (baseTree) body.base_tree = baseTree;
    const res = await gh(`/repos/${repo}/git/trees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`create tree failed: ${res.status} ${await res.text()}`);
    return (await json(res)).sha;
  }

  async function createCommit(message, tree, parents) {
    const res = await gh(`/repos/${repo}/git/commits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, tree, parents }),
    });
    if (!res.ok) throw new Error(`create commit failed: ${res.status} ${await res.text()}`);
    return (await json(res)).sha;
  }

  async function commitTreeSha(headSha) {
    const res = await gh(`/repos/${repo}/git/commits/${headSha}`);
    if (!res.ok) throw new Error(`get commit failed: ${res.status} ${await res.text()}`);
    return (await json(res)).tree.sha;
  }

  // Upload PNGs to a public S3 bucket via the `aws` CLI (no SDK dependency) and
  // return localPath -> public https URL. Keys are <prefix?>/<scope>/<sha>/<name>;
  // the <sha> busts GitHub's image-proxy cache so updated diffs actually refresh.
  function publishImagesS3(files, scope, sha) {
    const { bucket, region, prefix } = imageHost;
    const base = [prefix, scope, sha].filter(Boolean).join('/');
    const urls = new Map();
    for (const { localPath, name } of files) {
      const key = `${base}/${name}`;
      try {
        execFileSync(
          'aws',
          ['s3', 'cp', localPath, `s3://${bucket}/${key}`,
            '--region', region, '--content-type', 'image/png', '--only-show-errors'],
          { stdio: 'inherit' },
        );
        urls.set(localPath, `https://${bucket}.s3.${region}.amazonaws.com/${key}`);
      } catch (err) {
        console.warn(`[github] s3 upload failed for ${name}: ${err.message}`);
      }
    }
    return urls;
  }

  return {
    name: 'github',
    prTerm: 'PR',

    context() {
      const refName = env.GITHUB_REF_NAME;
      return {
        branch: env.GITHUB_HEAD_REF || refName || null,
        prNumber: resolvePrNumber(),
        commitSha: (env.GITHUB_SHA || '').slice(0, 7) || null,
        runUrl:
          env.GITHUB_RUN_ID && repo ? `${SERVER}/${repo}/actions/runs/${env.GITHUB_RUN_ID}` : null,
        defaultBranch: cfg.defaultBranch,
        isDefaultBranch: refName === cfg.defaultBranch,
      };
    },

    async downloadBaseline() {
      const release = await getRelease();
      if (!release) return null;
      const asset = (release.assets || []).find((a) => a.name === BASELINE_ASSET);
      if (!asset) return null;
      const res = await gh(`/repos/${repo}/releases/assets/${asset.id}`, {
        headers: { Accept: 'application/octet-stream' },
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`baseline download failed: ${res.status} ${await res.text()}`);
      return Buffer.from(await res.arrayBuffer());
    },

    async uploadBaseline(buffer) {
      const release = await ensureRelease();
      // Remove any existing asset of the same name (assets are immutable).
      const stale = (release.assets || []).find((a) => a.name === BASELINE_ASSET);
      if (stale) {
        const del = await gh(`/repos/${repo}/releases/assets/${stale.id}`, { method: 'DELETE' });
        if (!del.ok && del.status !== 404) {
          throw new Error(`delete stale asset failed: ${del.status} ${await del.text()}`);
        }
      }
      const uploadBase = release.upload_url.split('{')[0];
      const res = await gh(`${uploadBase}?name=${encodeURIComponent(BASELINE_ASSET)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/gzip' },
        body: buffer,
      });
      if (!res.ok) throw new Error(`baseline upload failed: ${res.status} ${await res.text()}`);
      return true;
    },

    async findOpenPr(branch) {
      const owner = repo.split('/')[0];
      const res = await gh(
        `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`,
      );
      if (!res.ok) throw new Error(`PR lookup failed: ${res.status} ${await res.text()}`);
      const list = await json(res);
      return list.length ? { number: list[0].number } : null;
    },

    // Publish PNGs and return localPath -> URL. With imageHost:'s3', upload to a
    // public bucket; otherwise commit all PNGs in ONE commit to the data branch
    // (raw URL — renders inline for public repos).
    async publishImages(files, { prNumber } = {}) {
      const ctx = this.context();
      const scope = scopeFor({ branch: ctx.branch, prNumber: prNumber || ctx.prNumber });
      const sha = ctx.commitSha || 'run';

      if (imageHost && imageHost.type === 's3') {
        return publishImagesS3(files, scope, sha);
      }

      const dir = `${scope}/${sha}`;
      const urls = new Map();

      const entries = [];
      for (const { localPath, name } of files) {
        const sha = await createBlob(fs.readFileSync(localPath));
        const repoPath = `${dir}/${name}`;
        entries.push({ path: repoPath, mode: '100644', type: 'blob', sha });
        urls.set(localPath, `${rawBase}/${repoPath}`);
      }
      if (!entries.length) return urls;

      const ref = await getRef(`heads/${dataBranch}`);
      const message = `visual-regression: ${dir} (${entries.length} images)`;
      if (ref) {
        const headSha = ref.object.sha;
        const baseTree = await commitTreeSha(headSha);
        const tree = await createTree(entries, baseTree);
        const commit = await createCommit(message, tree, [headSha]);
        const patch = await gh(`/repos/${repo}/git/refs/heads/${dataBranch}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sha: commit, force: false }),
        });
        if (!patch.ok) throw new Error(`update ref failed: ${patch.status} ${await patch.text()}`);
      } else {
        // Orphan first commit (no parents, no base tree).
        const tree = await createTree(entries, null);
        const commit = await createCommit(message, tree, []);
        const post = await gh(`/repos/${repo}/git/refs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ref: `refs/heads/${dataBranch}`, sha: commit }),
        });
        if (!post.ok) throw new Error(`create ref failed: ${post.status} ${await post.text()}`);
      }
      return urls;
    },

    async listComments(prNumber) {
      const res = await gh(`/repos/${repo}/issues/${prNumber}/comments?per_page=100`);
      if (!res.ok) throw new Error(`list comments failed: ${res.status} ${await res.text()}`);
      return json(res);
    },

    async createComment(prNumber, body) {
      const res = await gh(`/repos/${repo}/issues/${prNumber}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      if (!res.ok) throw new Error(`create comment failed: ${res.status} ${await res.text()}`);
      return json(res);
    },

    async updateComment(prNumber, commentId, body) {
      const res = await gh(`/repos/${repo}/issues/comments/${commentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      if (!res.ok) throw new Error(`update comment failed: ${res.status} ${await res.text()}`);
      return json(res);
    },

    canComment() {
      return Boolean(token);
    },
  };
}

module.exports = { createGithubProvider, detect, scopeFor };
