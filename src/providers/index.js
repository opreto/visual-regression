// Selects the CI-host provider. cfg.provider may force a choice ('gitlab' |
// 'github'); 'auto' (the default) detects from the environment.
//
// A 'none' provider is returned when no host is detected (or forced via
// provider:'none') so the local-only steps (links/shots/compare-as-first-run/
// enforce) still run without any CI env — compare just sees no baseline.

const gitlab = require('./gitlab');
const github = require('./github');

// Stand-in used for local runs: no baseline, no PR, no image hosting.
function createNoneProvider(cfg) {
  return {
    name: 'none',
    prTerm: 'PR',
    context() {
      return {
        branch: null,
        prNumber: null,
        commitSha: null,
        runUrl: null,
        defaultBranch: cfg.defaultBranch,
        isDefaultBranch: false,
      };
    },
    async downloadBaseline() {
      return null;
    },
    async uploadBaseline() {
      throw new Error('no CI provider detected — cannot publish a baseline locally');
    },
    async findOpenPr() {
      return null;
    },
    async publishImages() {
      return new Map();
    },
    async listComments() {
      return [];
    },
    async createComment() {
      throw new Error('no CI provider detected — cannot post a comment locally');
    },
    async updateComment() {
      throw new Error('no CI provider detected — cannot post a comment locally');
    },
    canComment() {
      return false;
    },
  };
}

function selectProvider(cfg, env = process.env) {
  const choice = cfg.provider || 'auto';
  if (choice === 'gitlab') return gitlab.createGitlabProvider(cfg, env);
  if (choice === 'github') return github.createGithubProvider(cfg, env);
  if (choice === 'none') return createNoneProvider(cfg);
  // auto
  if (gitlab.detect(env)) return gitlab.createGitlabProvider(cfg, env);
  if (github.detect(env)) return github.createGithubProvider(cfg, env);
  return createNoneProvider(cfg);
}

module.exports = { selectProvider, createNoneProvider };
