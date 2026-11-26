import { readFileSync } from 'node:fs';
import { calculateOfficialCoverage } from '../src/official-coverage.ts';
import type { OfficialPopulation } from '../src/official-types.ts';

const [observationsPath] = process.argv.slice(2);
if (!observationsPath) throw new Error('Usage: node scripts/official-coverage-2022.ts <observations.json>');
const observations: unknown = JSON.parse(readFileSync(observationsPath, 'utf8'));
if (!Array.isArray(observations)) throw new Error('Expected a JSON array of observations');
const population: OfficialPopulation = JSON.parse(
  readFileSync(new URL('../data/official-2022.json', import.meta.url), 'utf8'),
);
console.log(JSON.stringify(calculateOfficialCoverage(population, observations), null, 2));
