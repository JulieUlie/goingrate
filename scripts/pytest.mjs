// Runs pytest in backend/ with the backend's own venv, on Windows (.venv\Scripts) and Linux/macOS (.venv/bin).
// Usage: npm run test:py [-- extra pytest args]
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const backend = join(dirname(fileURLToPath(import.meta.url)), '..', 'backend');
const python = [join(backend, '.venv', 'Scripts', 'python.exe'), join(backend, '.venv', 'bin', 'python')].find(existsSync);

if (!python) {
  console.error('No backend/.venv found. Create it first (from backend/):\n'
    + '  python -m venv .venv\n'
    + '  then install: fastapi uvicorn pytest numpy httpx (with .venv\'s pip)');
  process.exit(1);
}

const r = spawnSync(python, ['-m', 'pytest', '-q', ...process.argv.slice(2)], { cwd: backend, stdio: 'inherit' });
if (r.error) {
  console.error(`Could not start ${python}: ${r.error.message}\nThe venv may point at a Python that is gone; delete backend/.venv and create it again.`);
  process.exit(1);
}
process.exit(r.status ?? 1);
