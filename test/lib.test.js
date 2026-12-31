import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, dayNumber, daysOfMonth, fileName, formatLength, parseFileName, zip } from '../lib.js';

test('Tage zählen ab dem 1. Januar 2027', () => {
  assert.equal(dayNumber('2026-12-31'), 0);
  assert.equal(dayNumber('2027-01-13'), 13);
  assert.equal(dayNumber('2027-12-31'), 365);
  assert.equal(Array.from({ length: 12 }, (_, i) => daysOfMonth(i + 1)).flat().length, 365);
});
test('Filmlänge', () => {
  assert.equal(formatLength(130), '2:10');
  assert.equal(formatLength(3650), '1:00:50');
});
test('Dateinamen überstehen Sichern und Zurückholen', () => {
  const clip = { day: '2027-01-13', type: 'video/mp4', start: 4.2 };
  assert.deepEqual(parseFileName(fileName(clip)), { day: '2027-01-13', start: 4.2 });
  for (const bad of ['2027-02-30.mp4', '2025-01-01.mp4', 'ferien.mp4']) assert.equal(parseFileName(bad), null);
});
test('ZIP', async () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const out = await zip([{ name: 'a.mp4', blob: new Blob(['abc']) }, { name: 'b.mp4', blob: new Blob(['de']) }]);
  assert.equal(out.size, 2 * (30 + 46 + 10) + 5 + 22);
});
