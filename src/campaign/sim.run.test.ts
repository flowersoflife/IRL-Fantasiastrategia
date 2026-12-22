// Tasapainosimulaatio: ajetaan vain komennolla `npm run sim` (SIM=1). Tavalliset testit ohittavat tämän.
import { test } from 'vitest';
import { BOT_STYLE_IDS, type BotStyle } from './ai';
import { RACE_IDS, type RaceId } from './rules';
import type { GoalId, GoalLength } from './victory';
import { MAP_KINDS, runMatch, seeded, summarize, type SimResult } from './sim';

const enabled = !!process.env.SIM;
test.runIf(enabled)('bottiottelut', async () => {
  // SIM_MERGE: ei pelata, vaan lasketaan rinnakkaisten ajojen tulokset yhteen.
  if (process.env.SIM_MERGE) {
    const { readFileSync } = await import('node:fs');
    console.log('\n' + summarize(process.env.SIM_MERGE.split(',').flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as SimResult[])));
    return;
  }
  const games = Number(process.env.SIM_GAMES ?? 30), mode = process.env.SIM_MODE ?? 'styles', results: SimResult[] = [];
  // SIM_FROM: aloituskohta, jotta ottelut voi jakaa rinnakkaisiin ajoihin. SIM_RELAY=0: käskyt perille heti. SIM_PLACES: fantasiarakennuksia.
  // SIM_GOAL: voittotapa (conquest|obelisk|crown|points), SIM_LENGTH: short|normal|long.
  const from = Number(process.env.SIM_FROM ?? 0), relay = process.env.SIM_RELAY !== '0';
  for (let k = 0; k < games; k++) {
    const seed = 1000 + from + k;
    let factions: { race: RaceId; style: BotStyle; castle?: number }[];
    if (mode === 'races') factions = RACE_IDS.map((race) => ({ race, style: 'balanced' as BotStyle }));
    // Kannattaako pidemmälle rakentaminen: sama tyyli, linna enintään tasolle 1, 2 tai 3 (rodut ja paikat kiertävät).
    else if (mode === 'tiers') factions = [0, 1, 2].map((i) => ({ race: RACE_IDS[(i + Math.floor((from + k) / 3)) % 3], style: (process.env.SIM_STYLES ?? 'balanced') as BotStyle, castle: 1 + ((i + from + k) % 3) }));
    // Loputtomat aallot: yksi botti kerrallaan, tyylit, rodut ja kartat kiertävät.
    else if (mode === 'waves') factions = [{ race: RACE_IDS[(from + k) % 3], style: BOT_STYLE_IDS[Math.floor((from + k) / 3) % BOT_STYLE_IDS.length] }];
    else if (mode === 'fixed') factions = (process.env.SIM_STYLES ?? 'balanced,balanced,balanced').split(',').map((s, i) => ({ race: RACE_IDS[i % 3], style: s as BotStyle }));
    else {
      const r = seeded(seed * 31), pick = BOT_STYLE_IDS.map((x) => [r(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]).slice(0, 3);
      factions = pick.map((style, i) => ({ race: RACE_IDS[(i + from + k) % 3], style }));
    }
    const r = runMatch({ seed, waves: mode === 'waves', map: MAP_KINDS[(from + k) % MAP_KINDS.length], factions, relay, goal: process.env.SIM_GOAL as GoalId | undefined, length: process.env.SIM_LENGTH as GoalLength | undefined, places: Number(process.env.SIM_PLACES ?? 0), maxTime: Number(process.env.SIM_MAX ?? 2400) });
    results.push(r);
    console.log(`#${from + k} ${r.map.padEnd(6)} ${Math.round(r.time / 60)} min ${r.reason.padEnd(8)} ${r.wave ? `aalto ${r.wave} ` : ''}` + r.factions.map((f) => `${f.place}.${f.style}/${f.race} k${f.kills} L${f.level} v${f.villages} a${f.army}`).join(' | ') + ` (${r.ms} ms)`);
  }
  // SIM_JSON: tulokset tiedostoon, jotta rinnakkaiset ajot voi laskea yhteen (tools/sim.mjs).
  if (process.env.SIM_JSON) (await import('node:fs')).writeFileSync(process.env.SIM_JSON, JSON.stringify(results));
  console.log('\n' + summarize(results));
}, 3_600_000);
