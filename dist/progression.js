/** DOM-free RPG model. Commands return a new validated profile or a failure;
 * callers retain the old profile unless result.ok is true. No storage, clocks,
 * network, engine RNG, or real-money purchase behavior lives here. */
export const PROFILE_VERSION = 1;
export const MAX_LEVEL = 150;
export const MAX_XP = 113240;
export const MAX_INVENTORY = 120;
export const MAX_SOCKETS = 3;
export const MAX_COPPER = 1000000000;
export const MAX_DEMO_GEMS = 1000000;
export const WEAPON_FAMILIES = Object.freeze(['sword', 'hammer', 'bow', 'staff']);

const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const clone = value => structuredClone(value);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const rounded = value => Math.round(value * 1e8) / 1e8;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const integer = (value, low = 0, high = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= low && value <= high;
const finite = (value, low = 0, high = Number.MAX_SAFE_INTEGER) => Number.isFinite(value) && value >= low && value <= high;
const family = value => WEAPON_FAMILIES.includes(value);
const identifier = value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,79}$/.test(value);
const keys = (value, expected) => record(value) && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
const fail = (reason, details = {}) => ({ ok: false, reason, ...details });

export function xpForLevel(level = 1) {
  const normalized = Number.isFinite(level) ? clamp(Math.floor(level), 1, MAX_LEVEL) : 1;
  return 5 * (normalized - 1) * (normalized + 2);
}

export function getLevelProgress(input = 0) {
  let xp = rounded(Number.isFinite(input) ? clamp(input, 0, MAX_XP) : 0), level = 1;
  for (let candidate = 2; candidate <= MAX_LEVEL; candidate++) {
    const threshold = xpForLevel(candidate);
    if (Math.abs(xp - threshold) < 1e-6) xp = threshold;
    if (xp < threshold) break;
    level = candidate;
  }
  const levelXP = xpForLevel(level), nextLevelXP = level === MAX_LEVEL ? null : xpForLevel(level + 1);
  return { xp, level, levelXP, nextLevelXP, progress: nextLevelXP === null ? 1 : (xp - levelXP) / (nextLevelXP - levelXP) };
}

export function getWeaponProgress(xp = 0) {
  const progress = getLevelProgress(xp), level = progress.level;
  // Old practice ranks0..5 become levels1..6 with exactly the same raw XP and benefit.
  const damageBonus = level <= 6 ? (level - 1) * .02 : .1 + (level - 6) / 144 * .1;
  return { ...progress, damageBonus: rounded(damageBonus) };
}

export function getCharacterProgress(xp = 0) {
  const progress = getLevelProgress(xp);
  return { ...progress, maxHpBonus: (progress.level - 1) * 2, maxStaminaBonus: Math.floor((progress.level - 1) / 5) };
}

export const POWER_DEFINITIONS = freeze({
  'keen-prism': { id: 'keen-prism', name: 'Keen Prism', kind: 'passive', slots: ['weapon'],
    description: 'Adds weapon damage to each newly committed strike.', stat: 'damageBonus', base: .04, perLevel: .0002 },
  'heart-seed': { id: 'heart-seed', name: 'Heart Seed', kind: 'passive', slots: ['armor'],
    description: 'Increases maximum health while equipped.', stat: 'maxHpBonus', base: 8, perLevel: .2 },
  'flow-knot': { id: 'flow-knot', name: 'Flow Knot', kind: 'passive', slots: ['weapon', 'armor'],
    description: 'Restores stamina faster while equipped.', stat: 'staminaRegenBonus', base: 1, perLevel: .01 },
  'ward-shell': { id: 'ward-shell', name: 'Ward Shell', kind: 'passive', slots: ['armor'],
    description: 'Adds a small amount of damage resistance.', stat: 'armorReductionBonus', base: .025, perLevel: .0001 },
  'cinder-sigil': { id: 'cinder-sigil', name: 'Cinder Sigil', kind: 'active', slots: ['weapon'],
    description: 'Select Cinder Bolt as the equipped weapon’s active spell.',
    spell: { id: 'cinder-bolt', name: 'Cinder Bolt', kind: 'orb', damageMultiplier: 1.25, speed: 420, radius: 7, splash: 30, pierce: 0, staminaCost: 18, cooldown: 5, color: '#efaa72' } },
  'storm-prism': { id: 'storm-prism', name: 'Storm Prism', kind: 'active', slots: ['weapon'],
    description: 'Select the faster piercing Storm Lance as the equipped weapon’s active spell.',
    spell: { id: 'storm-lance', name: 'Storm Lance', kind: 'wave', damageMultiplier: .95, speed: 560, radius: 6, splash: 0, pierce: 2, staminaCost: 22, cooldown: 6, color: '#a6dfef' } },
});

export const COSMETICS = freeze({
  'moss-thread': { id: 'moss-thread', name: 'Moss Thread', color: '#a9cf77' },
  'dusk-thread': { id: 'dusk-thread', name: 'Dusk Thread', color: '#bb9adf' },
});

export const DEMO_CATALOG = freeze([
  { id: 'keen-prism', kind: 'power', name: 'Keen Prism', powerId: 'keen-prism', price: { copper: 0, gems: 20 }, description: POWER_DEFINITIONS['keen-prism'].description },
  { id: 'heart-seed', kind: 'power', name: 'Heart Seed', powerId: 'heart-seed', price: { copper: 0, gems: 20 }, description: POWER_DEFINITIONS['heart-seed'].description },
  { id: 'flow-knot', kind: 'power', name: 'Flow Knot', powerId: 'flow-knot', price: { copper: 200, gems: 0 }, description: POWER_DEFINITIONS['flow-knot'].description },
  { id: 'cinder-sigil', kind: 'power', name: 'Cinder Sigil', powerId: 'cinder-sigil', price: { copper: 0, gems: 35 }, description: POWER_DEFINITIONS['cinder-sigil'].description },
  { id: 'storm-prism', kind: 'power', name: 'Storm Prism', powerId: 'storm-prism', price: { copper: 0, gems: 35 }, description: POWER_DEFINITIONS['storm-prism'].description },
  { id: 'socket-expansion', kind: 'socket', name: 'Socket Expansion', price: { copper: 0, gems: 40 }, description: 'Add one power socket to a chosen item, up to three. Item level stays unchanged.' },
  { id: 'moss-thread', kind: 'cosmetic', name: 'Moss Thread', cosmeticId: 'moss-thread', price: { copper: 0, gems: 25 }, description: 'Unlock an original moss-colored cosmetic accent.' },
  { id: 'dusk-thread', kind: 'cosmetic', name: 'Dusk Thread', cosmeticId: 'dusk-thread', price: { copper: 0, gems: 35 }, description: 'Unlock an original dusk-colored cosmetic accent.' },
]);

const RARITIES = Object.freeze(['common', 'enchanted', 'rare', 'mythic']);
const itemById = (profile, id) => profile.inventory.find(item => item.id === id);
const gear = item => item?.kind === 'weapon' || item?.kind === 'armor';
const definition = item => item?.kind === 'power' && Object.hasOwn(POWER_DEFINITIONS, item.powerId) ? POWER_DEFINITIONS[item.powerId] : null;
const validXP = value => finite(value, 0, MAX_XP);

function validItem(item) {
  if (!record(item) || !identifier(item.id) || !integer(item.level, 1, MAX_LEVEL)) return false;
  if (item.kind === 'power') return keys(item, ['id', 'kind', 'powerId', 'level']) && typeof item.powerId === 'string' && Object.hasOwn(POWER_DEFINITIONS, item.powerId);
  if (!gear(item) || !keys(item, item.kind === 'weapon'
    ? ['id', 'kind', 'family', 'level', 'materialTier', 'rarity', 'sockets']
    : ['id', 'kind', 'level', 'materialTier', 'rarity', 'sockets'])) return false;
  return (item.kind !== 'weapon' || family(item.family)) && integer(item.materialTier, 1, 5) && RARITIES.includes(item.rarity)
    && Array.isArray(item.sockets) && item.sockets.length >= 1 && item.sockets.length <= MAX_SOCKETS
    && Array.from(item.sockets).every(id => id === null || identifier(id));
}

export function isPowerCompatible(power, item) {
  const powerDefinition = definition(power);
  return !!powerDefinition && gear(item) && powerDefinition.slots.includes(item.kind)
    && (item.kind !== 'weapon' || family(item.family))
    && integer(power.level, 1, MAX_LEVEL) && integer(item.level, 1, MAX_LEVEL) && power.level <= item.level;
}

function selectedPowerIsEquipped(profile, powerId) {
  return Object.values(profile.equipped.weapons).some(id => itemById(profile, id)?.sockets.includes(powerId));
}

/** Strict stored-profile validation. Display helpers normalize input; persisted data does not. */
export function validateProfile(profile) {
  if (!keys(profile, ['version', 'characterXP', 'weaponXP', 'gatheringXP', 'wallet', 'inventory', 'equipped', 'activePowerId', 'cosmetics', 'activeCosmetic', 'nextItemId'])
    || profile.version !== PROFILE_VERSION || !validXP(profile.characterXP) || !keys(profile.weaponXP, WEAPON_FAMILIES)
    || !WEAPON_FAMILIES.every(type => validXP(profile.weaponXP[type])) || !integer(profile.gatheringXP, 0, 1000000000)
    || !keys(profile.wallet, ['copper', 'gems']) || !integer(profile.wallet.copper, 0, MAX_COPPER) || !integer(profile.wallet.gems, 0, MAX_DEMO_GEMS)
    || !Array.isArray(profile.inventory) || profile.inventory.length < 5 || profile.inventory.length > MAX_INVENTORY
    || !Array.from(profile.inventory).every(validItem) || !keys(profile.equipped, ['weapons', 'armor']) || !keys(profile.equipped.weapons, WEAPON_FAMILIES)
    || !integer(profile.nextItemId, 1, 1000000000)) return false;
  const items = new Map(profile.inventory.map(item => [item.id, item]));
  if (items.size !== profile.inventory.length) return false;
  for (const item of profile.inventory) {
    const allocated = /^item-([1-9][0-9]*)$/.exec(item.id);
    if (allocated && (!integer(Number(allocated[1]), 1) || Number(allocated[1]) >= profile.nextItemId)) return false;
  }
  if (!WEAPON_FAMILIES.every(type => {
    const item = items.get(profile.equipped.weapons[type]); return item?.kind === 'weapon' && item.family === type;
  }) || items.get(profile.equipped.armor)?.kind !== 'armor') return false;
  const socketed = new Set();
  for (const item of profile.inventory.filter(gear)) for (const id of item.sockets) {
    if (id === null) continue;
    if (socketed.has(id) || !isPowerCompatible(items.get(id), item)) return false;
    socketed.add(id);
  }
  if (profile.activePowerId !== null && (definition(items.get(profile.activePowerId))?.kind !== 'active' || !selectedPowerIsEquipped(profile, profile.activePowerId))) return false;
  return Array.isArray(profile.cosmetics) && profile.cosmetics.length <= Object.keys(COSMETICS).length
    && Array.from(profile.cosmetics).every(id => typeof id === 'string' && Object.hasOwn(COSMETICS, id))
    && new Set(profile.cosmetics).size === profile.cosmetics.length
    && (profile.activeCosmetic === null || profile.cosmetics.includes(profile.activeCosmetic));
}

export function createProfile() {
  const inventory = WEAPON_FAMILIES.map(type => ({ id: `starter-${type}`, kind: 'weapon', family: type,
    level: 1, materialTier: 1, rarity: 'common', sockets: [null] }));
  inventory.push({ id: 'starter-armor', kind: 'armor', level: 1, materialTier: 1, rarity: 'common', sockets: [null] });
  return { version: PROFILE_VERSION, characterXP: 0, weaponXP: Object.fromEntries(WEAPON_FAMILIES.map(type => [type, 0])),
    gatheringXP: 0, wallet: { copper: 0, gems: 100 }, inventory,
    equipped: { weapons: Object.fromEntries(WEAPON_FAMILIES.map(type => [type, `starter-${type}`])), armor: 'starter-armor' },
    activePowerId: null, cosmetics: [], activeCosmetic: null, nextItemId: 1 };
}

export function formatCoins(input = 0) {
  const totalCopper = integer(input, 0, MAX_COPPER) ? input : 0;
  const gold = Math.floor(totalCopper / 10000), silver = Math.floor(totalCopper / 100) % 100, copper = totalCopper % 100;
  const parts = []; if (gold) parts.push(`${gold}g`); if (silver) parts.push(`${silver}s`); if (copper || !parts.length) parts.push(`${copper}c`);
  return { totalCopper, gold, silver, copper, label: parts.join(' ') };
}

function finish(profile, details = {}) { return validateProfile(profile) ? { ok: true, profile, ...details } : fail('invalid-result'); }

export function creditWallet(profile, amounts = {}) {
  if (!validateProfile(profile)) return fail('invalid-profile');
  if (!record(amounts)) return fail('invalid-amount');
  const { copper = 0, gems = 0 } = amounts;
  if (!integer(copper) || !integer(gems)) return fail('invalid-amount');
  if (profile.wallet.copper + copper > MAX_COPPER || profile.wallet.gems + gems > MAX_DEMO_GEMS) return fail('wallet-cap');
  const next = clone(profile); next.wallet.copper += copper; next.wallet.gems += gems;
  return finish(next);
}

export function awardExperience(profile, amounts = {}) {
  if (!validateProfile(profile)) return fail('invalid-profile');
  if (!record(amounts)) return fail('invalid-experience');
  const { characterXP = 0, weapon = null, weaponXP = 0, gatheringXP = 0 } = amounts;
  if (!finite(characterXP) || !finite(weaponXP) || !integer(gatheringXP) || weapon !== null && !family(weapon) || weaponXP > 0 && !family(weapon)) return fail('invalid-experience');
  if (profile.gatheringXP + gatheringXP > 1000000000) return fail('experience-cap');
  const next = clone(profile); next.characterXP = getLevelProgress(next.characterXP + characterXP).xp;
  if (weapon) next.weaponXP[weapon] = getLevelProgress(next.weaponXP[weapon] + weaponXP).xp;
  next.gatheringXP += gatheringXP; return finish(next);
}

export function equipItem(profile, itemId) {
  if (!validateProfile(profile)) return fail('invalid-profile');
  const item = itemById(profile, itemId); if (!gear(item)) return fail('not-gear');
  const next = clone(profile);
  if (item.kind === 'weapon') next.equipped.weapons[item.family] = item.id; else next.equipped.armor = item.id;
  if (next.activePowerId && !selectedPowerIsEquipped(next, next.activePowerId)) next.activePowerId = null;
  return finish(next);
}

export function quoteSocketPower(profile, itemId, slot, powerId) {
  if (!validateProfile(profile)) return fail('invalid-profile');
  const item = itemById(profile, itemId);
  if (!gear(item) || !integer(slot, 0, item.sockets.length - 1)) return fail('invalid-slot');
  if (powerId === null) return { ok: true };
  const power = itemById(profile, powerId);
  if (!isPowerCompatible(power, item)) return fail('incompatible-power');
  if (profile.inventory.some(other => gear(other) && other.sockets.some((id, index) => id === powerId && (other.id !== itemId || index !== slot)))) return fail('power-in-use');
  return { ok: true };
}

export function socketPower(profile, itemId, slot, powerId) {
  const quote = quoteSocketPower(profile, itemId, slot, powerId); if (!quote.ok) return quote;
  const next = clone(profile); itemById(next, itemId).sockets[slot] = powerId;
  if (next.activePowerId && !selectedPowerIsEquipped(next, next.activePowerId)) next.activePowerId = null;
  return finish(next);
}

export function selectActivePower(profile, powerId) {
  if (!validateProfile(profile)) return fail('invalid-profile');
  if (powerId !== null && (definition(itemById(profile, powerId))?.kind !== 'active' || !selectedPowerIsEquipped(profile, powerId))) return fail('inactive-power');
  const next = clone(profile); next.activePowerId = powerId; return finish(next);
}

export function equipCosmetic(profile, cosmeticId) {
  if (!validateProfile(profile)) return fail('invalid-profile');
  if (cosmeticId !== null && !profile.cosmetics.includes(cosmeticId)) return fail('unowned-cosmetic');
  const next = clone(profile); next.activeCosmetic = cosmeticId; return finish(next);
}

export function quoteSalvageItem(profile, itemId) {
  if (!validateProfile(profile)) return fail('invalid-profile');
  const item = itemById(profile, itemId); if (!item) return fail('unknown-item');
  const multiplier = item.kind === 'power' ? 1 : { common: 1, enchanted: 2, rare: 3, mythic: 4 }[item.rarity];
  const details = { itemId, copper: item.level * (item.kind === 'power' ? 5 : 8) * multiplier };
  if (profile.equipped.armor === itemId || Object.values(profile.equipped.weapons).includes(itemId)) return fail('equipped-item', details);
  if (gear(item) && item.sockets.some(id => id !== null)) return fail('occupied-sockets', details);
  if (item.kind === 'power' && (profile.activePowerId === itemId || profile.inventory.some(other => gear(other) && other.sockets.includes(itemId)))) return fail('power-in-use', details);
  if (profile.wallet.copper + details.copper > MAX_COPPER) return fail('wallet-cap', details);
  return { ok: true, ...details };
}

/** Explicit player-requested salvage only. Full-pack loot is never discarded. */
export function salvageItem(profile, itemId) {
  const quote = quoteSalvageItem(profile, itemId); if (!quote.ok) return quote;
  const next = clone(profile); next.inventory = next.inventory.filter(item => item.id !== itemId);
  next.wallet.copper += quote.copper;
  return finish(next, { itemId, copper: quote.copper });
}

export function quoteUpgradeItem(profile, itemId) {
  if (!validateProfile(profile)) return fail('invalid-profile');
  const item = itemById(profile, itemId); if (!gear(item)) return fail('not-gear');
  const details = { itemId, currentLevel: item.level, nextLevel: item.level < MAX_LEVEL ? item.level + 1 : null,
    price: item.level < MAX_LEVEL ? { copper: (item.level + 1) * 5, gems: 0 } : null };
  if (item.level >= MAX_LEVEL) return fail('level-cap', details);
  if (profile.wallet.copper < details.price.copper) return fail('insufficient-funds', details);
  return { ok: true, ...details };
}

/** Only this explicit paid upgrade changes an existing gear item's level. */
export function upgradeItem(profile, itemId) {
  const quote = quoteUpgradeItem(profile, itemId); if (!quote.ok) return quote;
  const next = clone(profile); itemById(next, itemId).level = quote.nextLevel;
  next.wallet.copper -= quote.price.copper;
  return finish(next, { itemId, level: quote.nextLevel, price: quote.price });
}

/** These are modifiers for the engine, not a second mutable player stat store.
 * Multiply existing material damage by damageMultiplier at attack start; add HP,
 * stamina and resistance bonuses at stat refresh. Snapshot activeSpell too. */
export function aggregateLoadout(profile, type = 'sword') {
  if (!validateProfile(profile) || !family(type)) return null;
  const weapon = itemById(profile, profile.equipped.weapons[type]), armor = itemById(profile, profile.equipped.armor);
  const character = getCharacterProgress(profile.characterXP), practice = getWeaponProgress(profile.weaponXP[type]);
  const stats = { weaponId: weapon.id, armorId: armor.id, materialTier: weapon.materialTier, armorMaterialTier: armor.materialTier,
    damageMultiplier: 1, maxHpBonus: character.maxHpBonus + armor.level - 1, maxStaminaBonus: character.maxStaminaBonus,
    staminaRegenBonus: 0, armorReductionBonus: (armor.level - 1) * .0005, activeSpell: null };
  let damageBonus = practice.damageBonus;
  for (const item of [weapon, armor]) for (const id of item.sockets) {
    const power = id && itemById(profile, id), data = definition(power); if (!data) continue;
    if (data.kind === 'passive') {
      const value = data.base + (power.level - 1) * data.perLevel;
      if (data.stat === 'damageBonus') damageBonus += value; else stats[data.stat] += value;
    } else if (id === profile.activePowerId && item === weapon) stats.activeSpell = {
      ...clone(data.spell), powerInstanceId: id, level: power.level,
      damageMultiplier: rounded(data.spell.damageMultiplier * (1 + (power.level - 1) * .005)),
    };
  }
  const rarityBonus = { common: 0, enchanted: .08, rare: .16, mythic: .25 }[weapon.rarity];
  stats.damageMultiplier = rounded((1 + (weapon.level - 1) * .015 + rarityBonus) * (1 + damageBonus));
  stats.armorReductionBonus = rounded(Math.min(.2, stats.armorReductionBonus));
  for (const key of ['maxHpBonus', 'staminaRegenBonus']) stats[key] = rounded(stats[key]);
  return stats;
}

function seeded(seed) {
  let value = 2166136261;
  for (const char of String(seed)) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return () => { value = (value + 0x6d2b79f5) >>> 0; let n = value; n = Math.imul(n ^ n >>> 15, n | 1); n ^= n + Math.imul(n ^ n >>> 7, n | 61); return ((n ^ n >>> 14) >>> 0) / 4294967296; };
}

/** Pure independent loot stream. Supply a stable world/run/enemy seed; it never
 * consumes the engine random cursor. Templates gain IDs only on collection. */
export function rollLoot(source = {}) {
  if (!record(source)) throw new RangeError('Invalid loot source');
  const { seed, enemyLevel, difficulty = 1, boss = false } = source;
  if (!(typeof seed === 'string' || typeof seed === 'number' && Number.isFinite(seed)) || !integer(enemyLevel, 1, MAX_LEVEL)
    || !integer(difficulty, 1, 5) || typeof boss !== 'boolean') throw new RangeError('Invalid loot source');
  const random = seeded(seed), items = [];
  const copper = Math.round((8 + enemyLevel * 2) * (1 + (difficulty - 1) * .3) * (boss ? 5 : 1));
  if (boss || random() < .6 + (difficulty - 1) * .075) {
    const quality = random(), mythic = .01 + (difficulty - 1) * .01 + (boss ? .05 : 0);
    const rare = .09 + (difficulty - 1) * .025 + (boss ? .1 : 0), enchanted = .3 + (difficulty - 1) * .025;
    const rarity = quality < mythic ? 'mythic' : quality < mythic + rare ? 'rare' : quality < mythic + rare + enchanted ? 'enchanted' : 'common';
    const kind = random() < .25 ? 'armor' : 'weapon';
    items.push({ kind, ...(kind === 'weapon' ? { family: WEAPON_FAMILIES[Math.floor(random() * WEAPON_FAMILIES.length)] } : {}),
      level: enemyLevel, materialTier: 1 + Math.floor((enemyLevel - 1) / 30), rarity, sockets: Array(rarity === 'mythic' ? 3 : rarity === 'rare' || rarity === 'enchanted' ? 2 : 1).fill(null) });
  }
  if (boss || random() < .35 + (difficulty - 1) * .075) {
    const types = Object.keys(POWER_DEFINITIONS);
    items.push({ kind: 'power', powerId: types[Math.floor(random() * types.length)], level: enemyLevel });
  }
  return { copper, items };
}

function validTemplate(item) {
  return record(item) && !Object.hasOwn(item, 'id') && validItem({ ...item, id: 'template' })
    && (!gear(item) || item.sockets.every(value => value === null));
}

export function collectLoot(profile, loot) {
  if (!validateProfile(profile)) return fail('invalid-profile');
  if (!keys(loot, ['copper', 'items']) || !integer(loot.copper, 0, MAX_COPPER) || !Array.isArray(loot.items) || loot.items.length > MAX_INVENTORY || !loot.items.every(validTemplate)) return fail('invalid-loot');
  if (profile.inventory.length + loot.items.length > MAX_INVENTORY) return fail('inventory-full');
  if (profile.wallet.copper + loot.copper > MAX_COPPER) return fail('wallet-cap');
  if (profile.nextItemId + loot.items.length > 1000000000) return fail('item-id-cap');
  const next = clone(profile), itemIds = [];
  for (const item of loot.items) { const id = `item-${next.nextItemId++}`; next.inventory.push({ ...clone(item), id }); itemIds.push(id); }
  next.wallet.copper += loot.copper; return finish(next, { itemIds });
}

/** Valid catalog quotes retain price/name even when funds or ownership block the
 * transaction. Power purchases match character level; no real charge exists. */
export function quoteDemoPurchase(profile, productId, options = {}) {
  const product = DEMO_CATALOG.find(item => item.id === productId);
  if (!product) return fail('unknown-product');
  if (!record(options)) return fail('invalid-target');
  const { targetItemId = null } = options;
  const details = { productId, name: product.name, kind: product.kind, price: clone(product.price), level: getCharacterProgress(profile?.characterXP).level, targetItemId };
  if (!validateProfile(profile)) return fail('invalid-profile', details);
  if (product.kind === 'cosmetic' && profile.cosmetics.includes(product.cosmeticId)) return fail('already-owned', details);
  if (product.kind === 'power' && profile.inventory.length >= MAX_INVENTORY) return fail('inventory-full', details);
  if (product.kind === 'power' && profile.nextItemId >= 1000000000) return fail('item-id-cap', details);
  if (product.kind === 'socket') {
    const item = itemById(profile, targetItemId);
    if (!gear(item)) return fail('invalid-target', details);
    if (item.sockets.length >= MAX_SOCKETS) return fail('socket-cap', details);
  }
  if (profile.wallet.copper < product.price.copper || profile.wallet.gems < product.price.gems) return fail('insufficient-funds', details);
  return { ok: true, reason: null, ...details };
}

export function purchaseDemo(profile, productId, options = {}) {
  const quote = quoteDemoPurchase(profile, productId, options); if (!quote.ok) return quote;
  const product = DEMO_CATALOG.find(item => item.id === productId), next = clone(profile);
  let itemId = null;
  if (product.kind === 'power') {
    itemId = `item-${next.nextItemId++}`;
    next.inventory.push({ id: itemId, kind: 'power', powerId: product.powerId, level: quote.level });
  } else if (product.kind === 'cosmetic') next.cosmetics.push(product.cosmeticId);
  else itemById(next, quote.targetItemId).sockets.push(null);
  next.wallet.copper -= product.price.copper; next.wallet.gems -= product.price.gems;
  return finish(next, { productId, itemId });
}
