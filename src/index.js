// Programmatic entry point. Most consumers use the `visual-regression` CLI, but
// the pieces are exported for embedding or testing.

module.exports = {
  loadConfig: require('./config').loadConfig,
  selectProvider: require('./providers').selectProvider,
  links: require('./core/links'),
  screenshot: require('./core/screenshot'),
  compare: require('./core/compare'),
  baseline: require('./core/baseline'),
  enforce: require('./core/enforce'),
  report: require('./core/report'),
  pages: require('./core/pages'),
  inventory: require('./core/inventory'),
  server: require('./core/server'),
};
