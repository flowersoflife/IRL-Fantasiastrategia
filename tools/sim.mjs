// Iso mittaus: jakaa bottiottelut kaikille ytimille ja laskee tulokset yhteen.
// Käyttö: node tools/sim.mjs [otteluita=120] [tapa=styles|tiers|races|fixed|waves] [ensimmäinen=0]   (muut SIM_-muuttujat kuten npm run sim)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';

const [games = 120, mode = 'styles', first = 0] = process.argv.slice(2), n = Math.min(Number(games), availableParallelism());
const dir = mkdtempSync(join(tmpdir(), 'sim-')), files = Array.from({ length: n }, (_, i) => join(dir, `${i}.json`));
const run = (env, show) => new Promise((ok, fail) => {
  const p = spawn('npx', ['vitest', 'run', 'src/campaign/sim.run.test.ts', '--silent=false'], { env: { ...process.env, SIM: '1', ...env }, stdio: ['ignore', show ? 'inherit' : 'ignore', 'inherit'] });
  p.on('exit', (code) => (code ? fail(new Error(`vitest ${code}`)) : ok()));
});
const cut = (i) => Math.round((Number(games) * i) / n);
await Promise.all(files.map((f, i) => run({ SIM_MODE: mode, SIM_GAMES: String(cut(i + 1) - cut(i)), SIM_FROM: String(Number(first) + cut(i)), SIM_JSON: f })));
await run({ SIM_MERGE: files.join(',') }, true);
rmSync(dir, { recursive: true });
