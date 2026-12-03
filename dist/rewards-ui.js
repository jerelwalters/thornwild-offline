import { formatCoins, POWER_DEFINITIONS, MAX_COPPER, MAX_XP } from './progression.js?v=0.5.1-rewards';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
const rounded = value => Math.round(value * 1e8) / 1e8;
const copy = value => structuredClone(value);
const weaponNames = { sword: 'Sword', hammer: 'Hammer', bow: 'Bow', staff: 'Staff' };

function itemDescriptor(item) {
  if (!record(item) || typeof item.id !== 'string' || !item.id.length || item.id.length > 80
    || !Number.isInteger(item.level) || item.level < 1 || item.level > 150) return null;
  const base = { id: item.id, kind: item.kind, level: item.level };
  if (item.kind === 'power') return Object.hasOwn(POWER_DEFINITIONS, item.powerId) ? { ...base, powerId: item.powerId } : null;
  if (!['weapon', 'armor'].includes(item.kind) || item.kind === 'weapon' && !Object.hasOwn(weaponNames, item.family)) return null;
  return { ...base, ...(item.kind === 'weapon' ? { family: item.family } : {}), materialTier: item.materialTier,
    rarity: item.rarity, sockets: Array.isArray(item.sockets) ? [...item.sockets] : [] };
}

/** Call only around an authoritative simulation step/action. This is not a
 * generic profile observer: purchases, salvage, restore and new-run setup must
 * never be passed here as earned rewards. Engine profiles are immutable. */
export function summarizeStepRewards(before, after) {
  if (before === after || !record(before) || !record(after) || !record(before.wallet) || !record(after.wallet)
    || !Number.isSafeInteger(before.wallet.copper) || !Number.isSafeInteger(after.wallet.copper)
    || !finite(before.wallet.copper, MAX_COPPER) || !finite(after.wallet.copper, MAX_COPPER)
    || !finite(before.characterXP, MAX_XP) || !finite(after.characterXP, MAX_XP)
    || !Array.isArray(before.inventory) || !Array.isArray(after.inventory)) return null;
  const copper = Math.max(0, after.wallet.copper - before.wallet.copper);
  const characterXP = rounded(Math.max(0, after.characterXP - before.characterXP));
  const known = new Set(before.inventory.map(item => item?.id)), items = [];
  for (const item of after.inventory) {
    if (known.has(item?.id)) continue;
    known.add(item?.id);
    const descriptor = itemDescriptor(item);
    if (descriptor) items.push(descriptor);
  }
  return copper || characterXP || items.length ? { copper, characterXP, items, itemCount: items.length } : null;
}

function itemName(item) {
  if (item.kind === 'power') return POWER_DEFINITIONS[item.powerId]?.name || 'Sigil';
  return item.kind === 'armor' ? 'Armor' : weaponNames[item.family] || 'Weapon';
}

/** Fixed item labels keep text bounded regardless of inventory size or names. */
export function formatRewardEntry(entry) {
  if (!record(entry)) return '';
  const parts = [];
  if (Number.isSafeInteger(entry.copper) && entry.copper > 0 && entry.copper <= MAX_COPPER) parts.push('+' + formatCoins(entry.copper).label);
  const items = Array.isArray(entry.items) ? entry.items.slice(0, 2).map(itemDescriptor).filter(Boolean) : [];
  for (const item of items) parts.push(`${itemName(item)} Lv${item.level}`);
  const extra = Number.isInteger(entry.itemCount) ? Math.max(0, Math.min(120, entry.itemCount) - items.length) : 0;
  if (extra) parts.push(`+${extra} more`);
  if (finite(entry.characterXP, MAX_XP) && entry.characterXP > 0) parts.push(`+${rounded(entry.characterXP)} XP`);
  return parts.join(' · ');
}

/** World-time-only cache. No clocks, DOM, RNG, engine or storage mutations. */
export function createRewardFeed({ maxEntries = 3, lifetime = 3.5, mergeWindow = .6, maxShownItems = 2 } = {}) {
  const bounded = (value, fallback, min, max) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
  const count = Math.floor(bounded(maxEntries, 3, 1, 3)), shown = Math.floor(bounded(maxShownItems, 2, 1, 2));
  const duration = bounded(lifetime, 3.5, .1, 10), window = bounded(mergeWindow, .6, 0, duration);
  let rows = [], lastTime = null, nextId = 1;
  function advance(time) {
    if (!Number.isFinite(time) || time < 0) return false;
    if (lastTime !== null && time < lastTime) rows = [];
    lastTime = time;
    rows = rows.filter(row => row.expiresAt > time);
    return true;
  }
  return {
    record(before, after, worldTime) {
      if (!advance(worldTime)) return false;
      const summary = summarizeStepRewards(before, after);
      if (!summary) return false;
      const previous = rows.at(-1);
      // The burst window is measured from creation, so repeated rewards cannot
      // keep one row coalescing indefinitely. Totals stay valid for formatting.
      if (previous && worldTime - previous.createdAt <= window
        && previous.copper + summary.copper <= MAX_COPPER && previous.characterXP + summary.characterXP <= MAX_XP
        && previous.itemCount + summary.itemCount <= 120) {
        previous.copper += summary.copper;
        previous.characterXP = rounded(previous.characterXP + summary.characterXP);
        previous.items = [...previous.items, ...summary.items].slice(0, shown);
        previous.itemCount += summary.itemCount;
        previous.updatedAt = worldTime;
        previous.expiresAt = worldTime + duration;
      } else {
        rows.push({ id: nextId++, ...summary, items: summary.items.slice(0, shown),
          createdAt: worldTime, updatedAt: worldTime, expiresAt: worldTime + duration });
        rows = rows.slice(-count);
      }
      return true;
    },
    entries(worldTime) { return advance(worldTime) ? copy(rows) : []; },
    clear() { rows = []; lastTime = null; },
  };
}
