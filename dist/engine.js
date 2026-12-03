import { getAttackProfile, PARRY_HALF_ANGLE, PARRY_WINDOW } from './combat.js?v=0.5.1-rewards';
import { createProfile, validateProfile, getWeaponProgress, getCharacterProgress, aggregateLoadout,
  awardExperience, rollLoot, collectLoot, equipItem, socketPower as socketProfilePower, selectActivePower,
  purchaseDemo, creditWallet, equipCosmetic as selectCosmetic, salvageItem as salvageProfileItem, upgradeItem as upgradeProfileItem } from './progression.js?v=0.5.1-rewards';
export { getWeaponProgress, getCharacterProgress } from './progression.js?v=0.5.1-rewards';

export const TILE_SIZE = 40;
const MAX_QUEUED_ATTACKS = 2;
const COMBO_WINDOW = 1.15;

export const BIOMES = Object.freeze([
  { id: 'verdant', name: 'The Verdant Wilds', description: 'A forest waking beneath your feet.', accent: '#b5df74', quota: 8, bossType: 'forestwarden', bossName: 'The Briar Warden' },
  { id: 'frostfall', name: 'Frostfall Hollow', description: 'Cold ground. Restless spirits.', accent: '#9bd8e7', quota: 10, bossType: 'frostwarden', bossName: 'The Rime Keeper' },
  { id: 'ember', name: 'Ember Barrens', description: 'A crossing through the ash.', accent: '#f1ad6e', quota: 12, bossType: 'emberwarden', bossName: 'The Cinder Heart' },
  { id: 'drowned', name: 'Drowned Garden', description: 'Old roots drink beneath the tide.', accent: '#69cbb2', quota: 14, bossType: 'drownedwarden', bossName: 'The Sunken Regent' },
  { id: 'astral', name: 'Astral Reach', description: 'The last waygate waits among the stars.', accent: '#c4a5ff', quota: 16, bossType: 'astralwarden', bossName: 'The Astral Sovereign' },
]);

export const TIERS = Object.freeze([
  { id: 'iron', name: 'Iron', weaponCost: 14, armorCost: 12, damage: 22, armor: 0, color: '#c5cbd0' },
  { id: 'steel', name: 'Steel', weaponCost: 32, armorCost: 28, damage: 32, armor: 0.24, color: '#a8dded' },
  { id: 'mythril', name: 'Mythril', weaponCost: 46, armorCost: 40, damage: 46, armor: 0.43, color: '#c4a5ff' },
  { id: 'adamant', name: 'Adamant', weaponCost: 58, armorCost: 52, damage: 62, armor: 0.52, color: '#e5b973' },
  { id: 'astral', name: 'Astral', weaponCost: null, armorCost: null, damage: 82, armor: 0.6, color: '#a4f3e7' },
]);

export const WEAPONS = Object.freeze({
  sword: { name: 'Sword', cooldown: getAttackProfile('sword').duration, range: 85, damageMultiplier: 1, staminaCost: 8, specialName: 'Crescent Rush' },
  hammer: { name: 'Hammer', cooldown: getAttackProfile('hammer').duration, range: 80, damageMultiplier: 1.9, staminaCost: 15, specialName: 'Earthshatter' },
  bow: { name: 'Bow', cooldown: getAttackProfile('bow').duration, range: 480, damageMultiplier: 0.9, staminaCost: 7, specialName: 'Rain of Arrows' },
  staff: { name: 'Staff', cooldown: getAttackProfile('staff').duration, range: 430, damageMultiplier: 1.05, staminaCost: 10, specialName: 'Astral Bloom' },
});

const GATHERING_XP_THRESHOLDS = Object.freeze([0, 12, 24, 36, 48, 60]);

function skillProgress(xp, thresholds) {
  const cap = thresholds.at(-1);
  let total = Math.round(Math.min(cap, Math.max(0, Number.isFinite(xp) ? xp : 0)) * 1e8) / 1e8;
  // Proportional damage awards should reach an exact rank despite floating-point sums.
  for (const threshold of thresholds) if (Math.abs(total - threshold) < 1e-6) total = threshold;
  let level = 0;
  while (level + 1 < thresholds.length && total >= thresholds[level + 1]) level++;
  const levelXP = thresholds[level];
  const nextLevelXP = thresholds[level + 1] ?? null;
  return { xp: total, level, levelXP, nextLevelXP, progress: nextLevelXP === null ? 1 : (total - levelXP) / (nextLevelXP - levelXP) };
}

export function getGatheringProgress(xp = 0) {
  const progress = skillProgress(xp, GATHERING_XP_THRESHOLDS);
  return { ...progress, yieldBonus: progress.level * 0.08 };
}

export const RECIPES = Object.freeze({
  campfire: { name: 'Campfire', wood: 6, stone: 3, ore: 0, food: 0, requiresCampfire: false, description: 'Rest nearby for faster stamina recovery.' },
  forge: { name: 'Field Forge', wood: 8, stone: 5, ore: 3, food: 0, requiresCampfire: false, description: 'Forge stronger weapons and armor nearby.' },
  meal: { name: 'Hearty Meal', wood: 2, stone: 0, ore: 0, food: 1, requiresCampfire: true, description: '120 seconds of extra health and stamina, plus healing.' },
});

export const RELICS = Object.freeze([
  { id: 'heartwood', name: 'Heartwood Charm', description: '+20 maximum health.', color: '#b5df74' },
  { id: 'windstep', name: 'Windstep Feather', description: '+20 maximum stamina.', color: '#a8dded' },
  { id: 'sunshard', name: 'Sunshard', description: '+12% weapon damage.', color: '#efbd73' },
  { id: 'riverglass', name: 'Riverglass', description: '+5 stamina recovery each second.', color: '#80d4c6' },
  { id: 'harvestmoon', name: 'Harvest Moon', description: '+20% gathering yield.', color: '#d3c185' },
  { id: 'quicksilver', name: 'Quicksilver Knot', description: '10% faster attack recovery.', color: '#c6bded' },
  { id: 'bloodroot', name: 'Bloodroot Seed', description: 'Recover 4 health when a creature falls.', color: '#e79d9e' },
]);

const COLS = 28;
const ROWS = 20;
const TAU = Math.PI * 2;
const PROP_TYPES = {
  crate: { requiredTier: 1, hp: 22, r: 14, salvage: 4, resources: { wood: 2, stone: 2, ore: 1 } },
  tree: { requiredTier: 1, hp: 30, r: 15, salvage: 2, resources: { wood: 5 } },
  ore: { requiredTier: 1, hp: 36, r: 15, salvage: 3, resources: { ore: 4, stone: 2 } },
  berries: { requiredTier: 1, hp: 1, r: 12, salvage: 0, resources: { food: 2 } },
  rock: { requiredTier: 2, hp: 56, r: 17, salvage: 7, resources: { stone: 7, ore: 2 } },
  crystal: { requiredTier: 3, hp: 76, r: 15, salvage: 11, resources: { ore: 8 } },
};
const ENEMY_TYPES = {
  slime: { hp: 38, r: 12, speed: 38, damage: 8 },
  shellback: { hp: 60, r: 15, speed: 43, damage: 12 },
  wisp: { hp: 30, r: 10, speed: 61, damage: 9 },
  stalker: { hp: 52, r: 12, speed: 58, damage: 11 },
  sentry: { hp: 44, r: 13, speed: 27, damage: 9 },
};

function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return seed >>> 0;
  let hash = 2166136261;
  for (const char of String(seed)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function makeRandom(seed) {
  let value = seed >>> 0;
  const next = () => {
    value += 0x6d2b79f5;
    let n = value;
    n = Math.imul(n ^ (n >>> 15), n | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
  next.getState = () => value >>> 0;
  return next;
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const angleDifference = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/** Validate the current save schema before any live state or private cursor is changed. */
function validSave(record) {
  const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
  const number = (value, min = -1e9, max = 1e9) => Number.isFinite(value) && value >= min && value <= max;
  const integer = (value, min = 0, max = 1e9) => Number.isSafeInteger(value) && value >= min && value <= max;
  const numbers = (value, keys, min = -1e9, max = 1e9) => object(value) && keys.every((key) => Object.hasOwn(value, key) && number(value[key], min, max));
  const list = (value, max, check) => Array.isArray(value) && value.length <= max && value.every(check);
  const oneOf = (value, choices) => typeof value === 'string' && choices.includes(value);
  const weapon = (value) => typeof value === 'string' && Object.hasOwn(WEAPONS, value);
  let nodes = 0;
  const jsonTree = (value, depth = 0) => {
    if (++nodes > 30000 || depth > 12) return false;
    if (value === null || typeof value === 'boolean') return true;
    if (typeof value === 'number') return number(value, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    if (typeof value === 'string') return value.length <= 2000;
    if (Array.isArray(value)) return value.length <= 2048 && value.every((item) => jsonTree(item, depth + 1));
    return object(value) && Object.entries(value).every(([key, item]) => !['__proto__', 'constructor', 'prototype'].includes(key) && jsonTree(item, depth + 1));
  };
  if (!jsonTree(record) || JSON.stringify(record).length > 500000 || record.version !== 1) return false;
  if (!['initialSeed', 'activeSeed', 'rngState'].every((key) => integer(record[key], 0, 0xffffffff)) || !integer(record.runIndex, 1) || !integer(record.nextId, 1)) return false;
  if (record.activeSeed !== (record.initialSeed + Math.imul(record.runIndex - 1, 0x85ebca6b) >>> 0)) return false;
  if (!numbers(record.lastMove, ['x', 'y'], -1, 1) || Math.hypot(record.lastMove.x, record.lastMove.y) > 1 + 1e-9) return false;
  if (!number(record.pathRefresh, -1, 1) || !integer(record.pathTarget, -1, COLS * ROWS - 1)) return false;
  if (record.pathField === null ? record.pathTarget !== -1 : !Array.isArray(record.pathField) || record.pathField.length !== COLS * ROWS || !record.pathField.every((item) => integer(item, -1, COLS * ROWS - 1)) || record.pathTarget < 0) return false;
  const s = record.state;
  if (!object(s) || !oneOf(s.status, ['playing', 'camp', 'dead', 'victory']) || !number(s.time, 0) || s.seed !== record.activeSeed || !integer(s.levelIndex, 0, BIOMES.length - 1)) return false;
  const biome = BIOMES[s.levelIndex];
  if (!object(s.biome) || !Object.entries(biome).every(([key, value]) => s.biome[key] === value) || s.quota !== biome.quota || !integer(s.kills, 0, s.quota)) return false;
  if (!object(s.map) || s.map.cols !== COLS || s.map.rows !== ROWS || s.map.tileSize !== TILE_SIZE || !Array.isArray(s.map.tiles) || s.map.tiles.length !== COLS * ROWS || !s.map.tiles.every((item) => item === 0 || item === 1)) return false;
  if (!s.map.tiles.every((item, cell) => cell % COLS !== 0 && cell % COLS !== COLS - 1 && cell >= COLS && cell < COLS * (ROWS - 1) || item === 1)) return false;
  if (!object(s.notice) || typeof s.notice.text !== 'string' || !number(s.notice.ttl, 0)) return false;
  const point = (value) => numbers(value, ['x'], 0, COLS * TILE_SIZE) && numbers(value, ['y'], 0, ROWS * TILE_SIZE) && numbers(value, ['r'], 0.1, 1000);
  const id = (value) => integer(value, 1, record.nextId - 1);
  const used = new Set();
  const entity = (value) => {
    if (!point(value) || !id(value.id) || used.has(value.id)) return false;
    used.add(value.id);
    return true;
  };
  const hitIds = (value) => list(value, 512, id) && new Set(value).size === value.length;
  const health = (value) => numbers(value, ['maxHp'], 0.1, 100000) && numbers(value, ['hp'], 0, value.maxHp);
  const hitFeedback = (value) => (!Object.hasOwn(value, 'hitAngle') || Number.isFinite(value.hitAngle))
    && (!Object.hasOwn(value, 'hitKind') || oneOf(value.hitKind, ['damage', 'shell']));
  const relic = (value) => object(value) && RELICS.some((item) => Object.entries(item).every(([key, field]) => value[key] === field));
  const p = s.player;
  if (!point(p) || !health(p) || p.r !== 12 || !weapon(p.weapon) || !integer(p.weaponTier, 1, 5) || !integer(p.armorTier, 1, 5) || !integer(p.salvage)) return false;
  if (p.x < p.r || p.x > COLS * TILE_SIZE - p.r || p.y < p.r || p.y > ROWS * TILE_SIZE - p.r || s.map.tiles[Math.floor(p.y / TILE_SIZE) * COLS + Math.floor(p.x / TILE_SIZE)] !== 0) return false;
  if (!numbers(p, ['facing', 'dashX', 'dashY']) || !numbers(p, ['attackCooldown', 'dashCooldown', 'dashTime', 'invulnerable', 'parryCooldown', 'staminaRegenDelay', 'comboTimer', 'specialCooldown', 'focusTime', 'dodgeWindow', 'foodTime', 'restedTime'], 0, 86400)) return false;
  if (!number(p.maxStamina, 1, 10000) || !number(p.stamina, 0, p.maxStamina) || !integer(p.comboCount, 0, 3) || !integer(p.foodQuality, 0, 2) || !integer(p.gatheringXP) || p.gatheringLevel !== Math.min(5, Math.floor(p.gatheringXP / 12))) return false;
  if (!['nearForge', 'nearCampfire', 'dodgeFocused'].every((key) => typeof p[key] === 'boolean')) return false;
  if (!object(p.resources) || !['wood', 'stone', 'ore', 'food'].every((key) => Object.hasOwn(p.resources, key) && integer(p.resources[key]))) return false;
  if (!object(p.weaponXP) || !Object.keys(WEAPONS).every((key) => Object.hasOwn(p.weaponXP, key) && number(p.weaponXP[key], 0, 200))) return false;
  if (!numbers(p.bonuses, ['damage', 'staminaRegen', 'attackSpeed', 'gatherYield', 'maxHp', 'maxStamina', 'healOnKill'], 0, 10000)) return false;
  if (!list(p.relics, RELICS.length, (value) => RELICS.some((item) => item.id === value)) || new Set(p.relics).size !== p.relics.length) return false;
  if (!Array.isArray(p.attackQueue) || p.attackQueue.length !== 0) return false;
  if (p.attackAction !== null) {
    const a = p.attackAction;
    if (!object(a) || !id(a.id) || used.has(a.id) || !weapon(a.weapon) || !integer(a.tier, 1, 5) || !number(a.angle) || !number(a.damage, 0, 100000) || !integer(a.comboCount, 1, 3) || a.finisher !== (a.comboCount === 3)) return false;
    used.add(a.id);
    const profile = getAttackProfile(a.weapon, a.tier, p.bonuses.attackSpeed);
    if (!['duration', 'contactTime', 'activeTime', 'frameCount', 'contactFrame', 'guardFrame'].every((key) => a[key] === profile[key]) || !object(a.moveScale) || !Object.entries(profile.moveScale).every(([key, value]) => a.moveScale[key] === value) || !number(a.elapsed, 0, a.duration) || a.elapsed >= a.duration) return false;
    if (a.contactFired !== (a.elapsed >= a.contactTime) || a.phase !== (a.elapsed < a.contactTime ? 'windup' : a.elapsed < a.contactTime + a.activeTime ? 'active' : 'recovery')) return false;
    if (Math.abs(p.attackCooldown - (a.duration - a.elapsed)) > 1e-8 || p.dashTime > 0 || p.comboCount !== a.comboCount) return false;
  }
  if (p.parryAction !== null) {
    const a = p.parryAction;
    if (!object(a) || !id(a.id) || used.has(a.id) || !weapon(a.weapon) || !integer(a.tier, 1, 5) || !number(a.angle) || a.duration !== 0.5 || a.window !== 0.2 || !number(a.elapsed, 0, 0.5) || a.elapsed >= 0.5 || p.attackAction !== null || p.dashTime > 0) return false;
    used.add(a.id);
  }
  if (s.status === 'dead' ? p.hp !== 0 : p.hp <= 0) return false;
  if (s.status !== 'playing' && (p.attackAction || p.parryAction)) return false;
  if (!list(s.enemies, 64, (e) => entity(e) && typeof e.type === 'string' && Object.hasOwn(ENEMY_TYPES, e.type) && health(e) && hitFeedback(e) && e.hp > 0 && oneOf(e.state, ['idle', 'chase', 'windup', 'lunging', 'rolling', 'curled', 'staggered']) && numbers(e, ['awakeAt', 'vx', 'vy', 'flash', 'curlTime', 'rollTime', 'attackTimer', 'actionTimer', 'angle']) && hitIds(e.hitIds))) return false;
  if (!list(s.destructibles, 128, (prop) => entity(prop) && typeof prop.type === 'string' && Object.hasOwn(PROP_TYPES, prop.type) && health(prop) && prop.hp > 0 && integer(prop.requiredTier, 1, 5) && number(prop.flash, 0, 10))) return false;
  if (!list(s.structures, 128, (item) => entity(item) && oneOf(item.type, ['campfire', 'forge']))) return false;
  if (!list(s.pickups, 1024, (item) => entity(item) && oneOf(item.type, ['salvage', 'wood', 'stone', 'ore', 'food', 'heal']) && number(item.value, 0, 100000) && (!Object.hasOwn(item, 'collected') || typeof item.collected === 'boolean'))) return false;
  if (!list(s.projectiles, 512, (item) => entity(item) && oneOf(item.owner, ['player', 'enemy']) && oneOf(item.kind, ['arrow', 'orb', 'wave', 'bolt', 'fire', 'star']) && numbers(item, ['vx', 'vy'], -10000, 10000) && number(item.damage, 0, 100000) && number(item.ttl, 0, 60) && number(item.splash, 0, 1000) && integer(item.tier, 1, 5) && integer(item.pierce, -1, 5) && hitIds(item.hitIds) && (item.owner === 'enemy' || weapon(item.weapon) && (item.actionId === null || id(item.actionId)) && integer(item.comboStage, 0, 3) && numbers(item, ['muzzleOffset', 'lift'], 0, 1000)))) return false;
  if (!list(s.effects, 2048, (item) => entity(item) && oneOf(item.type, ['ability', 'blocked', 'burst', 'combo', 'dash', 'extract', 'focus', 'heal', 'impact', 'parry', 'slash']) && number(item.angle) && number(item.maxTtl, 0.000001, 60) && number(item.ttl, 0, item.maxTtl) && integer(item.tier, 1, 5) && weapon(item.weapon) && (item.actionId === null || id(item.actionId)) && integer(item.comboStage, 0, 3))) return false;
  const mark = (item) => point(item) && id(item.id) && id(item.ownerId) && oneOf(item.type, ['line', 'circle']) && number(item.angle) && number(item.maxTtl, 0.000001, 60) && number(item.ttl, -1, item.maxTtl);
  if (!list(s.telegraphs, 128, (item) => entity(item) && mark(item))) return false;
  const boss = s.boss;
  if (!entity(boss) || !health(boss) || !hitFeedback(boss) || boss.type !== biome.bossType || boss.name !== biome.bossName || !oneOf(boss.state, ['sleeping', 'chase', 'windup', 'charging', 'dead']) || !integer(boss.phase, 1, 3) || !integer(boss.attackCount) || !numbers(boss, ['actionTimer', 'angle', 'vx', 'vy', 'flash']) || !(boss.attackType === null || oneOf(boss.attackType, ['charge', 'slam', 'volley']))) return false;
  if (boss.telegraph !== null) {
    if (!mark(boss.telegraph) || boss.telegraph.ownerId !== boss.id) return false;
    const shared = s.telegraphs.find((item) => item.id === boss.telegraph.id);
    if (shared ? !['ownerId', 'type', 'x', 'y', 'r', 'angle', 'ttl', 'maxTtl'].every((key) => shared[key] === boss.telegraph[key]) : used.has(boss.telegraph.id)) return false;
    used.add(boss.telegraph.id);
  }
  if (s.telegraphs.some((item) => item.ownerId !== boss.id && !s.enemies.some((enemy) => enemy.id === item.ownerId))) return false;
  if (typeof s.bossDefeated !== 'boolean' || s.bossDefeated !== (boss.hp === 0) || (boss.state === 'dead') !== (boss.hp === 0) || !point(s.exit) || s.exit.active !== s.bossDefeated) return false;
  if (s.status === 'camp') {
    if (!object(s.camp) || !s.bossDefeated || s.levelIndex >= BIOMES.length - 1 || s.camp.nextLevel !== s.levelIndex + 1 || !list(s.camp.options, 3, relic) || s.camp.options.length !== 3 || new Set(s.camp.options.map((item) => item.id)).size !== 3) return false;
    if (s.camp.selected !== null && (!s.camp.options.some((item) => item.id === s.camp.selected) || !p.relics.includes(s.camp.selected))) return false;
    if (!s.camp.options.every((item) => p.relics.includes(item.id) === (item.id === s.camp.selected))) return false;
  } else if (s.camp !== null) return false;
  if (s.status === 'victory' && (s.levelIndex !== BIOMES.length - 1 || !s.bossDefeated)) return false;
  return true;
}

/** V1 keeps its original validator. V2 validates its additions, then uses the
 * same world/action checks with loot represented as zero-value legacy pickups. */
function validSaveV2(record) {
  if (!record || record.version !== 2 || !record.state || !validateProfile(record.state.profile)) return false;
  const s = record.state, p = s.player;
  if (!p || !Number.isInteger(s.expeditionLevel) || s.expeditionLevel < 1 || s.expeditionLevel > 150
    || !Number.isInteger(s.difficulty) || s.difficulty < 1 || s.difficulty > 5) return false;
  if (!Object.keys(WEAPONS).every(key => p.weaponXP?.[key] === s.profile.weaponXP[key]) || p.gatheringXP !== s.profile.gatheringXP) return false;
  const loadout = aggregateLoadout(s.profile, p.weapon);
  if (!loadout || p.weaponTier !== loadout.materialTier || p.armorTier !== loadout.armorMaterialTier) return false;
  const source = actor => actor && Number.isInteger(actor.level) && actor.level >= 1 && actor.level <= 150
    && Number.isInteger(actor.difficulty) && actor.difficulty >= 1 && actor.difficulty <= 5;
  if (!Array.isArray(s.enemies) || !s.enemies.every(source) || !source(s.boss) || !Array.isArray(s.pickups)) return false;
  const loot = s.pickups.filter(item => item?.type === 'loot');
  if (loot.some(item => !Number.isFinite(item.x) || item.x < 0 || item.x > COLS*TILE_SIZE
    || !Number.isFinite(item.y) || item.y < 0 || item.y > ROWS*TILE_SIZE || !Number.isFinite(item.r) || item.r <= 0 || item.r > 1000
    || !Number.isSafeInteger(item.id) || item.id < 1 || item.id >= record.nextId || item.value !== 0
    || item.collected !== undefined && typeof item.collected !== 'boolean' || item.blocked !== undefined && typeof item.blocked !== 'boolean'
    || !collectLoot(createProfile(), item.loot).ok)) return false;
  const entities = [...s.enemies, ...s.destructibles, ...s.structures, ...s.pickups, ...s.projectiles, ...s.effects, ...s.telegraphs, s.boss,
    ...(p.attackAction ? [p.attackAction] : []), ...(p.parryAction ? [p.parryAction] : [])];
  if (new Set(entities.map(item => item?.id)).size !== entities.length) return false;
  for (const projectile of s.projectiles) {
    if (projectile.spellId !== undefined && !['cinder-bolt','storm-lance'].includes(projectile.spellId)) return false;
    if (projectile.color !== undefined && (typeof projectile.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(projectile.color))) return false;
  }
  const projected = structuredClone(record); projected.version = 1;
  for (const item of projected.state.pickups) if (item.type === 'loot') item.type = 'salvage';
  for (const key of Object.keys(WEAPONS)) projected.state.player.weaponXP[key] = Math.min(200, p.weaponXP[key]);
  if (s.status === 'ready') {
    if (record.runIndex !== 0 || record.activeSeed !== record.initialSeed) return false;
    projected.state.status = 'playing'; projected.runIndex = 1;
  }
  return validSave(projected);
}

function migrateSaveV1(record) {
  if (!validSave(record)) return null;
  const migrated = structuredClone(record), s = migrated.state, p = s.player, profile = createProfile();
  profile.weaponXP = { ...p.weaponXP }; profile.gatheringXP = p.gatheringXP;
  for (const item of profile.inventory) item.materialTier = item.kind === 'armor' ? p.armorTier : p.weaponTier;
  s.profile = profile; s.expeditionLevel = 1; s.difficulty = 1;
  for (const actor of [...s.enemies,s.boss]) { actor.level = 1; actor.difficulty = 1; }
  migrated.version = 2;
  return migrated;
}

/** Deterministic, dependency-free simulation. The renderer may read state directly. */
export function createGame(seed = Date.now()) {
  let initialSeed = hashSeed(seed);
  let activeSeed = initialSeed;
  let runIndex = 0;
  let random = makeRandom(initialSeed);
  let nextId = 1;
  let lastMove = { x: 0, y: 1 };
  let pathField = null;
  let pathRefresh = 0;
  let pathTarget = -1;
  let loadoutCache = null;
  const state = {
    status: 'ready', time: 0, seed: initialSeed, levelIndex: 0, biome: BIOMES[0],
    map: { cols: COLS, rows: ROWS, tileSize: TILE_SIZE, tiles: [] },
    player: null, enemies: [], destructibles: [], pickups: [], projectiles: [], effects: [],
    structures: [], telegraphs: [], boss: null, bossDefeated: false, camp: null,
    exit: { x: 0, y: 0, r: 30, active: false }, kills: 0, quota: 8,
    notice: { text: '', ttl: 0 },
    profile: createProfile(), expeditionLevel: 1, difficulty: 1,
  };

  const tileIndex = (x, y) => Math.floor(y / TILE_SIZE) * COLS + Math.floor(x / TILE_SIZE);
  const tileCenter = (index) => ({ x: (index % COLS + 0.5) * TILE_SIZE, y: (Math.floor(index / COLS) + 0.5) * TILE_SIZE });
  const inMap = (col, row) => col >= 0 && row >= 0 && col < COLS && row < ROWS;

  function notice(text, ttl = 2.8) {
    state.notice = { text, ttl };
  }

  function effect(type, x, y, options = {}) {
    const ttl = options.ttl ?? 0.28;
    state.effects.push({ id: nextId++, type, x, y, angle: options.angle ?? 0, ttl, maxTtl: ttl, r: options.r ?? 26, tier: options.tier ?? state.player.weaponTier, weapon: options.weapon ?? state.player.weapon, actionId: options.actionId ?? null, comboStage: options.comboStage ?? 0 });
  }

  function blockedTiles(extra = -1) {
    const blocked = state.map.tiles.map(Boolean);
    for (const prop of state.destructibles) if (prop.hp > 0) blocked[tileIndex(prop.x, prop.y)] = true;
    if (extra >= 0) blocked[extra] = true;
    return blocked;
  }

  function flood(blocked, start) {
    const distances = new Int16Array(COLS * ROWS).fill(-1);
    if (blocked[start]) return distances;
    distances[start] = 0;
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      const index = queue[i];
      const col = index % COLS;
      const row = Math.floor(index / COLS);
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = col + dc;
        const r = row + dr;
        const next = r * COLS + c;
        if (!inMap(c, r) || blocked[next] || distances[next] !== -1) continue;
        distances[next] = distances[index] + 1;
        queue.push(next);
      }
    }
    return distances;
  }

  function remainsConnected(blocked) {
    const field = flood(blocked, tileIndex(state.player.x, state.player.y));
    return blocked.every((value, index) => value || field[index] >= 0);
  }

  function generateMap(index) {
    random = makeRandom((activeSeed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0);
    state.map = {
      cols: COLS, rows: ROWS, tileSize: TILE_SIZE,
      tiles: Array.from({ length: COLS * ROWS }, (_, i) => {
        const col = i % COLS;
        const row = Math.floor(i / COLS);
        return col === 0 || row === 0 || col === COLS - 1 || row === ROWS - 1 ? 1 : 0;
      }),
    };
    state.player.x = (Math.floor(COLS / 2) + 0.5) * TILE_SIZE;
    state.player.y = (Math.floor(ROWS / 2) + 0.5) * TILE_SIZE;
    state.exit = { x: (COLS - 3.5) * TILE_SIZE, y: 3.5 * TILE_SIZE, r: 30, active: false };
    state.destructibles = [];
    const isReserved = (point) => distance(point, state.player) < 115 || distance(point, state.exit) < 120;

    // A candidate is accepted only while every remaining floor cell is reachable.
    for (let attempt = 0, placed = 0; attempt < 120 && placed < 17 + index * 3; attempt++) {
      const col = 2 + Math.floor(random() * (COLS - 4));
      const row = 2 + Math.floor(random() * (ROWS - 4));
      const cell = row * COLS + col;
      if (state.map.tiles[cell] || isReserved(tileCenter(cell))) continue;
      const blocked = state.map.tiles.map(Boolean);
      blocked[cell] = true;
      if (!remainsConnected(blocked)) continue;
      state.map.tiles[cell] = 1;
      placed++;
    }

    const propSequence = [...Array(12).fill('crate'), ...Array(6).fill('tree'), ...Array(4).fill('ore'), ...Array(3).fill('berries'), ...Array(4).fill('rock'), ...Array(2).fill('crystal')];
    for (const [propIndex, type] of propSequence.entries()) {
      for (let attempt = 0; attempt < 180; attempt++) {
        let point;
        if (propIndex < 5 && attempt < 40) {
          const angle = propIndex / 5 * TAU + (random() - 0.5) * 0.4;
          point = { x: state.player.x + Math.cos(angle) * 160, y: state.player.y + Math.sin(angle) * 160 };
        } else {
          point = { x: (2 + Math.floor(random() * (COLS - 4)) + 0.5) * TILE_SIZE, y: (2 + Math.floor(random() * (ROWS - 4)) + 0.5) * TILE_SIZE };
        }
        const cell = tileIndex(point.x, point.y);
        point = tileCenter(cell);
        const blocked = blockedTiles();
        if (blocked[cell] || isReserved(point)) continue;
        blocked[cell] = true;
        if (!remainsConnected(blocked)) continue;
        const definition = PROP_TYPES[type];
        state.destructibles.push({ id: nextId++, type, ...point, r: definition.r, hp: definition.hp, maxHp: definition.hp, requiredTier: definition.requiredTier, flash: 0 });
        break;
      }
    }

    state.enemies = [];
    const blocked = blockedTiles();
    const candidates = [];
    for (let cell = 0; cell < blocked.length; cell++) {
      const point = tileCenter(cell);
      if (!blocked[cell] && distance(point, state.player) >= 260 && distance(point, state.exit) > 60) candidates.push(point);
    }
    for (let i = 0; i < state.quota; i++) {
      const types = [
        ['shellback', 'slime', 'slime', 'shellback', 'slime', 'slime', 'slime', 'slime'],
        ['wisp', 'shellback', 'slime', 'sentry', 'slime'],
        ['stalker', 'shellback', 'wisp', 'sentry'],
        ['stalker', 'wisp', 'sentry', 'shellback', 'slime'],
        ['sentry', 'stalker', 'wisp', 'shellback'],
      ][index];
      const type = types[i % types.length];
      const definition = ENEMY_TYPES[type];
      let point = candidates[Math.floor(random() * candidates.length)];
      for (let attempt = 0; attempt < 80; attempt++) {
        const candidate = candidates[Math.floor(random() * candidates.length)];
        if (state.enemies.every((enemy) => distance(enemy, candidate) > 64)) { point = candidate; break; }
      }
      const level = Math.min(150, state.expeditionLevel + index * 2), difficulty = state.difficulty;
      const maxHp = Math.round(definition.hp * (1 + index * 0.18) * (1 + (level - 1) * .025) * (1 + (difficulty - 1) * .1));
      state.enemies.push({ id: nextId++, type, level, difficulty, ...point, r: definition.r, hp: maxHp, maxHp, state: 'idle', awakeAt: state.time + 3.8 + i * (index === 0 ? 1.2 : 0.85) + random() * 0.9, vx: 0, vy: 0, flash: 0, curlTime: 0, rollTime: 0, attackTimer: 1.8, actionTimer: 0, angle: 0, hitIds: [] });
    }
    const level = Math.min(150, state.expeditionLevel + index * 2), difficulty = state.difficulty;
    const bossHp = Math.round([240, 370, 510, 680, 940][index] * (1 + (level - 1) * .025) * (1 + (difficulty - 1) * .1));
    state.boss = { id: nextId++, type: state.biome.bossType, name: state.biome.bossName, level, difficulty, x: state.exit.x, y: state.exit.y + 60, r: 18, hp: bossHp, maxHp: bossHp, state: 'sleeping', phase: 1, telegraph: null, actionTimer: 2.5, angle: 0, vx: 0, vy: 0, flash: 0, attackCount: 0, attackType: null };
    pathField = null;
    pathRefresh = 0;
    pathTarget = -1;
  }

  function makePlayer() {
    return {
      x: 0, y: 0, r: 12, hp: 100, maxHp: 100, weaponTier: 1, armorTier: 1, weapon: 'sword', salvage: 0,
      facing: Math.PI / 2, attackCooldown: 0, attackAction: null, attackQueue: [], dashCooldown: 0, dashTime: 0, invulnerable: 0, dashX: 0, dashY: 1,
      parryAction: null, parryCooldown: 0,
      stamina: 100, maxStamina: 100, staminaRegenDelay: 0, comboCount: 0, comboTimer: 0, specialCooldown: 0,
      focusTime: 0, dodgeWindow: 0, dodgeFocused: false, foodTime: 0, foodQuality: 0, restedTime: 0,
      gatheringXP: 0, gatheringLevel: 0, resources: { wood: 8, stone: 6, ore: 0, food: 2 },
      weaponXP: { sword: 0, hammer: 0, bow: 0, staff: 0 },
      nearForge: false, nearCampfire: false, relics: [],
      bonuses: { damage: 0, staminaRegen: 0, attackSpeed: 0, gatherYield: 0, maxHp: 0, maxStamina: 0, healOnKill: 0 },
    };
  }

  function loadLevel(index) {
    state.levelIndex = index;
    state.biome = BIOMES[index];
    state.quota = state.biome.quota;
    state.kills = 0;
    state.pickups = [];
    state.projectiles = [];
    state.effects = [];
    state.structures = [];
    state.telegraphs = [];
    state.bossDefeated = false;
    state.camp = null;
    clearAttack();
    state.player.dashCooldown = 0;
    state.player.parryCooldown = 0;
    state.player.dashTime = 0;
    state.player.invulnerable = 1;
    state.player.stamina = state.player.maxStamina;
    state.player.comboCount = 0;
    state.player.comboTimer = 0;
    state.player.specialCooldown = 0;
    state.player.nearForge = false;
    state.player.nearCampfire = false;
    generateMap(index);
    notice(index === 0 ? 'Gather, prepare, and clear 8 creatures to awaken the Briar Warden.' : `${state.biome.name} · Clear ${state.quota} creatures, then face its warden.`, 5);
  }

  function startRun(options = {}) {
    const difficulty = options?.difficulty ?? state.difficulty;
    if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5) return false;
    state.difficulty = difficulty;
    state.expeditionLevel = getCharacterProgress(state.profile.characterXP).level;
    activeSeed = (initialSeed + Math.imul(runIndex++, 0x85ebca6b)) >>> 0;
    nextId = 1;
    state.time = 0;
    state.seed = activeSeed;
    state.status = 'playing';
    state.player = makePlayer();
    loadoutCache = null;
    syncProfile();
    state.player.hp = state.player.maxHp;
    state.player.stamina = state.player.maxStamina;
    lastMove = { x: 0, y: 1 };
    loadLevel(0);
    return state;
  }

  function newLevel(index = state.levelIndex + 1) {
    if (state.status !== 'playing') return false;
    if (index >= BIOMES.length) {
      clearAttack();
      state.status = 'victory';
      effect('extract', state.player.x, state.player.y, { ttl: 1.5, r: 170 });
      notice('Every waygate cleared. You made it home.', 99);
      return true;
    }
    if (!Number.isInteger(index) || index < 0) return false;
    state.player.hp = Math.min(state.player.maxHp, state.player.hp + 30);
    loadLevel(index);
    return true;
  }

  function refreshStats() {
    const player = state.player;
    const stats = rpgStats();
    const fed = player.foodTime > 0;
    player.maxHp = 100 + (player.armorTier - 1) * 20 + player.bonuses.maxHp + stats.maxHpBonus + (fed ? player.foodQuality === 2 ? 35 : 20 : 0);
    player.maxStamina = 100 + player.bonuses.maxStamina + stats.maxStaminaBonus + (fed ? player.foodQuality === 2 ? 35 : 25 : 0);
    player.hp = Math.min(player.hp, player.maxHp);
    player.stamina = Math.min(player.stamina, player.maxStamina);
  }

  function rpgStats(weapon = state.player.weapon) {
    if (!loadoutCache || loadoutCache.profile !== state.profile || loadoutCache.weapon !== weapon
      || loadoutCache.practiceXP !== state.profile.weaponXP[weapon] || loadoutCache.characterXP !== state.profile.characterXP) {
      loadoutCache = { profile: state.profile, weapon, practiceXP: state.profile.weaponXP[weapon], characterXP: state.profile.characterXP,
        stats: aggregateLoadout(state.profile, weapon) };
    }
    return loadoutCache.stats;
  }

  function syncProfile() {
    const player = state.player, stats = rpgStats();
    player.weaponXP = state.profile.weaponXP;
    player.gatheringXP = state.profile.gatheringXP;
    player.gatheringLevel = Math.min(5, Math.floor(player.gatheringXP / 12));
    player.weaponTier = stats.materialTier; player.armorTier = stats.armorMaterialTier;
    refreshStats();
  }

  function applyProfile(result, clearQueue = false) {
    if (!result.ok) return result;
    state.profile = result.profile;
    syncProfile();
    if (clearQueue) clearAttackBuffer();
    return result;
  }

  function equipGear(id) {
    const item = state.profile.inventory.find(value => value.id === id);
    return applyProfile(equipItem(state.profile, id), item?.kind === 'weapon' && item.family === state.player.weapon && state.profile.equipped.weapons[item.family] !== id);
  }

  function socketPower(id, slot, powerId) { return applyProfile(socketProfilePower(state.profile, id, slot, powerId), true); }
  function selectPower(id) { return applyProfile(selectActivePower(state.profile, id)); }
  function buyDemo(id, options = {}) {
    const targetItemId = options?.targetItemId ?? state.profile.equipped.weapons[state.player.weapon];
    return applyProfile(purchaseDemo(state.profile, id, { targetItemId }));
  }
  function grantDemoGems(amount) {
    return [100,500,1000].includes(amount) ? applyProfile(creditWallet(state.profile, { gems: amount })) : { ok: false, reason: 'invalid-amount' };
  }
  function equipCosmetic(id) { return applyProfile(selectCosmetic(state.profile, id)); }
  function salvageItem(id) { return applyProfile(salvageProfileItem(state.profile, id)); }
  function upgradeItem(id) {
    refreshProximity();
    if (!['ready','camp'].includes(state.status) && !(state.status === 'playing' && state.player.nearForge)) return { ok: false, reason: 'forge-required' };
    return applyProfile(upgradeProfileItem(state.profile, id));
  }

  function refreshProximity() {
    const player = state.player;
    player.nearForge = state.status === 'camp' || state.structures.some((item) => item.type === 'forge' && distance(item, player) < 155);
    player.nearCampfire = state.status === 'camp' || state.structures.some((item) => item.type === 'campfire' && distance(item, player) < 145);
    if (player.nearCampfire) player.restedTime = 8;
  }

  function spendStamina(amount) {
    const player = state.player;
    if (player.stamina + 1e-6 < amount) { notice('Catch your breath. Stamina is recovering.', 1.4); return false; }
    player.stamina = Math.max(0, player.stamina - amount);
    player.staminaRegenDelay = 0.6;
    return true;
  }

  function applyFood(quality, duration) {
    const player = state.player;
    player.foodQuality = quality;
    player.foodTime = duration;
    refreshStats();
    player.hp = Math.min(player.maxHp, player.hp + (quality === 2 ? 35 : 20));
    player.stamina = Math.min(player.maxStamina, player.stamina + (quality === 2 ? 50 : 30));
    effect('heal', player.x, player.y, { r: 55, ttl: 0.7 });
  }

  function eatFood() {
    if (!['playing', 'camp'].includes(state.status)) return false;
    const player = state.player;
    if (player.resources.food < 1) { notice('Gather berries or food from the wilds first.'); return false; }
    player.resources.food--;
    applyFood(player.foodTime > 0 ? Math.max(1, player.foodQuality) : 1, Math.max(90, player.foodTime));
    notice('Fed for 90 seconds: more health and stamina.');
    return true;
  }

  function getCraftRequirements(kind) {
    return RECIPES[kind] ? { ...RECIPES[kind] } : null;
  }

  function canAfford(requirements) {
    const player = state.player;
    if ((requirements.salvage ?? 0) > player.salvage) return false;
    return ['wood', 'stone', 'ore', 'food'].every((key) => player.resources[key] >= (requirements[key] ?? 0));
  }

  function spendResources(requirements) {
    const player = state.player;
    player.salvage -= requirements.salvage ?? 0;
    for (const key of ['wood', 'stone', 'ore', 'food']) player.resources[key] -= requirements[key] ?? 0;
  }

  function craft(kind) {
    const recipe = getCraftRequirements(kind);
    if (!recipe || !['playing', 'camp'].includes(state.status)) return false;
    refreshProximity();
    if (recipe.requiresCampfire && !state.player.nearCampfire) { notice('Cook beside a campfire.'); return false; }
    if (!canAfford(recipe)) { notice(`Gather the materials for ${recipe.name.toLowerCase()} first.`); return false; }
    if (kind === 'meal') {
      spendResources(recipe);
      applyFood(2, 120);
      notice('Hearty meal: stronger health and stamina for 120 seconds.');
      return true;
    }
    if (state.structures.some((item) => item.type === kind && distance(item, state.player) < 150)) { notice(`${recipe.name} is already nearby.`); return false; }
    let point = null;
    for (let ring = 1; ring <= 3 && !point; ring++) {
      for (let direction = 0; direction < 8; direction++) {
        const angle = direction / 8 * TAU;
        const candidate = { x: state.player.x + Math.cos(angle) * ring * 48, y: state.player.y + Math.sin(angle) * ring * 48 };
        if (!collides(candidate.x, candidate.y, 15) && state.structures.every((item) => distance(item, candidate) > 35)) { point = candidate; break; }
      }
    }
    if (!point) { notice('Find a little open ground to build.'); return false; }
    spendResources(recipe);
    state.structures.push({ id: nextId++, type: kind, ...point, r: 16 });
    refreshProximity();
    effect('burst', point.x, point.y, { r: 60, ttl: 0.6 });
    notice(kind === 'forge' ? 'Field forge ready. Upgrade weapons and armor nearby.' : 'Campfire lit. Rested stamina recovery is active.');
    return true;
  }

  function getUpgradeRequirements(kind = 'weapon') {
    const salvage = getUpgradeCost(kind);
    if (salvage === null) return null;
    const tier = state.player[`${kind}Tier`];
    return kind === 'weapon'
      ? { salvage, wood: tier + 3, stone: tier * 2 + 1, ore: tier * 3, requiresForge: true }
      : { salvage, wood: tier + 1, stone: tier * 2 + 2, ore: tier * 3 - 1, requiresForge: true };
  }

  function chooseRelic(id) {
    if (state.status !== 'camp' || !state.camp || state.camp.selected || !state.camp.options.some((option) => option.id === id)) return false;
    const player = state.player;
    const bonuses = player.bonuses;
    const relic = RELICS.find((item) => item.id === id);
    state.camp.selected = id;
    player.relics.push(id);
    if (id === 'heartwood') { bonuses.maxHp += 20; player.hp += 20; }
    if (id === 'windstep') { bonuses.maxStamina += 20; player.stamina += 20; }
    if (id === 'sunshard') bonuses.damage += 0.12;
    if (id === 'riverglass') bonuses.staminaRegen += 5;
    if (id === 'harvestmoon') bonuses.gatherYield += 0.2;
    if (id === 'quicksilver') bonuses.attackSpeed += 0.1;
    if (id === 'bloodroot') bonuses.healOnKill += 4;
    refreshStats();
    notice(`${relic.name} claimed. The next crossing awaits.`, 99);
    return true;
  }

  function continueExpedition() {
    if (state.status !== 'camp' || !state.camp?.selected) { if (state.status === 'camp') notice('Choose a relic before the next crossing.', 99); return false; }
    const nextLevel = state.camp.nextLevel;
    state.status = 'playing';
    return newLevel(nextLevel);
  }

  function circleHitsWall(x, y, r) {
    const left = Math.floor((x - r) / TILE_SIZE);
    const right = Math.floor((x + r) / TILE_SIZE);
    const top = Math.floor((y - r) / TILE_SIZE);
    const bottom = Math.floor((y + r) / TILE_SIZE);
    for (let row = top; row <= bottom; row++) {
      for (let col = left; col <= right; col++) {
        if (!inMap(col, row)) return true;
        if (!state.map.tiles[row * COLS + col]) continue;
        const nearX = clamp(x, col * TILE_SIZE, (col + 1) * TILE_SIZE);
        const nearY = clamp(y, row * TILE_SIZE, (row + 1) * TILE_SIZE);
        if ((x - nearX) ** 2 + (y - nearY) ** 2 < r ** 2) return true;
      }
    }
    return false;
  }

  function collides(x, y, r, ignoreProps = false) {
    if (circleHitsWall(x, y, r)) return true;
    return !ignoreProps && state.destructibles.some((prop) => prop.hp > 0 && Math.hypot(x - prop.x, y - prop.y) < r + prop.r);
  }

  function move(entity, dx, dy, ignoreProps = false) {
    let hit = false;
    if (!collides(entity.x + dx, entity.y, entity.r, ignoreProps)) entity.x += dx;
    else hit = true;
    if (!collides(entity.x, entity.y + dy, entity.r, ignoreProps)) entity.y += dy;
    else hit = true;
    return hit;
  }

  function clearLine(a, b) {
    const length = distance(a, b);
    const steps = Math.max(1, Math.ceil(length / 8));
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      if (collides(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.r + 1, a.type === 'wisp')) return false;
    }
    return true;
  }

  function dropPickup(type, x, y, value) {
    state.pickups.push({ id: nextId++, type, x, y, value, r: type === 'heal' ? 7 : 5 });
  }

  function awakenBoss() {
    const boss = state.boss;
    if (!boss || boss.state !== 'sleeping' || state.kills < state.quota) return;
    boss.state = 'chase';
    boss.actionTimer = 2.8;
    effect('burst', boss.x, boss.y, { r: 110, ttl: 1.2 });
    notice(`${boss.name} awakens. Defeat the warden to open the waygate!`, 5);
  }

  function awardWeaponXP(weapon, damage, maxHp, targetXP = 10, level = 1) {
    if (!Object.hasOwn(WEAPONS, weapon) || damage <= 0 || !Number.isFinite(damage) || !(maxHp > 0)) return;
    const player = state.player;
    const previous = getWeaponProgress(state.profile.weaponXP[weapon]);
    applyProfile(awardExperience(state.profile, { weapon, weaponXP: targetXP * Math.max(1, level) * damage / maxHp }));
    const progress = getWeaponProgress(player.weaponXP[weapon]);
    if (progress.level > previous.level) notice(`${WEAPONS[weapon].name} level ${progress.level} · +${Math.round(progress.damageBonus * 100)}% practice damage!`, 2.5);
  }

  function rewardRpgKill(actor, boss = false) {
    const level = Number.isInteger(actor.level) ? actor.level : 1;
    const difficulty = Number.isInteger(actor.difficulty) ? actor.difficulty : state.difficulty;
    const before = getCharacterProgress(state.profile.characterXP).level;
    applyProfile(awardExperience(state.profile, { characterXP: (boss ? 50 : 10) * level }));
    const after = getCharacterProgress(state.profile.characterXP).level;
    if (after > before) notice(`Character level ${after}!`, 2.5);
    const loot = rollLoot({ seed: `${activeSeed}:${runIndex}:${actor.id}:rpg`, enemyLevel: level, difficulty, boss });
    state.pickups.push({ id: nextId++, type: 'loot', x: actor.x, y: actor.y, r: 8, value: 0, loot });
  }

  function markHit(entity, kind, angle) {
    entity.flash = 0.16;
    entity.hitKind = kind;
    if (Number.isFinite(angle)) entity.hitAngle = angle;
    else delete entity.hitAngle;
  }

  function hitBoss(damage, weapon = null, angle) {
    const boss = state.boss;
    if (!boss || boss.state === 'sleeping' || boss.hp <= 0) return;
    const applied = Math.min(boss.hp, damage);
    markHit(boss, 'damage', angle);
    boss.hp = Math.max(0, boss.hp - damage);
    awardWeaponXP(weapon, applied, boss.maxHp, 20, boss.level ?? 1);
    if (boss.hp > 0) return;
    rewardRpgKill(boss, true);
    boss.state = 'dead';
    boss.telegraph = null;
    state.bossDefeated = true;
    state.exit.active = true;
    state.telegraphs = [];
    for (const item of state.projectiles) if (item.owner === 'enemy') item.ttl = 0;
    state.projectiles = state.projectiles.filter((item) => item.owner === 'player');
    dropPickup('salvage', boss.x, boss.y, 18 + state.levelIndex * 8);
    dropPickup('ore', boss.x - 12, boss.y, 5 + state.levelIndex * 2);
    dropPickup('food', boss.x + 12, boss.y, 2);
    dropPickup('heal', boss.x, boss.y - 12, 35);
    state.player.hp = Math.min(state.player.maxHp, state.player.hp + 20);
    effect('extract', state.exit.x, state.exit.y, { ttl: 1.5, r: 120 });
    notice('Warden defeated! The waygate is open. Extract with E.', 6);
  }

  function killEnemy(enemy) {
    if (enemy.hp <= 0) return;
    enemy.hp = 0;
    rewardRpgKill(enemy);
    state.kills++;
    effect('burst', enemy.x, enemy.y, { r: enemy.r * 2.8 });
    dropPickup('salvage', enemy.x, enemy.y, 4 + state.levelIndex);
    dropPickup('ore', enemy.x - 10, enemy.y + 5, 1 + Math.floor(state.levelIndex / 2));
    dropPickup(state.kills % 2 ? 'wood' : 'stone', enemy.x + 8, enemy.y + 8, 2);
    if (state.kills % 4 === 0) dropPickup('food', enemy.x, enemy.y - 12, 1);
    if (state.kills % 3 === 0 || random() < 0.27) dropPickup('heal', enemy.x + 12, enemy.y - 7, 18);
    state.player.hp = Math.min(state.player.maxHp, state.player.hp + state.player.bonuses.healOnKill);
    awakenBoss();
  }

  function hitEnemy(enemy, damage, angle, source = 'weapon', weapon = null) {
    if (enemy.hp <= 0) return;
    markHit(enemy, enemy.type === 'shellback' && source !== 'shell' && enemy.state !== 'rolling' ? 'shell' : 'damage', angle);
    if (enemy.state === 'windup') { enemy.state = 'chase'; enemy.attackTimer = 1.3; }
    if (enemy.type === 'shellback' && source !== 'shell') {
      if (enemy.state === 'curled') {
        enemy.state = 'rolling';
        enemy.rollTime = 2.7;
        enemy.vx = Math.cos(angle) * 390;
        enemy.vy = Math.sin(angle) * 390;
        enemy.hitIds = [];
        effect('impact', enemy.x, enemy.y, { r: 38 });
        notice('Shell launched! Line one up with another creature.', 2.1);
        return;
      }
      if (enemy.state !== 'rolling') {
        enemy.state = 'curled';
        enemy.curlTime = 7;
        effect('impact', enemy.x, enemy.y, { r: 24 });
        notice('Shellback curled. Hit it again to launch it!', 2.8);
        return;
      }
    }
    if (source === 'weapon') awardWeaponXP(weapon, Math.min(enemy.hp, damage), enemy.maxHp, 10, enemy.level ?? 1);
    if (enemy.hp <= damage) killEnemy(enemy);
    else {
      enemy.hp -= damage;
      if (source !== 'shell') move(enemy, Math.cos(angle) * 9, Math.sin(angle) * 9, enemy.type === 'wisp');
    }
  }

  function hitProp(prop, damage, tier, hammer = false) {
    if (prop.hp <= 0) return;
    prop.flash = 0.16;
    if (tier < prop.requiredTier) {
      effect('blocked', prop.x, prop.y, { r: 23 });
      notice(`${TIERS[prop.requiredTier - 1].name} is needed to break ${prop.type === 'rock' ? 'stone' : prop.type}.`, 2.2);
      return;
    }
    prop.hp -= damage * (hammer ? 1.7 : 1);
    effect('impact', prop.x, prop.y, { r: prop.r * 1.7 });
    if (prop.hp <= 0) {
      const definition = PROP_TYPES[prop.type];
      const player = state.player;
      const previousLevel = player.gatheringLevel;
      const multiplier = 1 + player.gatheringLevel * 0.08 + player.bonuses.gatherYield;
      if (definition.salvage) dropPickup('salvage', prop.x, prop.y, Math.floor(definition.salvage * multiplier) + (hammer ? 1 : 0));
      for (const [type, amount] of Object.entries(definition.resources)) dropPickup(type, prop.x + (random() - 0.5) * 18, prop.y + (random() - 0.5) * 18, Math.max(1, Math.floor(amount * multiplier)));
      applyProfile(awardExperience(state.profile, { gatheringXP: 3 }));
      if (player.gatheringLevel > previousLevel) notice(`Gathering rank ${player.gatheringLevel} · +${player.gatheringLevel * 8}% yield!`, 2.5);
      if (prop.type === 'crate' && random() < 0.22) dropPickup('heal', prop.x + 10, prop.y, 15);
      effect('burst', prop.x, prop.y, { r: 34 });
      pathRefresh = 0;
    }
  }

  function inStrike(target, range, halfAngle, radial, angle = state.player.facing) {
    const player = state.player;
    const length = distance(target, player);
    if (length > range + target.r) return false;
    if (!radial && Math.abs(angleDifference(Math.atan2(target.y - player.y, target.x - player.x), angle)) > halfAngle + Math.asin(Math.min(1, target.r / Math.max(1, length)))) return false;
    // Walls stop a swing; breakable props can be cleaved through by a heavy attack.
    const steps = Math.ceil(length / 12);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (circleHitsWall(player.x + (target.x - player.x) * t, player.y + (target.y - player.y) * t, 1)) return false;
    }
    return true;
  }

  function projectile(angle, damage, options = {}) {
    const player = state.player;
    const speed = options.speed ?? 500;
    const weapon = options.weapon ?? player.weapon;
    const muzzleOffset = options.muzzleOffset ?? (weapon === 'bow' ? 36 : weapon === 'staff' ? 40 : 17);
    const lift = options.lift ?? (weapon === 'bow' ? 36 : weapon === 'staff' ? 40 : 12);
    state.projectiles.push({ id: nextId++, owner: 'player', x: player.x + Math.cos(angle) * muzzleOffset, y: player.y + Math.sin(angle) * muzzleOffset, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: options.r ?? 4, damage, ttl: options.ttl ?? 0.95, pierce: options.pierce ?? 0, tier: options.tier ?? player.weaponTier, weapon, actionId: options.actionId ?? null, comboStage: options.comboStage ?? 0, muzzleOffset, lift, kind: options.kind ?? 'arrow', splash: options.splash ?? 0, hitIds: [], ...(options.spellId ? { spellId: options.spellId, color: options.color } : {}) });
  }

  function removeDestroyed() {
    state.enemies = state.enemies.filter((enemy) => enemy.hp > 0);
    state.destructibles = state.destructibles.filter((prop) => prop.hp > 0);
    state.projectiles = state.projectiles.filter((item) => item.ttl > 0);
  }

  function attack({ buffer = true } = {}) {
    const player = state.player;
    if (state.status !== 'playing' || player.dashTime > 0 || player.parryAction) return false;
    const request = { weapon: player.weapon, angle: player.facing };
    const current = player.attackAction;
    if (current) {
      if (!buffer || player.attackQueue.length >= MAX_QUEUED_ATTACKS) return false;
      player.attackQueue.push(request);
      return true;
    }
    if (player.attackCooldown > 0) return false;
    return beginAttack(request);
  }

  function clearAttackBuffer() {
    state.player.attackQueue.length = 0;
  }

  function beginAttack(request) {
    const player = state.player;
    const tier = player.weaponTier;
    const weapon = WEAPONS[request.weapon];
    if (!spendStamina(weapon.staminaCost)) return false;
    player.comboCount = player.comboTimer > 0 ? player.comboCount % 3 + 1 : 1;
    player.comboTimer = COMBO_WINDOW;
    const finisher = player.comboCount === 3;
    const profile = getAttackProfile(request.weapon, tier, player.bonuses.attackSpeed);
    player.attackAction = {
      id: nextId++, weapon: request.weapon, tier, angle: request.angle,
      elapsed: 0, ...profile, phase: 'windup', contactFired: false,
      comboCount: player.comboCount, finisher,
      damage: weaponDamage(request.weapon, tier) * (finisher ? 1.65 : 1),
    };
    player.attackCooldown = profile.duration;
    return true;
  }

  function clearAttack() {
    const player = state.player;
    player.attackAction = null;
    player.parryAction = null;
    clearAttackBuffer();
    player.attackCooldown = 0;
    player.comboCount = 0;
    player.comboTimer = 0;
  }

  function updateAttack(dt) {
    const player = state.player;
    const action = player.attackAction;
    if (!action || state.status !== 'playing') return;
    const consumed = Math.min(dt, action.duration - action.elapsed);
    action.elapsed = Math.min(action.duration, action.elapsed + consumed);
    for (const boundary of [action.contactTime, action.contactTime + action.activeTime, action.duration]) if (Math.abs(action.elapsed - boundary) < 1e-9) action.elapsed = boundary;
    action.phase = action.elapsed < action.contactTime ? 'windup' : action.elapsed < action.contactTime + action.activeTime ? 'active' : 'recovery';
    if (!action.contactFired && action.elapsed >= action.contactTime) {
      action.contactFired = true;
      resolveAttack(action);
    }
    player.attackCooldown = Math.max(0, action.duration - action.elapsed);
    if (action.elapsed + 1e-9 < action.duration) return;
    player.attackAction = null;
    player.comboTimer = COMBO_WINDOW;
    const queued = player.attackQueue.shift();
    if (queued) {
      if (!beginAttack(queued)) {
        clearAttackBuffer();
        return;
      }
      if (dt - consumed > 1e-9) updateAttack(dt - consumed);
    }
  }

  function resolveAttack(action) {
    const player = state.player;
    const { tier, damage, finisher, angle } = action;
    const weapon = WEAPONS[action.weapon];
    const metadata = { tier, weapon: action.weapon, actionId: action.id, comboStage: action.comboCount, angle };
    if (finisher) effect('combo', player.x, player.y, { ...metadata, r: 70, ttl: 0.45 });
    if (action.weapon === 'bow') {
      const spread = tier >= 3 ? [-0.17, 0, 0.17] : [0];
      for (const offset of spread) projectile(angle + offset, damage, { ...metadata, pierce: tier - 1, speed: 500 + tier * 35 });
      effect('burst', player.x + Math.cos(angle) * 20, player.y + Math.sin(angle) * 20, { ...metadata, r: 15, ttl: 0.14 });
    } else if (action.weapon === 'staff') {
      projectile(angle, damage, { ...metadata, speed: 340, ttl: 1.35, r: 7, kind: 'orb', splash: 40 + tier * 7 + (finisher ? 20 : 0) });
      effect('burst', player.x, player.y, { ...metadata, r: 24, ttl: 0.2 });
    } else {
      const hammer = action.weapon === 'hammer';
      const radial = hammer && tier >= 3;
      const range = (radial ? 120 : weapon.range + (tier - 1) * 8) + (finisher ? 14 : 0);
      effect('slash', player.x, player.y, { ...metadata, r: range, ttl: hammer ? 0.3 : 0.2 });
      if (hammer) effect('impact', player.x + Math.cos(angle) * 45, player.y + Math.sin(angle) * 45, { ...metadata, r: range * 0.7 });
      for (const enemy of [...state.enemies]) {
        if (inStrike(enemy, range, hammer ? 1.2 : 0.85, radial, angle)) hitEnemy(enemy, damage, angle, 'weapon', action.weapon);
      }
      for (const prop of [...state.destructibles]) {
        if (inStrike(prop, range, hammer ? 1.2 : 0.85, radial, angle)) hitProp(prop, damage, tier, hammer);
      }
      if (state.boss && inStrike(state.boss, range, hammer ? 1.2 : 0.85, radial, angle)) hitBoss(damage, action.weapon, radial ? Math.atan2(state.boss.y - player.y, state.boss.x - player.x) : angle);
      if (!hammer && tier >= 3) projectile(angle, damage * 0.65, { ...metadata, speed: 380, ttl: 0.5, pierce: tier, r: 8, kind: 'wave' });
    }
    removeDestroyed();
  }

  function weaponDamage(weapon = state.player.weapon, tier = state.player.weaponTier) {
    const player = state.player;
    return TIERS[tier - 1].damage * WEAPONS[weapon].damageMultiplier * (1 + player.bonuses.damage) * rpgStats(weapon).damageMultiplier * (player.focusTime > 0 ? 1.25 : 1);
  }

  function special() {
    const player = state.player;
    const spell = rpgStats().activeSpell;
    const committed = player.attackAction && player.attackAction.phase !== 'recovery';
    if (state.status !== 'playing' || player.specialCooldown > 0 || player.dashTime > 0 || player.parryAction || committed || !spendStamina(spell?.staminaCost ?? 30)) return false;
    clearAttack();
    player.specialCooldown = spell?.cooldown ?? 7;
    player.attackCooldown = Math.max(player.attackCooldown, 0.35);
    player.comboCount = 0;
    player.comboTimer = 0;
    if (spell) {
      projectile(player.facing, weaponDamage() * spell.damageMultiplier, { kind: spell.kind, speed: spell.speed, r: spell.radius,
        splash: spell.splash, pierce: spell.pierce, ttl: 1.35, spellId: spell.id, color: spell.color });
      effect('ability', player.x, player.y, { angle: player.facing, r: 75, ttl: .5 });
      notice(spell.name, 1.5);
      return true;
    }
    const damage = weaponDamage() * 1.7;
    if (player.weapon === 'bow') {
      for (const offset of [-0.3, -0.15, 0, 0.15, 0.3]) projectile(player.facing + offset, damage * 0.72, { pierce: player.weaponTier, speed: 620, ttl: 0.95 });
    } else {
      const range = player.weapon === 'hammer' ? 175 : player.weapon === 'staff' ? 190 : 145;
      for (const enemy of [...state.enemies]) if (inStrike(enemy, range, Math.PI, true)) hitEnemy(enemy, damage, Math.atan2(enemy.y - player.y, enemy.x - player.x), 'weapon', player.weapon);
      for (const prop of [...state.destructibles]) if (inStrike(prop, range, Math.PI, true)) hitProp(prop, damage, player.weaponTier, player.weapon === 'hammer');
      if (state.boss && inStrike(state.boss, range, Math.PI, true)) hitBoss(damage, player.weapon, Math.atan2(state.boss.y - player.y, state.boss.x - player.x));
      if (player.weapon === 'staff') player.hp = Math.min(player.maxHp, player.hp + 12);
      effect('burst', player.x, player.y, { r: range, ttl: 0.65 });
    }
    effect('ability', player.x, player.y, { angle: player.facing, r: 100, ttl: 0.6 });
    notice(WEAPONS[player.weapon].specialName, 1.5);
    removeDestroyed();
    return true;
  }

  function parry() {
    const player = state.player;
    const committed = player.attackAction && player.attackAction.phase !== 'recovery';
    if (state.status !== 'playing' || player.parryAction || player.parryCooldown > 0 || player.dashTime > 0 || committed || !spendStamina(12)) return false;
    clearAttack();
    player.parryAction = { id: nextId++, weapon: player.weapon, tier: player.weaponTier, angle: player.facing, elapsed: 0, duration: 0.5, window: PARRY_WINDOW };
    player.parryCooldown = 0.7;
    return true;
  }

  function dash() {
    const player = state.player;
    if (state.status !== 'playing' || player.dashCooldown > 0 || !spendStamina(18)) return false;
    clearAttack();
    player.dashCooldown = 1.4;
    player.dashTime = 0.18;
    player.invulnerable = Math.max(player.invulnerable, 0.28);
    player.dodgeWindow = 0.28;
    player.dodgeFocused = false;
    const length = Math.hypot(lastMove.x, lastMove.y);
    player.dashX = length ? lastMove.x / length : Math.cos(player.facing);
    player.dashY = length ? lastMove.y / length : Math.sin(player.facing);
    effect('dash', player.x, player.y, { angle: Math.atan2(player.dashY, player.dashX), r: 42, ttl: 0.32 });
    return true;
  }

  function getUpgradeCost(kind = 'weapon') {
    if (kind !== 'weapon' && kind !== 'armor') return null;
    const tier = state.player[`${kind}Tier`];
    return TIERS[tier - 1][`${kind}Cost`];
  }

  function upgrade(kind = 'weapon') {
    if (!['playing', 'camp'].includes(state.status) || !['weapon', 'armor'].includes(kind)) return false;
    const player = state.player;
    const requirements = getUpgradeRequirements(kind);
    if (!requirements) { notice(`${kind === 'weapon' ? 'Weapon' : 'Armor'} is already Astral.`); return false; }
    refreshProximity();
    if (!player.nearForge) { notice('Build a field forge, or upgrade at the next camp.'); return false; }
    if (!canAfford(requirements)) { notice(`Gather salvage, wood, stone, and ore for the next ${kind} tier.`); return false; }
    spendResources(requirements);
    const profile = structuredClone(state.profile);
    const itemId = kind === 'weapon' ? profile.equipped.weapons[player.weapon] : profile.equipped.armor;
    profile.inventory.find(item => item.id === itemId).materialTier++;
    applyProfile({ ok: true, profile });
    if (kind === 'armor') {
      player.hp = Math.min(player.maxHp, player.hp + 35);
    }
    effect('burst', player.x, player.y, { r: 65, ttl: 0.65, tier: player[`${kind}Tier`] });
    notice(`${TIERS[player[`${kind}Tier`] - 1].name} ${kind === 'weapon' ? 'weapons' : 'armor'} forged!`, 3);
    return true;
  }

  function switchWeapon(name) {
    if (!WEAPONS[name] || !['ready', 'playing', 'camp'].includes(state.status)) return false;
    // Reselecting the equipped weapon is a no-op, including its committed follow-ups.
    if (state.player.weapon === name) return true;
    state.player.weapon = name;
    syncProfile();
    clearAttackBuffer();
    // Switching preserves the current recovery time; it cannot bypass an attack cooldown.
    notice(`${TIERS[state.player.weaponTier - 1].name} ${WEAPONS[name].name}`, 1.4);
    return true;
  }

  function interact() {
    if (state.status !== 'playing') return false;
    if (distance(state.player, state.exit) > 76) { notice('Reach the waygate in the northeast to extract.'); return false; }
    if (!state.exit.active) { notice(state.kills < state.quota ? `${state.quota - state.kills} creatures remain before the warden awakens.` : `Defeat ${state.boss.name} to open the waygate.`); return false; }
    state.player.salvage += 10 + state.levelIndex * 4;
    if (state.levelIndex === BIOMES.length - 1) return newLevel();
    const options = RELICS.filter((relic) => !state.player.relics.includes(relic.id)).map((relic) => ({ ...relic }));
    for (let i = options.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [options[i], options[j]] = [options[j], options[i]];
    }
    state.status = 'camp';
    clearAttack();
    state.camp = { options: options.slice(0, 3), selected: null, nextLevel: state.levelIndex + 1 };
    state.player.hp = Math.min(state.player.maxHp, state.player.hp + 30);
    state.player.stamina = state.player.maxStamina;
    state.player.resources.wood += 4;
    state.player.resources.stone += 3;
    state.player.resources.ore += 3;
    state.player.resources.food += 2;
    refreshProximity();
    notice('Rest at the crossing. Choose a relic, prepare, then continue.', 99);
    return true;
  }

  function damagePlayer(damage, source = null, incomingAngle = null) {
    const player = state.player;
    if (state.status !== 'playing') return;
    if (player.invulnerable > 0) {
      if (player.dodgeWindow > 0 && !player.dodgeFocused) {
        player.dodgeFocused = true;
        player.focusTime = 3;
        player.stamina = Math.min(player.maxStamina, player.stamina + 10);
        effect('focus', player.x, player.y, { r: 65, ttl: 0.6 });
        notice('Perfect dodge · Focus grants +25% damage!', 2);
      }
      return;
    }
    const guard = player.parryAction;
    const angle = incomingAngle ?? (source ? Math.atan2(source.y - player.y, source.x - player.x) : null);
    if (guard && guard.elapsed <= guard.window + 1e-9 && angle !== null && Math.abs(angleDifference(angle, guard.angle)) <= PARRY_HALF_ANGLE) {
      player.parryAction = null;
      player.focusTime = 2.5;
      player.invulnerable = 0.2;
      if (source && state.enemies.includes(source)) {
        source.state = 'staggered';
        source.actionTimer = 0.65;
        source.attackTimer = 1.2;
        source.vx = 0;
        source.vy = 0;
        state.telegraphs = state.telegraphs.filter((mark) => mark.ownerId !== source.id);
      }
      effect('parry', player.x, player.y, { angle: guard.angle, weapon: guard.weapon, tier: guard.tier, r: 45, ttl: 0.35 });
      notice('Perfect parry · Focus grants +25% damage!', 2);
      return;
    }
    const incoming = source ? hostileDamage(damage, source) : damage;
    const reduction = Math.min(.8, TIERS[player.armorTier - 1].armor + rpgStats().armorReductionBonus);
    player.hp = Math.max(0, player.hp - Math.max(2, Math.round(incoming * (1 - reduction))));
    player.invulnerable = 0.8;
    effect('impact', player.x, player.y, { r: 30 });
    if (player.hp <= 0) {
      clearAttack();
      state.status = 'dead';
      notice('The wilds claimed this run. Your next crossing awaits.', 99);
    }
  }

  function markAttack(source, type, point, radius, delay, angle = 0) {
    const mark = { id: nextId++, ownerId: source.id, type, x: point.x, y: point.y, r: radius, angle, ttl: delay, maxTtl: delay };
    state.telegraphs.push(mark);
    return mark;
  }

  function hostileDamage(damage, source) {
    return damage * (1 + Math.max(0, (source.level ?? 1) - 1) * .018) * (1 + Math.max(0, (source.difficulty ?? 1) - 1) * .075);
  }

  function enemyProjectile(source, angle, damage, speed = 230, kind = 'bolt') {
    state.projectiles.push({ id: nextId++, owner: 'enemy', x: source.x + Math.cos(angle) * 23, y: source.y + Math.sin(angle) * 23, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: 6, damage: hostileDamage(damage, source), ttl: 3, pierce: 0, tier: state.levelIndex + 1, kind, splash: 0, hitIds: [] });
  }

  function explodeProjectile(item) {
    if (!item.splash) return;
    effect('burst', item.x, item.y, { r: item.splash, tier: item.tier, ttl: 0.45 });
    for (const enemy of state.enemies) if (!item.hitIds.includes(enemy.id) && distance(item, enemy) < item.splash + enemy.r) hitEnemy(enemy, item.damage * 0.65, Math.atan2(enemy.y - item.y, enemy.x - item.x), 'weapon', item.weapon);
    for (const prop of state.destructibles) if (!item.hitIds.includes(prop.id) && distance(item, prop) < item.splash + prop.r) hitProp(prop, item.damage * 0.65, item.tier);
    if (state.boss && !item.hitIds.includes(state.boss.id) && distance(item, state.boss) < item.splash + state.boss.r) hitBoss(item.damage * 0.65, item.weapon, Math.atan2(state.boss.y - item.y, state.boss.x - item.x));
    item.splash = 0;
  }

  function updateProjectiles(dt) {
    for (const item of state.projectiles) {
      if (item.ttl <= 0) continue;
      item.ttl -= dt;
      item.x += item.vx * dt;
      item.y += item.vy * dt;
      if (circleHitsWall(item.x, item.y, item.r)) { item.ttl = 0; effect('impact', item.x, item.y, { r: 14 }); if (item.owner === 'player') explodeProjectile(item); continue; }
      if (item.owner === 'enemy') {
        if (distance(item, state.player) < item.r + state.player.r) { damagePlayer(item.damage, null, Math.atan2(-item.vy, -item.vx)); item.ttl = 0; }
        continue;
      }
      const angle = Math.atan2(item.vy, item.vx);
      for (const prop of state.destructibles) {
        if (item.ttl <= 0 || prop.hp <= 0 || item.hitIds.includes(prop.id) || distance(item, prop) >= item.r + prop.r) continue;
        hitProp(prop, item.damage, item.tier);
        item.hitIds.push(prop.id);
        if (item.pierce-- <= 0) item.ttl = 0;
      }
      for (const enemy of state.enemies) {
        if (item.ttl <= 0 || enemy.hp <= 0 || item.hitIds.includes(enemy.id) || distance(item, enemy) >= item.r + enemy.r) continue;
        hitEnemy(enemy, item.damage, angle, 'weapon', item.weapon);
        item.hitIds.push(enemy.id);
        if (item.pierce-- <= 0) item.ttl = 0;
      }
      const boss = state.boss;
      if (item.ttl > 0 && boss && boss.state !== 'sleeping' && boss.hp > 0 && !item.hitIds.includes(boss.id) && distance(item, boss) < item.r + boss.r) {
        hitBoss(item.damage, item.weapon, angle);
        item.hitIds.push(boss.id);
        if (item.pierce-- <= 0) item.ttl = 0;
      }
      if (item.ttl <= 0) explodeProjectile(item);
    }
  }

  function updateBoss(dt) {
    const boss = state.boss;
    if (!boss || boss.state === 'sleeping' || boss.hp <= 0) return;
    boss.flash = Math.max(0, boss.flash - dt);
    const phase = boss.type === 'astralwarden' ? boss.hp / boss.maxHp < 0.34 ? 3 : boss.hp / boss.maxHp < 0.67 ? 2 : 1 : 1;
    if (phase !== boss.phase) {
      boss.phase = phase;
      effect('burst', boss.x, boss.y, { r: 120, ttl: 0.8 });
      notice(`${boss.name} · Phase ${phase}`, 2.5);
    }
    boss.actionTimer -= dt;
    if (boss.state === 'charging') {
      const hitWall = move(boss, boss.vx * dt, boss.vy * dt, true);
      if (distance(boss, state.player) < boss.r + state.player.r + 3) damagePlayer(18 + state.levelIndex * 3, boss);
      if (hitWall || boss.actionTimer <= 0) { boss.state = 'chase'; boss.actionTimer = 2.1; boss.vx = 0; boss.vy = 0; }
      return;
    }
    if (boss.state === 'windup') {
      if (boss.actionTimer > 0) return;
      const mark = boss.telegraph;
      boss.telegraph = null;
      if (boss.attackType === 'charge') {
        boss.state = 'charging';
        boss.actionTimer = 0.7;
        boss.vx = Math.cos(boss.angle) * 245;
        boss.vy = Math.sin(boss.angle) * 245;
      } else {
        if (boss.attackType === 'slam') {
          if (distance(state.player, mark) < mark.r + state.player.r) damagePlayer(hostileDamage(22 + state.levelIndex * 3, boss));
          effect('impact', mark.x, mark.y, { r: mark.r, ttl: 0.5 });
        } else {
          const count = boss.type === 'astralwarden' ? 3 + boss.phase * 2 : boss.type === 'emberwarden' ? 5 : 3;
          for (let i = 0; i < count; i++) enemyProjectile(boss, boss.angle + (i - (count - 1) / 2) * 0.16, 12 + state.levelIndex * 2, 205 + boss.phase * 12, boss.type === 'emberwarden' ? 'fire' : 'bolt');
          if (boss.type === 'astralwarden' && boss.phase === 3) for (let i = 0; i < 8; i++) enemyProjectile(boss, i / 8 * TAU, 12, 160, 'star');
        }
        boss.state = 'chase';
        boss.actionTimer = boss.type === 'astralwarden' ? 2.7 - boss.phase * 0.35 : 2.6;
      }
      return;
    }
    const melee = boss.type === 'forestwarden' || boss.type === 'drownedwarden';
    const length = distance(boss, state.player);
    boss.vx = 0; boss.vy = 0;
    if (length > (melee ? 80 : 240) || !clearLine(boss, state.player)) {
      const direction = chaseDirection(boss);
      const magnitude = Math.hypot(direction.x, direction.y) || 1;
      const speed = melee ? 44 : 38;
      boss.vx = direction.x / magnitude * speed;
      boss.vy = direction.y / magnitude * speed;
      move(boss, boss.vx * dt, boss.vy * dt);
    }
    if (boss.actionTimer > 0) return;
    boss.attackCount++;
    boss.angle = Math.atan2(state.player.y - boss.y, state.player.x - boss.x);
    boss.attackType = melee ? length < 130 ? 'slam' : 'charge' : boss.type === 'astralwarden' && boss.attackCount % 3 === 0 ? 'slam' : 'volley';
    boss.state = 'windup';
    boss.actionTimer = boss.attackType === 'charge' ? 0.85 : 1;
    const slam = boss.attackType === 'slam';
    const target = slam ? { x: state.player.x, y: state.player.y } : boss;
    boss.telegraph = markAttack(boss, slam ? 'circle' : 'line', target, slam ? 86 + boss.phase * 8 : 230, boss.actionTimer, boss.angle);
  }

  function refreshPaths(dt) {
    pathRefresh -= dt;
    const cell = tileIndex(state.player.x, state.player.y);
    if (pathRefresh > 0 && pathField && cell === pathTarget) return;
    pathTarget = cell;
    pathRefresh = 0.4;
    pathField = flood(blockedTiles(), cell);
  }

  function chaseDirection(enemy) {
    const player = state.player;
    if (clearLine(enemy, player)) return { x: player.x - enemy.x, y: player.y - enemy.y };
    const cell = tileIndex(enemy.x, enemy.y);
    const col = cell % COLS;
    const row = Math.floor(cell / COLS);
    let best = cell;
    let bestValue = pathField[cell] < 0 ? Infinity : pathField[cell];
    for (const [dc, dr] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      if (!inMap(col + dc, row + dr)) continue;
      const index = (row + dr) * COLS + col + dc;
      if (pathField[index] >= 0 && pathField[index] < bestValue) { best = index; bestValue = pathField[index]; }
    }
    const target = tileCenter(best);
    return { x: target.x - enemy.x, y: target.y - enemy.y, pathing: true };
  }

  function updateEnemies(dt) {
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0) continue;
      enemy.flash = Math.max(0, enemy.flash - dt);
      if (enemy.state === 'staggered') {
        enemy.actionTimer = Math.max(0, enemy.actionTimer - dt);
        enemy.vx = 0;
        enemy.vy = 0;
        if (enemy.actionTimer < 1e-9) { enemy.state = 'chase'; enemy.attackTimer = 1.2; }
        continue;
      }
      if (enemy.state === 'idle') {
        if (state.time >= enemy.awakeAt || distance(enemy, state.player) < 165) enemy.state = 'chase';
        else continue;
      }
      if (enemy.state === 'windup') {
        enemy.actionTimer -= dt;
        if (enemy.actionTimer <= 0) {
          if (enemy.type === 'sentry') {
            enemyProjectile(enemy, enemy.angle, ENEMY_TYPES.sentry.damage, 210 + state.levelIndex * 12);
            enemy.state = 'chase';
            enemy.attackTimer = 2.5;
          } else {
            enemy.state = 'lunging';
            enemy.actionTimer = 0.45;
            enemy.vx = Math.cos(enemy.angle) * 245;
            enemy.vy = Math.sin(enemy.angle) * 245;
          }
        }
        continue;
      }
      if (enemy.state === 'lunging') {
        enemy.actionTimer -= dt;
        const hitWall = move(enemy, enemy.vx * dt, enemy.vy * dt);
        if (distance(enemy, state.player) < enemy.r + state.player.r + 3) damagePlayer(ENEMY_TYPES.stalker.damage, enemy);
        if (enemy.state === 'lunging' && (hitWall || enemy.actionTimer <= 0)) { enemy.state = 'chase'; enemy.attackTimer = 2.8; }
        continue;
      }
      if (enemy.state === 'rolling') {
        enemy.rollTime -= dt;
        const hitWall = move(enemy, enemy.vx * dt, enemy.vy * dt, true);
        for (const prop of state.destructibles) {
          if (prop.hp > 0 && distance(enemy, prop) < enemy.r + prop.r && !enemy.hitIds.includes(prop.id)) {
            enemy.hitIds.push(prop.id);
            hitProp(prop, 90, state.player.weaponTier, true);
          }
        }
        for (const other of state.enemies) {
          if (other === enemy || other.hp <= 0 || enemy.hitIds.includes(other.id) || distance(enemy, other) > enemy.r + other.r) continue;
          enemy.hitIds.push(other.id);
          hitEnemy(other, 110, Math.atan2(enemy.vy, enemy.vx), 'shell');
          effect('impact', other.x, other.y, { r: 44 });
        }
        if (state.boss && state.boss.state !== 'sleeping' && state.boss.hp > 0 && distance(enemy, state.boss) < enemy.r + state.boss.r && !enemy.hitIds.includes(state.boss.id)) {
          enemy.hitIds.push(state.boss.id);
          hitBoss(110, null, Math.atan2(enemy.vy, enemy.vx));
        }
        if (hitWall || enemy.rollTime <= 0) killEnemy(enemy);
        continue;
      }
      enemy.attackTimer = Math.max(0, (enemy.attackTimer ?? 1) - dt);
      const targetDistance = distance(enemy, state.player);
      if ((enemy.type === 'stalker' && targetDistance < 200 || enemy.type === 'sentry' && targetDistance < 290 && clearLine(enemy, state.player)) && enemy.attackTimer <= 0) {
        enemy.state = 'windup';
        enemy.angle = Math.atan2(state.player.y - enemy.y, state.player.x - enemy.x);
        enemy.actionTimer = enemy.type === 'stalker' ? 0.6 : 0.85;
        markAttack(enemy, 'line', enemy, enemy.type === 'stalker' ? 150 : 290, enemy.actionTimer, enemy.angle);
        continue;
      }
      if (enemy.type === 'sentry' && targetDistance < 250 && clearLine(enemy, state.player)) {
        enemy.vx = 0;
        enemy.vy = 0;
        continue;
      }
      if (enemy.state === 'curled') {
        enemy.curlTime -= dt;
        if (enemy.curlTime <= 0) enemy.state = 'chase';
        continue;
      }
      // Keep ordinary contact on its incoming side instead of chasing through the player center.
      if (targetDistance <= enemy.r + state.player.r + 2) {
        enemy.vx = 0;
        enemy.vy = 0;
        damagePlayer(ENEMY_TYPES[enemy.type].damage, enemy);
        continue;
      }
      const direction = chaseDirection(enemy);
      let length = Math.hypot(direction.x, direction.y);
      if (length > 0) {
        let dx = direction.x / length;
        let dy = direction.y / length;
        for (const other of state.enemies) {
          // Do not let crowd repulsion pin two creatures against opposite sides of a narrow passage.
          if (direction.pathing) break;
          if (other === enemy || other.hp <= 0 || other.state === 'rolling') continue;
          const d = distance(enemy, other);
          const apart = enemy.r + other.r + 5;
          if (d > 0 && d < apart) { dx += (enemy.x - other.x) / d * 0.7; dy += (enemy.y - other.y) / d * 0.7; }
        }
        length = Math.hypot(dx, dy) || 1;
        const speed = ENEMY_TYPES[enemy.type].speed * (1 + state.levelIndex * 0.1);
        enemy.vx = dx / length * speed;
        enemy.vy = dy / length * speed;
        move(enemy, enemy.vx * dt, enemy.vy * dt, enemy.type === 'wisp');
      }
      if (distance(enemy, state.player) < enemy.r + state.player.r + 3) damagePlayer(ENEMY_TYPES[enemy.type].damage, enemy);
    }
  }

  function updatePickups(dt) {
    const player = state.player;
    for (const pickup of state.pickups) {
      const length = distance(pickup, player);
      if (length < 58) {
        if (pickup.type === 'loot') {
          const result = applyProfile(collectLoot(state.profile, pickup.loot));
          if (!result.ok) {
            if (!pickup.blocked) notice(result.reason === 'inventory-full' ? 'Your pack is full. The loot will wait here.' : 'This loot cannot be collected yet.');
            pickup.blocked = true;
            continue;
          }
          pickup.collected = true;
          continue;
        }
        if (pickup.type === 'salvage') player.salvage += pickup.value;
        else if (pickup.type === 'heal') {
          player.hp = Math.min(player.maxHp, player.hp + pickup.value);
          effect('heal', player.x, player.y, { r: 30, ttl: 0.5 });
        } else if (Object.hasOwn(player.resources, pickup.type)) player.resources[pickup.type] += pickup.value;
        pickup.collected = true;
      } else if (length < 115) {
        const step = Math.min(length, 225 * dt);
        pickup.x += (player.x - pickup.x) / length * step;
        pickup.y += (player.y - pickup.y) / length * step;
      }
    }
    state.pickups = state.pickups.filter((pickup) => !pickup.collected);
  }

  function step(dt, input) {
    state.time += dt;
    for (const item of state.effects) item.ttl -= dt;
    state.effects = state.effects.filter((item) => item.ttl > 0);
    state.notice.ttl = Math.max(0, state.notice.ttl - dt);
    const player = state.player;
    player.attackCooldown = Math.max(0, player.attackCooldown - dt);
    player.dashCooldown = Math.max(0, player.dashCooldown - dt);
    player.parryCooldown = Math.max(0, player.parryCooldown - dt);
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    player.specialCooldown = Math.max(0, player.specialCooldown - dt);
    // Every weapon gets the same continuation grace after its recovery ends.
    if (!player.attackAction) {
      player.comboTimer = Math.max(0, player.comboTimer - dt);
      if (player.comboTimer < 1e-9) {
        player.comboTimer = 0;
        player.comboCount = 0;
      }
    }
    player.focusTime = Math.max(0, player.focusTime - dt);
    player.dodgeWindow = Math.max(0, player.dodgeWindow - dt);
    player.foodTime = Math.max(0, player.foodTime - dt);
    player.restedTime = Math.max(0, player.restedTime - dt);
    player.staminaRegenDelay = Math.max(0, player.staminaRegenDelay - dt);
    refreshStats();
    refreshProximity();
    if (player.staminaRegenDelay <= 0) player.stamina = Math.min(player.maxStamina, player.stamina + (18 + player.bonuses.staminaRegen + rpgStats().staminaRegenBonus) * (player.restedTime > 0 ? 1.45 : 1) * dt);
    if (Number.isFinite(input.aimX) && Number.isFinite(input.aimY) && Math.hypot(input.aimX - player.x, input.aimY - player.y) > 0.01) player.facing = Math.atan2(input.aimY - player.y, input.aimX - player.x);
    let moveX = Number.isFinite(input.moveX) ? clamp(input.moveX, -1, 1) : 0;
    let moveY = Number.isFinite(input.moveY) ? clamp(input.moveY, -1, 1) : 0;
    const length = Math.hypot(moveX, moveY);
    if (length > 1) { moveX /= length; moveY /= length; }
    if (length > 0) lastMove = { x: moveX, y: moveY };
    if (length > 0 && !(Number.isFinite(input.aimX) && Number.isFinite(input.aimY))) player.facing = Math.atan2(moveY, moveX);
    if (player.dashTime > 0) {
      player.dashTime = Math.max(0, player.dashTime - dt);
      move(player, player.dashX * 470 * dt, player.dashY * 470 * dt);
    } else {
      const action = player.attackAction;
      const moveScale = player.parryAction ? 0.45 : action ? action.moveScale[action.phase] : 1;
      move(player, moveX * 155 * moveScale * dt, moveY * 155 * moveScale * dt);
    }
    refreshPaths(dt);
    if (player.parryAction) {
      const guard = player.parryAction;
      guard.elapsed = Math.min(guard.duration, guard.elapsed + dt);
      if (guard.elapsed + 1e-9 >= guard.duration) player.parryAction = null;
    }
    updateProjectiles(dt);
    updateEnemies(dt);
    updateBoss(dt);
    updateAttack(dt);
    updatePickups(dt);
    for (const mark of state.telegraphs) mark.ttl -= dt;
    state.telegraphs = state.telegraphs.filter((mark) => mark.ttl > 0 && (state.boss?.id === mark.ownerId && state.boss.hp > 0 || state.enemies.some((enemy) => enemy.id === mark.ownerId && enemy.hp > 0 && enemy.state === 'windup')));
    for (const prop of state.destructibles) prop.flash = Math.max(0, prop.flash - dt);
    removeDestroyed();
  }

  function update(dt, input = {}) {
    if (state.status === 'camp') return state;
    if (!Number.isFinite(dt) || dt <= 0) return state;
    const elapsed = Math.min(dt, 0.25);
    // Small steps keep dashes and arrows from passing through collisions.
    if (state.status === 'playing') {
      let remaining = elapsed;
      while (remaining > 0 && state.status === 'playing') {
        const action = state.player.attackAction;
        const nextBoundary = action ? !action.contactFired ? action.contactTime : action.elapsed < action.contactTime + action.activeTime ? action.contactTime + action.activeTime : action.duration : Infinity;
        const untilBoundary = action ? nextBoundary - action.elapsed : Infinity;
        const guard = state.player.parryAction;
        const untilGuardBoundary = guard ? (guard.elapsed < guard.window - 1e-9 ? guard.window : guard.duration) - guard.elapsed : Infinity;
        const slice = Math.min(remaining, 1 / 120, untilBoundary > 1e-9 ? untilBoundary : Infinity, untilGuardBoundary > 1e-9 ? untilGuardBoundary : Infinity);
        step(slice, input);
        remaining -= slice;
      }
    } else {
      for (const item of state.effects) item.ttl -= elapsed;
      state.effects = state.effects.filter((item) => item.ttl > 0);
      state.notice.ttl = Math.max(0, state.notice.ttl - elapsed);
    }
    return state;
  }

  function exportSave() {
    if (!['ready', 'playing', 'camp', 'dead', 'victory'].includes(state.status)) return null;
    const savedState = structuredClone(state);
    // Waiting input is transient; an in-progress committed action keeps its exact timeline.
    savedState.player.attackQueue = [];
    return {
      version: 2, initialSeed, activeSeed, runIndex, rngState: random.getState(), nextId,
      lastMove: { ...lastMove }, pathField: pathField === null ? null : Array.from(pathField),
      pathTarget, pathRefresh, state: savedState,
    };
  }

  function restoreSave(record) {
    try {
      let restored = structuredClone(record);
      if (restored?.version === 1) restored = migrateSaveV1(restored);
      if (!validSaveV2(restored)) return false;
      const restoredPaths = restored.pathField === null ? null : Int16Array.from(restored.pathField);
      const restoredRandom = makeRandom(restored.rngState);
      const boss = restored.state.boss;
      if (boss.telegraph) boss.telegraph = restored.state.telegraphs.find((mark) => mark.id === boss.telegraph.id) ?? boss.telegraph;
      // Everything above can fail without touching the live expedition or its private cursors.
      Object.assign(state, restored.state);
      initialSeed = restored.initialSeed;
      activeSeed = restored.activeSeed;
      runIndex = restored.runIndex;
      random = restoredRandom;
      nextId = restored.nextId;
      lastMove = restored.lastMove;
      pathField = restoredPaths;
      pathTarget = restored.pathTarget;
      pathRefresh = restored.pathRefresh;
      loadoutCache = null;
      syncProfile();
      return true;
    } catch {
      return false;
    }
  }

  state.player = makePlayer();
  syncProfile();
  loadLevel(0);
  state.player.invulnerable = 0;
  notice('A small adventure. A wild way home.', 99);

  return {
    get state() { return state; },
    startRun, newLevel, update, attack, clearAttackBuffer, dash, interact, upgrade, switchWeapon, getUpgradeCost,
    special, parry, eatFood, craft, getCraftRequirements, getUpgradeRequirements, chooseRelic, continueExpedition,
    equipGear, socketPower, selectPower, buyDemo, grantDemoGems, equipCosmetic, salvageItem, upgradeItem,
    getProfile: () => structuredClone(state.profile),
    exportSave, restoreSave, snapshot: () => structuredClone(state),
  };
}
