// Stops an environment left behind by start.mjs (for example after a closed terminal).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { STATE_FILE, removeOwnTempDir } from './start.mjs';

function kill(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(pid);
    } catch {
      // Already gone.
    }
  }
}

if (!existsSync(STATE_FILE)) {
  console.log('No local integration environment is recorded.');
} else {
  const state = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  // Only the PIDs recorded by start.mjs are touched, never processes found by name.
  for (const pid of [state.apiPid, state.postmasterPid, state.launcherPid]) kill(pid);
  await new Promise((r) => setTimeout(r, 1500));
  removeOwnTempDir(state.rootDir);
  rmSync(STATE_FILE, { force: true });
  console.log('Local integration environment stopped and its temporary files removed.');
}
