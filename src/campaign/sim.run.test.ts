// Tasapainosimulaatio: ajetaan vain komennolla `npm run sim` (SIM=1). Tavalliset testit ohittavat tämän.
import { test } from 'vitest';
import { BOT_STYLE_IDS, type BotStyle } from './ai';
import { RACE_IDS, type RaceId } from './rules';
import { MAP_KINDS, runMatch, seeded, summarize, type SimResult } from './sim';

const enabled = !!process.env.SIM;
test.runIf(enabled)('bottiottelut', () => {
  const games = Number(process.env.SIM_GAMES ?? 30), mode = process.env.SIM_MODE ?? 'styles', results: SimResult[] = [];
  // SIM_FROM: aloituskohta, jotta ottelut voi jakaa rinnakkaisiin ajoihin. SIM_RELAY=0: käskyt perille heti. SIM_PLACES: fantasiarakennuksia.
  const from = Number(process.env.SIM_FROM ?? 0), relay = process.env.SIM_RELAY !== '0';
  for (let k = 0; k < games; k++) {
    const seed = 1000 + from + k;
    let factions: { race: RaceId; style: BotStyle }[];
    if (mode === 'races') factions = RACE_IDS.map((race) => ({ race, style: 'balanced' as BotStyle }));
    else if (mode === 'fixed') factions = (process.env.SIM_STYLES ?? 'balanced,balanced,balanced').split(',').map((s, i) => ({ race: RACE_IDS[i % 3], style: s as BotStyle }));
    else {
      const r = seeded(seed * 31), pick = BOT_STYLE_IDS.map((x) => [r(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]).slice(0, 3);
      factions = pick.map((style, i) => ({ race: RACE_IDS[(i + from + k) % 3], style }));
    }
    const r = runMatch({ seed, map: MAP_KINDS[(from + k) % MAP_KINDS.length], factions, relay, places: Number(process.env.SIM_PLACES ?? 0), maxTime: Number(process.env.SIM_MAX ?? 2400) });
    results.push(r);
    console.log(`#${from + k} ${r.map.padEnd(6)} ${Math.round(r.time / 60)} min ${r.reason.padEnd(8)} ` + r.factions.map((f) => `${f.place}.${f.style}/${f.race} k${f.kills} L${f.level} v${f.villages} a${f.army}`).join(' | ') + ` (${r.ms} ms)`);
  }
  console.log('\n' + summarize(results));
}, 3_600_000);
