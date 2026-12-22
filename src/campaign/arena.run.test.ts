// Joukkojen tasapaino areenalla: ajetaan vain komennolla `npm run sim:arena`.
import { test } from 'vitest';
import { matrix } from './arena';
import { BUILDINGS, type UnitType } from './rules';

test.runIf(!!process.env.SIM_ARENA)('areena', () => {
  const list = Object.values(BUILDINGS).flatMap((b) => (b.units ?? []).flat());
  const types = (process.env.SIM_UNITS?.split(',') as UnitType[] | undefined) ?? list, rounds = Number(process.env.SIM_ROUNDS ?? 6);
  for (const mode of (process.env.SIM_ARENA === '1' ? ['cost', 'count'] : [process.env.SIM_ARENA]) as ('cost' | 'count')[]) console.log(matrix(types, mode, rounds));
}, 1_200_000);
