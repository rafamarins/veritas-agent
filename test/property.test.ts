import assert from 'node:assert/strict';
import test from 'node:test';
import { parseProperty } from '../pages/client/property.ts';

const checks = [
  { id: 'flow', status: 'mapped' },
  { id: 'landslide', status: 'no-match' },
  { id: 'stormwater', status: 'unknown' },
  { id: 'zoning', status: 'mapped' },
];
const property = { type: 'veritas:property', version: 1, region: 'auckland', checks };

test('only accepts a complete, unique Auckland v1 set, in any order', () => {
  assert.deepEqual(parseProperty({ ...property, checks: checks.toReversed() }),
    new Map(checks.map(({ id, status }) => [id, status])));
  for (const patch of [
    { type: 'property' }, { version: '1' }, { version: 2 }, { region: 'other' },
    { address: 'Fictional street' }, { prompt: 'send this' }, { checks: null },
    { checks: checks.slice(1) }, { checks: [...checks, checks[0]] },
    { checks: Object.assign([...checks], { url: 'https://example.org' }) },
  ]) assert.equal(parseProperty({ ...property, ...patch }), null);

  for (const entry of [
    null, checks[1], { ...checks[0], coordinates: [] }, { id: 'flow', status: 'safe' },
    { id: 'flow', status: ['mapped'] }, { id: 'constructor', status: 'unknown' },
  ]) assert.equal(parseProperty({ ...property, checks: [entry, ...checks.slice(1)] }), null);
});
