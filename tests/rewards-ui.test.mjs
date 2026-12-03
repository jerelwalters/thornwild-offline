import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeStepRewards, createRewardFeed, formatRewardEntry } from '../dist/rewards-ui.js';
import { createGame } from '../dist/engine.js';
import { createProfile, collectLoot, MAX_INVENTORY } from '../dist/progression.js';

const clone = value => structuredClone(value);
const weapon = (id, family = 'sword', level = 1) => ({ id, kind: 'weapon', family, level, materialTier: 1, rarity: 'common', sockets: [null] });
const power = (id, powerId = 'cinder-sigil', level = 1) => ({ id, kind: 'power', powerId, level });
function reward(before, { copper = 0, xp = 0, items = [] } = {}) {
  const after = clone(before); after.wallet.copper += copper; after.characterXP += xp; after.inventory.push(...clone(items)); return after;
}

test('step summaries include only positive earned coins/character XP and genuinely new copied item IDs', () => {
  const before = createProfile(), after = reward(before, { copper: 10, xp: 10, items: [weapon('item-1'), power('item-2')] });
  after.wallet.gems += 500; after.weaponXP.bow = 20; after.gatheringXP = 3;
  after.inventory[0].level = 2;
  const frozenBefore = clone(before), frozenAfter = clone(after), summary = summarizeStepRewards(before, after);
  assert.deepEqual(summary, { copper: 10, characterXP: 10, items: [weapon('item-1'), power('item-2')], itemCount: 2 });
  assert.deepEqual(before, frozenBefore); assert.deepEqual(after, frozenAfter);
  summary.items[0].sockets[0] = 'changed'; summary.items[1].level = 150;
  assert.deepEqual(after, frozenAfter, 'A returned descriptor cannot mutate the live profile');
  const spent = clone(before); spent.wallet.copper = 0; spent.wallet.gems += 100; spent.weaponXP.sword = 50; spent.inventory[0].level = 20;
  assert.equal(summarizeStepRewards(before, spent), null);
  assert.equal(summarizeStepRewards(after, before), null, 'Losses and removal never become positive earnings');
  assert.equal(summarizeStepRewards(before, before), null);
  for (const bad of [null, {}, [], { ...before, characterXP: Infinity }]) assert.equal(summarizeStepRewards(bad, after), null);
  assert.equal(summarizeStepRewards(before, { ...after, wallet: { ...after.wallet, copper: 10.5 } }), null, 'Coins remain exact integers');
});

test('compact text shows exact denominations, two bounded item labels, extra count and XP without arbitrary item names', () => {
  const items = [weapon('item-1', 'sword', 100), power('item-2', 'cinder-sigil', 100), ...Array.from({ length: 118 }, (_, i) => weapon(`extra-${i}`, 'staff', 150))];
  items[0].name = 'x'.repeat(10000);
  assert.equal(formatRewardEntry({ copper: 20304, characterXP: 50, items, itemCount: 120 }), '+2g 3s 4c · Sword Lv100 · Cinder Sigil Lv100 · +118 more · +50 XP');
  assert.equal(formatRewardEntry({ copper: 10, characterXP: 10, items: [], itemCount: 0 }), '+10c · +10 XP');
  assert.equal(formatRewardEntry(null), ''); assert.equal(formatRewardEntry({}), '');
});

test('nearby reward steps coalesce exact totals inside a fixed burst, preserve copies and freeze at the same world time', () => {
  const feed = createRewardFeed(), a = createProfile(), b = reward(a, { copper: 10, xp: 10, items: [weapon('item-1')] });
  const c = reward(b, { copper: 20, xp: 50, items: [power('item-2'), weapon('item-3', 'bow')] });
  assert.equal(feed.record(a, b, 1), true); assert.equal(feed.record(b, c, 1.5), true);
  const rows = feed.entries(1.5); assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { id: 1, copper: 30, characterXP: 60, items: [weapon('item-1'), power('item-2')], itemCount: 3,
    createdAt: 1, updatedAt: 1.5, expiresAt: 5 });
  assert.equal(formatRewardEntry(rows[0]), '+30c · Sword Lv1 · Cinder Sigil Lv1 · +1 more · +60 XP');
  rows[0].items[0].sockets[0] = 'changed'; rows[0].copper = 999;
  const frozen = feed.entries(1.5);
  for (let frame = 0; frame < 120; frame++) assert.deepEqual(feed.entries(1.5), frozen, 'Paused rendering cannot age, animate or duplicate rewards');
  const d = reward(c, { copper: 1 }); feed.record(c, d, 1.7);
  assert.equal(feed.entries(1.7).length, 2, 'The original creation window bounds a continuous burst');
  assert.equal(feed.entries(5)[0].copper, 1, 'A row expires at its exact world-time deadline');
});

test('the queue is bounded, rejects invalid clocks, clears on world rewind and never seeds from existing owned progress', () => {
  const feed = createRewardFeed(); let before = createProfile();
  assert.deepEqual(feed.entries(400), [], 'Constructing a feed never announces existing ownership');
  feed.clear();
  for (let i = 0; i < 6; i++) { const after = reward(before, { copper: i + 1 }); feed.record(before, after, i * .7); before = after; }
  assert.deepEqual(feed.entries(3.5).map(entry => entry.copper), [4, 5, 6]);
  const frozen = feed.entries(3.5);
  assert.equal(feed.record(before, reward(before, { copper: 1 }), NaN), false);
  assert.deepEqual(feed.entries(3.5), frozen);
  assert.deepEqual(feed.entries(0), [], 'A new map clock cannot retain the previous crossing’s rewards');
  feed.record(before, reward(before, { xp: 10 }), .01); feed.clear(); assert.deepEqual(feed.entries(.01), []);
  const copyFeed = createRewardFeed({ maxEntries: 999, maxShownItems: 999 });
  for (let i = 0; i < 5; i++) copyFeed.record(createProfile(), reward(createProfile(), { copper: 1 }), i);
  assert.equal(copyFeed.entries(4).length, 3, 'Options cannot make mobile text/queue size unbounded');
});

function arena(game = createGame(816)) {
  game.startRun(); const s = game.state, p = s.player;
  s.map.tiles = s.map.tiles.map((_, i) => i % s.map.cols === 0 || i % s.map.cols === s.map.cols - 1 || i < s.map.cols || i >= s.map.cols * (s.map.rows - 1) ? 1 : 0);
  s.enemies = []; s.destructibles = []; s.pickups = []; s.projectiles = []; s.effects = []; s.telegraphs = [];
  Object.assign(p, { x: 200, y: 200, facing: 0, invulnerable: 999 });
  s.kills = s.quota; Object.assign(s.boss, { state: 'chase', x: 245, y: 200, hp: 1, maxHp: 1, actionTimer: 100 });
  return { game, s, p };
}

test('a real nearby Warden kill and same-step auto-pickup create one earned summary without changing saves, RNG or next steps', () => {
  const { game, s } = arena(), feed = createRewardFeed();
  assert.equal(game.attack(), true);
  const control = createGame(99); assert.equal(control.restoreSave(JSON.parse(JSON.stringify(game.exportSave()))), true);
  let records = 0;
  for (let frame = 0; frame < 20; frame++) {
    const before = s.profile; game.update(.01); control.update(.01);
    const saved = game.exportSave(); if (feed.record(before, s.profile, s.time)) records++;
    feed.entries(s.time);
    assert.deepEqual(game.exportSave(), saved, 'Presentation cannot mutate the authoritative record');
    assert.deepEqual(game.exportSave(), control.exportSave(), 'Reward presentation cannot consume RNG or alter simulation continuation');
  }
  assert.equal(records, 1); assert.equal(s.pickups.some(pickup => pickup.type === 'loot'), false);
  const rows = feed.entries(s.time); assert.equal(rows.length, 1);
  assert.equal(rows[0].copper, 50); assert.equal(rows[0].characterXP, 50); assert.equal(rows[0].itemCount, 2);
  assert.deepEqual(rows[0].items.map(item => item.id), s.profile.inventory.slice(5).map(item => item.id));
});

test('full-pack kills show earned XP only, then one actual collection after salvage reports loot without counting menu coins', () => {
  const game = createGame(820), filled = collectLoot(game.state.profile, { copper: 0,
    items: Array.from({ length: MAX_INVENTORY - 5 }, () => ({ kind: 'power', powerId: 'flow-knot', level: 1 })) });
  assert.equal(filled.ok, true); game.state.profile = filled.profile;
  const { s } = arena(game), feed = createRewardFeed(); game.attack();
  for (let frame = 0; frame < 12; frame++) { const before = s.profile; game.update(.01); feed.record(before, s.profile, s.time); }
  assert.equal(s.pickups.find(pickup => pickup.type === 'loot').blocked, true);
  let row = feed.entries(s.time)[0]; assert.equal(row.characterXP, 50); assert.equal(row.copper, 0); assert.equal(row.itemCount, 0);
  assert.equal(game.salvageItem(s.profile.inventory.at(-1).id).ok, true);
  assert.equal(game.salvageItem(s.profile.inventory.at(-1).id).ok, true);
  assert.equal(s.profile.wallet.copper, 10);
  assert.equal(feed.entries(s.time)[0].copper, 0, 'Menu commands are never passed through the step collector');
  let collections = 0;
  for (let frame = 0; frame < 12; frame++) { const before = s.profile; game.update(.01); if (feed.record(before, s.profile, s.time)) collections++; }
  assert.equal(collections, 1);
  row = feed.entries(s.time)[0]; assert.equal(row.copper, 50); assert.equal(row.itemCount, 2); assert.equal(row.characterXP, 50);
  assert.equal(s.profile.wallet.copper, 60); assert.equal(s.pickups.some(pickup => pickup.type === 'loot'), false);
});
