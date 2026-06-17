// GitLab provider — implements the host interface on top of GitLab CI's
// environment and REST API.
//
// Two kinds of auth are used:
//   - CI_JOB_TOKEN     : built-in, sufficient for the Generic Package Registry.
//   - GITLAB_API_TOKEN : a project/group access token (scope: api), required to
//                        post MR notes and upload images (the job token can't).

const fs = require('fs');

function detect(env = process.env) {
  return Boolean(env.GITLAB_CI || env.CI_API_V4_URL);
}

function createGitlabProvider(cfg, env = process.env) {
  const API = env.CI_API_V4_URL; // e.g. https://git.opreto.com/api/v4
  const PROJECT_ID = env.CI_PROJECT_ID;
  const pkg = { name: cfg.baselineName, version: 'latest', file: 'shots.tar.gz' };

  function packageUrl() {
    return `${API}/projects/${PROJECT_ID}/packages/generic/${pkg.name}/${pkg.version}/${pkg.file}`;
  }

  // Build auth headers, omitting tokens that aren't set (so we never send an
  // empty 'PRIVATE-TOKEN:' header that some instances reject).
  function authHeaders({ job = false, api = false } = {}, extra = {}) {
    const h = { ...extra };
    if (job && env.CI_JOB_TOKEN) h['JOB-TOKEN'] = env.CI_JOB_TOKEN;
    if (api && env.GITLAB_API_TOKEN) h['PRIVATE-TOKEN'] = env.GITLAB_API_TOKEN;
    return h;
  }

  // fetch with bounded exponential backoff on 429 / 5xx.
  async function fetchRetry(url, opts = {}, { tries = 4, baseMs = 800 } = {}) {
    let last;
    for (let attempt = 0; attempt < tries; attempt += 1) {
      try {
        const res = await fetch(url, opts);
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
    throw last || new Error(`request failed: ${url}`);
  }

  async function uploadImage(filePath, name, { tries = 4, baseMs = 800 } = {}) {
    const buf = fs.readFileSync(filePath);
    const url = `${API}/projects/${PROJECT_ID}/uploads`;
    let last;
    for (let attempt = 0; attempt < tries; attempt += 1) {
      const form = new FormData();
      form.append('file', new Blob([buf], { type: 'image/png' }), name);
      let res;
      try {
        res = await fetch(url, { method: 'POST', headers: authHeaders({ api: true }), body: form });
      } catch (err) {
        last = err;
        res = null;
      }
      if (res && res.ok) return res.json();
      if (res && res.status !== 429 && !(res.status >= 500 && res.status <= 599)) {
        throw new Error(`image upload failed: ${res.status} ${await res.text()}`);
      }
      last = last || new Error(res ? `${res.status} ${res.statusText}` : 'network error');
      if (attempt < tries - 1) await new Promise((r) => setTimeout(r, baseMs * 2 ** attempt));
    }
    throw last;
  }

  return {
    name: 'gitlab',
    prTerm: 'MR',

    context() {
      const branch = env.CI_COMMIT_REF_NAME;
      return {
        branch,
        prNumber: env.CI_MERGE_REQUEST_IID || null, // set only in MR pipelines
        commitSha: env.CI_COMMIT_SHORT_SHA || null,
        runUrl: env.CI_PIPELINE_URL || null,
        defaultBranch: cfg.defaultBranch,
        isDefaultBranch: branch === cfg.defaultBranch,
      };
    },

    async uploadBaseline(buffer) {
      const res = await fetchRetry(packageUrl(), {
        method: 'PUT',
        headers: authHeaders({ job: true }, { 'Content-Type': 'application/octet-stream' }),
        body: buffer,
      });
      if (!res.ok) throw new Error(`baseline upload failed: ${res.status} ${await res.text()}`);
      return true;
    },

    async downloadBaseline() {
      const res = await fetchRetry(packageUrl(), {
        headers: authHeaders({ job: true, api: true }),
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`baseline download failed: ${res.status} ${await res.text()}`);
      return Buffer.from(await res.arrayBuffer());
    },

    async findOpenPr(branch) {
      const url = `${API}/projects/${PROJECT_ID}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}`;
      const res = await fetchRetry(url, { headers: authHeaders({ api: true }) });
      if (!res.ok) throw new Error(`MR lookup failed: ${res.status} ${await res.text()}`);
      const list = await res.json();
      return list.length ? { number: list[0].iid } : null;
    },

    async publishImages(files) {
      const urls = new Map();
      for (const { localPath, name } of files) {
        try {
          const up = await uploadImage(localPath, name);
          const url = up.url || up.full_path || null;
          if (url) urls.set(localPath, url);
        } catch (err) {
          console.warn(`[gitlab] image upload failed for ${name}: ${err.message}`);
        }
      }
      return urls;
    },

    async listComments(iid) {
      const res = await fetchRetry(
        `${API}/projects/${PROJECT_ID}/merge_requests/${iid}/notes?per_page=100`,
        { headers: authHeaders({ api: true }) },
      );
      if (!res.ok) throw new Error(`list notes failed: ${res.status} ${await res.text()}`);
      return res.json();
    },

    async createComment(iid, body) {
      const res = await fetchRetry(`${API}/projects/${PROJECT_ID}/merge_requests/${iid}/notes`, {
        method: 'POST',
        headers: authHeaders({ api: true }, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ body }),
      });
      if (!res.ok) throw new Error(`create note failed: ${res.status} ${await res.text()}`);
      return res.json();
    },

    async updateComment(iid, noteId, body) {
      const res = await fetchRetry(
        `${API}/projects/${PROJECT_ID}/merge_requests/${iid}/notes/${noteId}`,
        {
          method: 'PUT',
          headers: authHeaders({ api: true }, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ body }),
        },
      );
      if (!res.ok) throw new Error(`update note failed: ${res.status} ${await res.text()}`);
      return res.json();
    },

    // Surfaced for diagnostics / the CLI's preflight checks.
    canComment() {
      return Boolean(env.GITLAB_API_TOKEN);
    },
  };
}

module.exports = { createGitlabProvider, detect };
