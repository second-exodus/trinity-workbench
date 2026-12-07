'use strict';

const fs = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');

// the failure counters of feedback-loop.js: <project>/.trinity/failure-counts.json (gitignored)
function feedbackState(root) {
  const file = path.join(root, '.trinity', 'failure-counts.json');
  return {
    load() {
      if (!fs.existsSync(file)) return { counts: {}, lastRunAt: null };
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    },
    save(state) {
      mkdirp(path.dirname(file));
      fs.writeFileSync(file, JSON.stringify(state, null, 2), 'utf8');
    },
    reset() {
      fs.rmSync(file, { force: true });
    },
  };
}

module.exports = { feedbackState };
