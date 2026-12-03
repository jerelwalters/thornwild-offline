import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaveStore, SAVE_KEY, LEGACY_SAVE_KEY } from '../dist/persistence.js';

const TIME = 1793494800123;
const record = () => ({ version: 2, player: { weapon: 'bow', weaponXP: { bow: 20 } } });
const envelope = (engine = record()) => ({ version: 2, savedAt: TIME, engine });
const legacyEnvelope = () => ({ version: 1, savedAt: TIME - 1, engine: { version: 1, legacy: true } });

function memoryStorage(raw = null) {
  const entries = new Map(raw === null ? [] : [[SAVE_KEY, raw]]), writes = [];
  return {
    writes, entries,
    getItem(key) { return entries.get(key) ?? null; },
    setItem(key, value) { writes.push([key, value]); entries.set(key, value); },
  };
}

test('an absent save is empty and constructing the store does not touch storage or the clock', () => {
  const storage = memoryStorage(); let reads = 0;
  const store = createSaveStore(() => { reads++; return storage; }, () => assert.fail('Reading must not advance the clock'));
  assert.equal(reads, 0); assert.deepEqual(store.read(), { status: 'empty', save: null });
  assert.equal(reads, 1); assert.equal(storage.writes.length, 0);
  assert.equal(SAVE_KEY, 'thornwild.expanded.save.v2');
  assert.equal(LEGACY_SAVE_KEY, 'thornwild.expanded.save');
});

test('a valid engine record round-trips in one versioned timestamped write without data aliasing', () => {
  const storage = memoryStorage(), engine = record(); let clockCalls = 0;
  const store = createSaveStore(() => storage, () => { clockCalls++; return TIME; });
  assert.deepEqual(store.write(engine), { status: 'saved', savedAt: TIME });
  assert.equal(clockCalls, 1); assert.equal(storage.writes.length, 1);
  assert.equal(storage.writes[0][0], SAVE_KEY);
  assert.deepEqual(JSON.parse(storage.getItem(SAVE_KEY)), envelope(engine));
  const loaded = store.read(); assert.equal(loaded.status, 'available'); assert.deepEqual(loaded.save, envelope(engine));
  engine.player.weaponXP.bow = 200; loaded.save.engine.player.weaponXP.bow = 50;
  assert.equal(store.read().save.engine.player.weaponXP.bow, 20, 'Returned and input objects cannot mutate stored bytes');
  assert.equal(storage.writes.length, 1, 'Reads never rewrite or migrate the record silently');
  for (const boundary of [0, 8640000000000000]) {
    const boundaryStorage = memoryStorage(), boundaryStore = createSaveStore(() => boundaryStorage, () => boundary);
    assert.deepEqual(boundaryStore.write(record()), { status: 'saved', savedAt: boundary });
    assert.equal(boundaryStore.read().save.savedAt, boundary);
    assert.ok(Number.isFinite(new Date(boundary).getTime()), 'Accepted timestamp endpoints remain valid dates');
  }
});

test('unsupported envelope or engine versions remain incompatible and preserve their original bytes', () => {
  const variants = [
    { version: 0 }, { version: 1 }, { version: 3 }, { version: 'future' },
    ...[0, 1, 3, 'future'].map((version) => envelope({ version })),
  ];
  for (const value of variants) {
    const raw = JSON.stringify(value), storage = memoryStorage(raw), store = createSaveStore(() => storage);
    assert.deepEqual(store.read(), { status: 'incompatible', save: null });
    assert.equal(storage.getItem(SAVE_KEY), raw); assert.equal(storage.writes.length, 0);
  }
});

test('malformed JSON and invalid current-envelope shapes are rejected without removing bytes', () => {
  const invalid = ['{', 'null', '[]', 'true', '"save"', '{}',
    JSON.stringify({ version: 2 }),
    ...[1.5, -1, Number.MAX_SAFE_INTEGER + 1, 8640000000000001].map((savedAt) => JSON.stringify({ version: 2, savedAt, engine: record() })),
    '{"version":2,"savedAt":1e309,"engine":{"version":2}}',
    JSON.stringify({ version: 2, savedAt: TIME, empty: true, engine: record() }),
    JSON.stringify({ version: 2, savedAt: TIME, empty: false }),
    ...[null, [], 'engine', {}].map((engine) => JSON.stringify(envelope(engine))),
  ];
  for (const raw of invalid) {
    const storage = memoryStorage(raw), store = createSaveStore(() => storage);
    assert.deepEqual(store.read(), { status: 'invalid', save: null });
    assert.equal(storage.getItem(SAVE_KEY), raw); assert.equal(storage.writes.length, 0);
  }
});

test('the character limit accepts its exact boundary and rejects oversized reads and writes without clobbering', () => {
  const base = JSON.stringify(envelope({ version: 2, padding: '' }));
  const boundary = JSON.stringify(envelope({ version: 2, padding: 'x'.repeat(500000 - base.length) }));
  assert.equal(boundary.length, 500000);
  const storage = memoryStorage(boundary), store = createSaveStore(() => storage, () => TIME);
  assert.equal(store.read().status, 'available');
  const oversized = boundary + ' ';
  storage.entries.set(SAVE_KEY, oversized);
  assert.deepEqual(store.read(), { status: 'invalid', save: null });
  assert.equal(storage.getItem(SAVE_KEY), oversized);
  storage.entries.set(SAVE_KEY, boundary);
  assert.deepEqual(store.write({ version: 2, padding: 'x'.repeat(500000) }), { status: 'unavailable' });
  assert.equal(storage.getItem(SAVE_KEY), boundary); assert.equal(storage.writes.length, 0);
});

test('invalid, incompatible and unserializable engine writes leave the previous usable save untouched', () => {
  const old = JSON.stringify(envelope()), storage = memoryStorage(old), store = createSaveStore(() => storage, () => TIME);
  const cyclic = { version: 2 }; cyclic.self = cyclic;
  const inherited = Object.create({ version: 2 });
  const throwingVersion = Object.defineProperty({}, 'version', { get() { throw new Error('invalid record getter'); } });
  const invalid = [null, [], 'engine', {}, { version: 1 }, { version: 3 }, cyclic, { version: 2, value: 1n },
    { version: 2, toJSON() { return null; } }, { version: 2, toJSON() { return { version: 1 }; } }, inherited, throwingVersion];
  for (const engine of invalid) {
    assert.deepEqual(store.write(engine), { status: 'unavailable' });
    assert.equal(storage.getItem(SAVE_KEY), old); assert.equal(storage.writes.length, 0);
    assert.equal(store.read().status, 'available');
  }
});

test('invalid or throwing clocks cannot overwrite an existing save', () => {
  const old = JSON.stringify(envelope());
  for (const now of [() => NaN, () => Infinity, () => 1.5, () => -1, () => Number.MAX_SAFE_INTEGER + 1,
    () => 8640000000000001, () => '123', () => { throw new Error('clock'); }]) {
    const storage = memoryStorage(old), store = createSaveStore(() => storage, now);
    assert.deepEqual(store.write(record()), { status: 'unavailable' });
    assert.equal(storage.getItem(SAVE_KEY), old); assert.equal(storage.writes.length, 0);
  }
});

test('storage getter, read and quota failures are unavailable while a failed write retains the old save', () => {
  const blocked = createSaveStore(() => { throw new Error('SecurityError'); }, () => TIME);
  assert.deepEqual(blocked.read(), { status: 'unavailable', save: null });
  assert.deepEqual(blocked.write(record()), { status: 'unavailable' });
  assert.deepEqual(createSaveStore(() => null).read(), { status: 'unavailable', save: null });
  const brokenRead = createSaveStore(() => ({ getItem() { throw new Error('SecurityError'); } }));
  assert.deepEqual(brokenRead.read(), { status: 'unavailable', save: null });
  const old = JSON.stringify(envelope()), storage = memoryStorage(old); let attempts = 0;
  storage.setItem = () => { attempts++; throw new Error('QuotaExceededError'); };
  const store = createSaveStore(() => storage, () => TIME + 1);
  assert.deepEqual(store.write({ version: 2, newer: true }), { status: 'unavailable' });
  assert.equal(attempts, 1, 'Only one atomic setItem is attempted; there is no destructive pre-clear');
  assert.equal(storage.getItem(SAVE_KEY), old); assert.deepEqual(store.read(), { status: 'available', save: JSON.parse(old) });
});

test('legacy fallback is read-only, flagged for migration, and used only when the current key is absent', () => {
  const old = JSON.stringify(legacyEnvelope()), storage = memoryStorage();
  storage.entries.set(LEGACY_SAVE_KEY, old);
  const store = createSaveStore(() => storage, () => TIME);
  assert.deepEqual(store.read(), { status: 'available', save: JSON.parse(old), legacy: true, needsMigration: true });
  assert.equal(storage.entries.has(SAVE_KEY), false); assert.equal(storage.writes.length, 0);
  for (const [raw, status] of [['{corrupt', 'invalid'], [JSON.stringify({ version: 99 }), 'incompatible'], ['', 'invalid']]) {
    storage.entries.set(SAVE_KEY, raw);
    assert.deepEqual(store.read(), { status, save: null }, 'A present current record must never resurrect the old expedition');
    assert.equal(storage.getItem(SAVE_KEY), raw);
    assert.equal(storage.getItem(LEGACY_SAVE_KEY), old);
  }
  storage.entries.set(SAVE_KEY, JSON.stringify(envelope()));
  storage.getItem = (key) => {
    assert.notEqual(key, LEGACY_SAVE_KEY, 'An available current save does not even read the legacy key');
    return storage.entries.get(key) ?? null;
  };
  assert.deepEqual(store.read(), { status: 'available', save: envelope() });
  assert.equal(storage.writes.length, 0);
});

test('legacy corruption, future versions and storage errors are preserved without manufacturing migration data', () => {
  for (const [raw, status] of [['{bad', 'invalid'], [JSON.stringify({ version: 2 }), 'incompatible'],
    [JSON.stringify({ ...legacyEnvelope(), engine: { version: 99 } }), 'incompatible']]) {
    const storage = memoryStorage(); storage.entries.set(LEGACY_SAVE_KEY, raw);
    assert.deepEqual(createSaveStore(() => storage).read(), { status, save: null });
    assert.equal(storage.getItem(LEGACY_SAVE_KEY), raw); assert.equal(storage.writes.length, 0);
  }
  const store = createSaveStore(() => ({ getItem(key) { if (key === SAVE_KEY) return null; throw Error('Legacy access blocked'); } }));
  assert.deepEqual(store.read(), { status: 'unavailable', save: null });
});

test('explicit clear writes one current tombstone; fresh writes replace it without ever deleting legacy bytes', () => {
  const old = JSON.stringify(legacyEnvelope()), storage = memoryStorage(); storage.entries.set(LEGACY_SAVE_KEY, old);
  const store = createSaveStore(() => storage, () => TIME);
  assert.deepEqual(store.clear(), { status: 'saved', savedAt: TIME });
  assert.deepEqual(JSON.parse(storage.getItem(SAVE_KEY)), { version: 2, savedAt: TIME, empty: true });
  assert.deepEqual(store.read(), { status: 'empty', save: null });
  assert.equal(storage.writes.length, 1); assert.equal(storage.writes[0][0], SAVE_KEY);
  assert.equal(storage.getItem(LEGACY_SAVE_KEY), old);
  assert.deepEqual(store.write(record()), { status: 'saved', savedAt: TIME });
  assert.deepEqual(store.read(), { status: 'available', save: envelope() });
  assert.equal(storage.getItem(LEGACY_SAVE_KEY), old);
  const current = storage.getItem(SAVE_KEY); let attempts = 0;
  storage.setItem = () => { attempts++; throw Error('Quota'); };
  assert.deepEqual(store.clear(), { status: 'unavailable' });
  assert.deepEqual(store.write(record()), { status: 'unavailable' });
  assert.equal(attempts, 2); assert.equal(storage.getItem(SAVE_KEY), current); assert.equal(storage.getItem(LEGACY_SAVE_KEY), old);
});
