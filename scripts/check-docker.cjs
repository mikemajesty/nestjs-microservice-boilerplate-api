const { execFileSync } = require('node:child_process');
const { bold } = require('colorette');

try {
  execFileSync('docker', ['info'], { stdio: 'ignore' });
} catch {
  console.error(`
    Error: ${bold('Docker')} is not ${bold('running')} or accessible.
    End-to-end and integration tests require ${bold('Docker')} to be active.
    Please start ${bold('Docker')} and run the tests again.
  `);
  process.exit(1);
}
