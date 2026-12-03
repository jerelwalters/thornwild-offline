export const SAVE_KEY = 'thornwild.expanded.save.v2';
export const LEGACY_SAVE_KEY = 'thornwild.expanded.save';

const MAX_SAVE_CHARS = 500000;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isTimestamp = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;
const result = (status, save = null) => ({ status, save });

function decode(raw, version) {
  if (typeof raw !== 'string' || raw.length > MAX_SAVE_CHARS) return result('invalid');
  let save;
  try { save = JSON.parse(raw); } catch { return result('invalid'); }
  if (!isRecord(save) || !Object.hasOwn(save, 'version')) return result('invalid');
  // A future envelope may have a different shape. Preserve it without trying to
  // reinterpret its engine payload or replacing it with a fresh expedition.
  if (save.version !== version) return result('incompatible');
  if (!isTimestamp(save.savedAt)) return result('invalid');
  // An explicit empty current record blocks the read-only legacy fallback.
  // Removing the current key would otherwise resurrect the old expedition.
  if (version === 2 && save.empty === true) return Object.hasOwn(save, 'engine') ? result('invalid') : result('empty');
  if (!isRecord(save.engine) || !Object.hasOwn(save.engine, 'version')) return result('invalid');
  if (save.engine.version !== version) return result('incompatible');
  return result('available', save);
}

/** Storage is injected and accessed lazily so blocked browser storage is optional. */
export function createSaveStore(getStorage = () => globalThis.localStorage, now = () => Date.now()) {
  function persist(engine, empty = false) {
    try {
      if (!empty && (!isRecord(engine) || engine.version !== 2)) return { status: 'unavailable' };
      const savedAt = now();
      if (!isTimestamp(savedAt)) return { status: 'unavailable' };
      const raw = JSON.stringify(empty ? { version: 2, savedAt, empty: true } : { version: 2, savedAt, engine });
      // Validate the serialized shape too: custom toJSON or inherited fields
      // must not turn an apparently valid input into an unreadable record.
      if (decode(raw, 2).status !== (empty ? 'empty' : 'available')) return { status: 'unavailable' };
      getStorage().setItem(SAVE_KEY, raw);
      return { status: 'saved', savedAt };
    } catch {
      return { status: 'unavailable' };
    }
  }
  return {
    read() {
      try {
        const storage = getStorage(), raw = storage.getItem(SAVE_KEY);
        if (raw !== null) return decode(raw, 2);
        const legacy = storage.getItem(LEGACY_SAVE_KEY);
        if (legacy === null) return result('empty');
        const loaded = decode(legacy, 1);
        return loaded.status === 'available' ? { ...loaded, legacy: true, needsMigration: true } : loaded;
      } catch { return result('unavailable'); }
    },
    write(engineRecord) {
      return persist(engineRecord);
    },
    clear() {
      return persist(null, true);
    },
  };
}
