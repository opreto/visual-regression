// tar.gz helpers via the system `tar` (present in the Playwright CI image and
// on dev machines) — avoids pulling in a tar npm dependency.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Create a gzipped tar of `dir` (its contents, rooted at the dir name) at outFile.
function tarDir(dir, outFile) {
  const parent = path.dirname(path.resolve(dir));
  const base = path.basename(path.resolve(dir));
  execFileSync('tar', ['-czf', outFile, '-C', parent, base], { stdio: 'inherit' });
  return fs.readFileSync(outFile);
}

// Create a gzipped tar of several entries (relative to cwd) at outFile.
function tarEntries(cwd, entries, outFile) {
  execFileSync('tar', ['-czf', outFile, '-C', cwd, ...entries], { stdio: 'inherit' });
  return fs.readFileSync(outFile);
}

// Extract a gzipped tar buffer into destDir (created if missing).
function untarBuffer(buffer, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const tmp = path.join(destDir, '.incoming.tar.gz');
  fs.writeFileSync(tmp, buffer);
  execFileSync('tar', ['-xzf', tmp, '-C', destDir], { stdio: 'inherit' });
  fs.unlinkSync(tmp);
}

module.exports = { tarDir, tarEntries, untarBuffer };
