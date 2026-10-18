// Pulls the latest build's signed log URL from the EAS CLI and downloads it
// with node, avoiding the URL-encoding corruption PowerShell's Invoke-WebRequest
// causes on these long signed URLs.
const { execFileSync } = require('node:child_process');

async function main() {
  const out = execFileSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['eas-cli', 'build:view', '--json', '--non-interactive'],
    { encoding: 'utf8', maxBuffer: 1024 * 1024 * 20, cwd: process.cwd() },
  );

  const builds = JSON.parse(out.slice(out.indexOf('[')));
  const build = builds[0];
  if (!build) throw new Error('no builds returned');

  console.log(`build=${build.id} status=${build.status} error=${JSON.stringify(build.error)}`);

  for (const file of build.logFiles || []) {
    const res = await fetch(file.text);
    if (!res.ok) {
      console.log(`log fetch failed: HTTP ${res.status}`);
      continue;
    }
    const content = await res.text();
    const lines = content.split('\n');
    const hits = lines.filter((l) =>
      /ERR!|error|ERESOLVE|ENOTFOUND|ETIMEDOUT|EACCES|out of memory|heap|Killed|ENOENT|exited with/i.test(
        l,
      ),
    );
    console.log('\n===== errors =====');
    console.log(hits.slice(-80).join('\n'));
    console.log('\n===== tail =====');
    console.log(lines.slice(-70).join('\n'));
  }
}

main().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
