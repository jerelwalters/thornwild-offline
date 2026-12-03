import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, BIOMES, TIERS, WEAPONS, RECIPES, RELICS, TILE_SIZE } from '../dist/engine.js';
import { getAttackProfile, getAttackPose } from '../dist/combat.js';
import { MAX_XP, getWeaponProgress } from '../dist/progression.js';

// Material fixtures now belong to the equipped inventory item. Use the real
// equip command to refresh derived player stats without inventing a global tier.
function setMaterial(game, tier, type = game.state.player.weapon) {
  const profile = structuredClone(game.state.profile);
  const id = type === 'armor' ? profile.equipped.armor : profile.equipped.weapons[type];
  profile.inventory.find(item => item.id === id).materialTier = tier;
  game.state.profile = profile;
  assert.equal(game.equipGear(id).ok, true);
}

function advance(game, seconds, input = {}) {
  let remaining = seconds;
  while (remaining > 1e-8) {
    const dt = Math.min(remaining, 0.1);
    game.update(dt, input);
    remaining -= dt;
  }
}

function releaseAttack(game) {
  const action = game.state.player.attackAction;
  assert.ok(action, 'An attack is committed before advancing to contact');
  advance(game, Math.max(0, action.contactTime - action.elapsed) + 1e-6);
  assert.equal(action.contactFired, true);
}

function openArena(game) {
  const state = game.state;
  const { cols, rows } = state.map;
  state.map.tiles = Array.from({ length: cols * rows }, (_, i) => {
    const x = i % cols;
    const y = Math.floor(i / cols);
    return x === 0 || y === 0 || x === cols - 1 || y === rows - 1 ? 1 : 0;
  });
  state.enemies = [];
  state.destructibles = [];
  state.pickups = [];
  state.projectiles = [];
  state.structures = [];
  state.telegraphs = [];
  Object.assign(state.player, { x: 200, y: 200, facing: 0, attackCooldown: 0, attackAction: null, attackQueue: [], parryAction: null, parryCooldown: 0, dashCooldown: 0, dashTime: 0, invulnerable: 0, stamina: state.player.maxStamina, staminaRegenDelay: 0, comboCount: 0, comboTimer: 0, specialCooldown: 0, dodgeWindow: 0, focusTime: 0 });
  return state;
}

function enemy(id, type, x, y, hp = 38) {
  return { id, type, x, y, r: type === 'shellback' ? 15 : 12, hp, maxHp: hp, state: 'idle', awakeAt: 1e9, vx: 0, vy: 0, flash: 0, curlTime: 0, rollTime: 0, hitIds: [] };
}

function prop(id, type, x, y) {
  const stats = { crate: [22, 1, 14], rock: [56, 2, 17], crystal: [76, 3, 15] }[type];
  return { id, type, x, y, hp: stats[0], maxHp: stats[0], requiredTier: stats[1], r: stats[2], flash: 0 };
}

function assertConnected(state) {
  const { cols, rows, tiles } = state.map;
  const cell = (point) => Math.floor(point.y / TILE_SIZE) * cols + Math.floor(point.x / TILE_SIZE);
  const blocked = tiles.map(Boolean);
  for (const item of state.destructibles) blocked[cell(item)] = true;
  const start = cell(state.player);
  assert.equal(blocked[start], false, 'Spawn is passable');
  const reachable = new Set([start]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    const x = current % cols;
    const y = Math.floor(current / cols);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      const next = ny * cols + nx;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || blocked[next] || reachable.has(next)) continue;
      reachable.add(next);
      queue.push(next);
    }
  }
  assert.ok(reachable.has(cell(state.exit)), 'Waygate is reachable with every prop intact');
  for (let i = 0; i < blocked.length; i++) if (!blocked[i]) assert.ok(reachable.has(i), `Floor cell ${i} is reachable`);
  for (const creature of state.enemies) assert.ok(reachable.has(cell(creature)), 'Enemy spawns on reachable floor');
}

test('ready scene is populated and frozen; snapshots cannot mutate the simulation', () => {
  const game = createGame('brothers-dream');
  assert.equal(game.state.status, 'ready');
  assert.equal(game.state.biome.name, BIOMES[0].name);
  assert.equal(game.state.enemies.length, 8);
  assert.equal(game.state.destructibles.length, 31);
  assert.equal(game.state.boss.state, 'sleeping');
  const before = game.snapshot();
  game.update(0.25, { moveX: 1 });
  assert.equal(game.state.time, 0);
  assert.equal(game.state.player.x, before.player.x);
  assert.equal(game.attack(), false);
  assert.equal(game.dash(), false);
  before.player.hp = 1;
  before.map.tiles[0] = 0;
  assert.equal(game.state.player.hp, 100);
  assert.equal(game.state.map.tiles[0], 1);
});

test('seeds reproduce complete runs and restarts vary deterministically', () => {
  const a = createGame(617);
  const b = createGame(617);
  assert.deepEqual(a.snapshot(), b.snapshot());
  const preview = a.snapshot();
  a.startRun();
  b.startRun();
  assert.deepEqual(a.state.map, preview.map, 'First expedition matches the scene shown before starting');
  assert.deepEqual(a.state.destructibles, preview.destructibles);
  assert.deepEqual(a.snapshot(), b.snapshot());
  const firstMap = a.snapshot().map;
  a.startRun();
  b.startRun();
  assert.notEqual(a.state.seed, 617);
  assert.notDeepEqual(a.state.map, firstMap, 'A new expedition has a new map');
  assert.deepEqual(a.snapshot(), b.snapshot(), 'The sequence of fresh expeditions is still deterministic');
});

test('generated maps stay connected with props intact across seeds and all biomes', () => {
  for (let seed = 0; seed < 18; seed++) {
    const game = createGame(seed * 9871);
    game.startRun();
    for (let level = 0; level < BIOMES.length; level++) {
      if (level) game.newLevel();
      const state = game.state;
      assert.equal(state.levelIndex, level);
      assert.equal(state.enemies.length, [8, 10, 12, 14, 16][level]);
      assert.equal(state.destructibles.filter((item) => item.type === 'crate').length, 12);
      assert.equal(state.player.x, 14.5 * TILE_SIZE);
      assert.equal(state.player.y, 10.5 * TILE_SIZE);
      for (const creature of state.enemies) assert.ok(Math.hypot(creature.x - state.player.x, creature.y - state.player.y) >= 260);
      assertConnected(state);
    }
  }
});

test('movement normalizes diagonals, follows aim, and cannot cross a wall', () => {
  const straight = createGame(1);
  straight.startRun();
  openArena(straight);
  advance(straight, 1, { moveX: 1 });
  assert.ok(Math.abs(straight.state.player.x - 355) < 0.01);
  assert.equal(straight.state.player.facing, 0, 'Movement supplies facing without a pointer');

  const diagonal = createGame(1);
  diagonal.startRun();
  openArena(diagonal);
  advance(diagonal, 1, { moveX: 1, moveY: 1 });
  assert.ok(Math.abs(Math.hypot(diagonal.state.player.x - 200, diagonal.state.player.y - 200) - 155) < 0.01);
  diagonal.update(0.01, { aimX: diagonal.state.player.x - 100, aimY: diagonal.state.player.y });
  assert.ok(Math.abs(diagonal.state.player.facing - Math.PI) < 0.01);

  const state = straight.state;
  state.player.x = 100;
  state.player.y = 100;
  for (let row = 1; row < state.map.rows - 1; row++) state.map.tiles[row * state.map.cols + 4] = 1;
  advance(straight, 1, { moveX: 1 });
  assert.ok(state.player.x + state.player.r <= 160.01);
  assert.equal(straight.dash(), true);
  advance(straight, 0.25, { moveX: 1 });
  assert.ok(state.player.x + state.player.r <= 160.01, 'Fast dash preserves collision');
});

test('opening enemies remain distant and awaken gradually', () => {
  const game = createGame(55);
  game.startRun();
  const positions = game.state.enemies.map(({ x, y }) => ({ x, y }));
  advance(game, 3);
  assert.ok(game.state.enemies.every((item) => item.state === 'idle'));
  assert.deepEqual(game.state.enemies.map(({ x, y }) => ({ x, y })), positions);
  advance(game, 2);
  const awake = game.state.enemies.filter((item) => item.state === 'chase').length;
  assert.ok(awake > 0 && awake < game.state.quota, 'The whole map does not rush the player at once');
  assert.equal(game.state.player.hp, 100);
});

test('creatures navigate intact procedural obstacles instead of becoming stranded at corners', () => {
  for (const seed of [0, 1, 2]) {
    const game = createGame(seed);
    game.startRun();
    for (let level = 0; level < BIOMES.length; level++) {
      if (level) game.newLevel();
      const state = game.state;
      // Isolate navigation from combat death while preserving each generated map and enemy.
      state.player.invulnerable = 1000;
      advance(game, 60);
      assert.equal(state.enemies.length, state.quota);
      for (const creature of state.enemies) {
        const engagementRange = creature.type === 'sentry' ? 290 : creature.type === 'stalker' ? 200 : 125;
        assert.ok(Math.hypot(creature.x - state.player.x, creature.y - state.player.y) < engagementRange, `Seed ${seed}, biome ${level}: ${creature.type} reached attack range`);
      }
    }
  }
});

test('sword hits the facing arc, respects recovery, and cannot hit through static walls', () => {
  const game = createGame(2);
  game.startRun();
  const state = openArena(game);
  state.enemies = [enemy(10001, 'slime', 260, 200), enemy(10002, 'slime', 140, 200)];
  assert.equal(game.attack(), true);
  releaseAttack(game);
  assert.equal(state.enemies[0].hp, 16);
  assert.equal(state.enemies[1].hp, 38);
  assert.equal(game.attack({ buffer: false }), false);
  assert.equal(state.enemies[0].hp, 16, 'Holding attack cannot skip the cooldown');
  advance(game, 0.34);
  assert.equal(game.attack(), true);
  releaseAttack(game);
  assert.equal(state.kills, 1);
  assert.equal(state.enemies.length, 1);
  assert.equal(state.enemies[0].id, 10002);

  openArena(game);
  state.player.x = 180;
  state.player.y = 220;
  state.map.tiles[5 * state.map.cols + 5] = 1;
  state.enemies = [enemy(10003, 'slime', 260, 220)];
  game.attack();
  releaseAttack(game);
  assert.equal(state.enemies[0].hp, 38);
});

test('shellback curls, launches on the second strike, and knocks out another creature', () => {
  const game = createGame(3);
  game.startRun();
  const state = openArena(game);
  state.enemies = [enemy(11001, 'shellback', 250, 200, 60), enemy(11002, 'slime', 335, 200)];
  game.attack();
  releaseAttack(game);
  assert.equal(state.enemies[0].state, 'curled');
  assert.equal(state.kills, 0);
  advance(game, 0.34);
  game.attack();
  releaseAttack(game);
  assert.equal(state.enemies[0].state, 'rolling');
  advance(game, 0.3);
  assert.equal(state.kills, 1);
  assert.ok(!state.enemies.some((item) => item.id === 11002));
  advance(game, 3);
  assert.equal(state.enemies.length, 0);
  assert.equal(state.kills, 2, 'An unimpeded launched shell eventually counts as cleared');
});

test('destruction requires the correct material, while hammer harvests efficiently', () => {
  const game = createGame(4);
  game.startRun();
  const state = openArena(game);
  state.destructibles = [prop(12001, 'rock', 250, 200)];
  game.attack();
  releaseAttack(game);
  assert.equal(state.destructibles[0].hp, 56, 'Iron cannot wear down steel-gated stone');
  assert.match(state.notice.text, /Steel/);
  advance(game, 0.4);
  game.switchWeapon('hammer');
  setMaterial(game, 2);
  game.attack();
  releaseAttack(game);
  assert.equal(state.destructibles.length, 0, 'Steel hammer shatters stone in one hit');
  advance(game, 0.1);
  assert.equal(state.player.salvage, 8, 'Nearby harvests are picked up automatically, with a hammer bonus');
  state.destructibles = [prop(12002, 'crystal', 250, 200)];
  advance(game, 0.7);
  game.attack();
  releaseAttack(game);
  assert.equal(state.destructibles[0].hp, 76, 'Steel cannot destroy mythril-gated crystal');
  advance(game, 0.7);
  setMaterial(game, 3);
  game.attack();
  releaseAttack(game);
  assert.equal(state.destructibles.length, 0);
});

test('bow travels to a distant target, steel pierces, and mythril fires a spread', () => {
  const game = createGame(5);
  game.startRun();
  const state = openArena(game);
  game.switchWeapon('bow');
  state.enemies = [enemy(13001, 'slime', 500, 200)];
  game.attack();
  assert.equal(state.enemies[0].hp, 38, 'Ranged damage occurs on collision, not when fired');
  advance(game, 0.65);
  assert.ok(Math.abs(state.enemies[0].hp - 18.2) < 0.001);

  openArena(game);
  setMaterial(game, 2);
  state.enemies = [enemy(13002, 'slime', 300, 200, 20), enemy(13003, 'slime', 370, 200, 20), enemy(13004, 'slime', 440, 200, 20)];
  game.attack();
  advance(game, 0.6);
  assert.equal(state.kills, 2);
  assert.deepEqual(state.enemies.map((item) => item.id), [13004], 'Steel arrow pierces exactly one additional target');

  openArena(game);
  setMaterial(game, 3);
  game.attack();
  releaseAttack(game);
  assert.equal(state.projectiles.length, 3);
  assert.equal(new Set(state.projectiles.map((item) => Math.atan2(item.vy, item.vx))).size, 3);
  assert.equal(game.switchWeapon('sword'), true);
  assert.equal(state.player.weaponTier, 1, 'Each equipped family now retains its own material instead of inheriting the bow item');
  assert.equal(game.attack({ buffer: false }), false, 'Switching cannot bypass the current weapon recovery');
});

test('mythril melee powers add sword waves and an all-around hammer strike', () => {
  const game = createGame(6);
  game.startRun();
  const state = openArena(game);
  setMaterial(game, 3);
  game.attack();
  releaseAttack(game);
  assert.equal(state.projectiles.length, 1);
  assert.equal(state.projectiles[0].kind, 'wave');
  advance(game, 0.3);
  state.projectiles = [];
  game.switchWeapon('hammer');
  setMaterial(game, 3);
  state.enemies = [enemy(14001, 'slime', 120, 200), enemy(14002, 'slime', 280, 200)];
  game.attack();
  releaseAttack(game);
  assert.equal(state.enemies.length, 0, 'Mythril hammer reaches both sides of the player');
  assert.equal(state.kills, 2);
});

test('forging spends exposed resource costs once, stays independent, and reaches all five tiers', () => {
  const game = createGame(7);
  game.startRun();
  const state = openArena(game);
  assert.equal(game.getUpgradeCost('weapon'), 14);
  assert.equal(game.upgrade('weapon'), false);
  state.player.salvage = 1000;
  Object.assign(state.player.resources, { wood: 1000, stone: 1000, ore: 1000 });
  assert.equal(game.upgrade('weapon'), false, 'Materials alone do not replace a forge');
  state.structures.push({ id: 20000, type: 'forge', x: 240, y: 200, r: 16 });
  const requirements = game.getUpgradeRequirements('weapon');
  assert.equal(requirements.salvage, 14);
  assert.equal(requirements.requiresForge, true);
  assert.equal(game.upgrade('weapon'), true);
  assert.equal(state.player.salvage, 986);
  assert.equal(state.player.resources.wood, 1000 - requirements.wood);
  assert.equal(state.player.resources.stone, 1000 - requirements.stone);
  assert.equal(state.player.resources.ore, 1000 - requirements.ore);
  assert.equal(state.player.weaponTier, 2);
  assert.equal(state.player.armorTier, 1);
  assert.equal(game.getUpgradeCost('weapon'), 32);
  assert.equal(game.upgrade('weapon'), true);
  assert.equal(state.player.salvage, 954);
  assert.equal(game.getUpgradeCost('weapon'), 46);
  assert.equal(game.upgrade('weapon'), true);
  assert.equal(game.getUpgradeCost('weapon'), 58);
  assert.equal(game.upgrade('weapon'), true);
  assert.equal(state.player.weaponTier, 5);
  assert.equal(game.getUpgradeCost('weapon'), null);
  assert.equal(game.upgrade('weapon'), false);
  assert.equal(state.player.salvage, 850);
  state.player.hp = 75;
  assert.equal(game.upgrade('armor'), true);
  assert.equal(state.player.salvage, 838);
  assert.equal(state.player.maxHp, 120);
  assert.equal(state.player.hp, 110);
  assert.equal(TIERS[state.player.armorTier - 1].name, 'Steel');
  assert.equal(game.upgrade('invalid'), false);
});

test('auto pickup collects salvage and healing and never exceeds maximum health', () => {
  const game = createGame(8);
  game.startRun();
  const state = openArena(game);
  state.player.hp = 90;
  state.pickups = [{ id: 15001, type: 'salvage', x: 245, y: 200, value: 11, r: 5 }, { id: 15002, type: 'heal', x: 200, y: 260, value: 18, r: 7 }];
  advance(game, 0.1);
  assert.equal(state.player.salvage, 11);
  assert.equal(state.player.hp, 100);
  assert.equal(state.pickups.length, 0);
});

test('armor reduces contact damage, immunity prevents frame damage, and dash protects', () => {
  const game = createGame(9);
  game.startRun();
  const state = openArena(game);
  setMaterial(game, 3, 'armor');
  state.enemies = [enemy(16001, 'slime', 215, 200)];
  game.update(0.01);
  assert.equal(state.player.hp, 95);
  advance(game, 0.2);
  assert.equal(state.player.hp, 95, 'A contact is not applied every frame');
  state.player.invulnerable = 0;
  game.update(0.01, { moveX: 1 });
  state.player.hp = 95;
  state.player.invulnerable = 0;
  assert.equal(game.dash(), true);
  assert.equal(game.dash(), false);
  game.update(0.01, { moveX: 1 });
  assert.equal(state.player.hp, 95);
  assert.ok(state.player.dashCooldown > 1.3);
});

test('quota awakens a warden; boss defeat and camp choices gate a complete five-biome expedition', () => {
  const game = createGame(10);
  game.startRun();
  const state = game.state;
  state.player.x = state.exit.x;
  state.player.y = state.exit.y;
  assert.equal(game.interact(), false);
  assert.equal(state.levelIndex, 0);
  setMaterial(game, 2);
  setMaterial(game, 2, 'armor');
  state.player.salvage = 30;
  for (let level = 0; level < BIOMES.length; level++) {
    openArena(game);
    state.enemies = Array.from({ length: state.quota }, (_, i) => enemy(17000 + level * 100 + i, 'slime', 250, 190 + i * 2, 1));
    assert.equal(game.attack(), true);
    releaseAttack(game);
    assert.equal(state.kills, state.quota);
    assert.equal(state.exit.active, false, 'Clearing ordinary creatures cannot bypass the warden');
    assert.equal(state.boss.state, 'chase');
    assert.equal(state.enemies.length, 0);
    state.player.x = state.exit.x;
    state.player.y = state.exit.y;
    assert.equal(game.interact(), false, 'The living warden keeps extraction locked');
    Object.assign(state.player, { x: 200, y: 200, facing: 0 });
    Object.assign(state.boss, { x: 255, y: 200, hp: 1 });
    advance(game, 0.4);
    assert.equal(game.attack(), true);
    releaseAttack(game);
    assert.equal(state.bossDefeated, true);
    assert.equal(state.exit.active, true);
    state.player.x = state.exit.x;
    state.player.y = state.exit.y;
    assert.equal(game.interact(), true);
    if (level < BIOMES.length - 1) {
      assert.equal(state.status, 'camp');
      assert.equal(state.camp.options.length, 3);
      assert.equal(game.continueExpedition(), false, 'A relic choice is required');
      const frozen = game.snapshot();
      game.update(0.25, { moveX: 1 });
      assert.deepEqual(game.snapshot(), frozen, 'Camp freezes every world timer and actor');
      const choice = state.camp.options[0].id;
      assert.equal(game.chooseRelic(choice), true);
      assert.equal(game.chooseRelic(choice), false, 'Each camp grants one choice');
      assert.equal(game.continueExpedition(), true);
      assert.equal(state.levelIndex, level + 1);
      assert.equal(state.biome.name, BIOMES[level + 1].name);
      assert.equal(state.player.weaponTier, 2);
      assert.equal(state.player.armorTier, 2);
      assert.equal(state.exit.active, false);
      assert.equal(state.kills, 0);
      assert.equal(state.boss.state, 'sleeping');
    }
  }
  assert.equal(state.status, 'victory');
  assert.equal(game.attack(), false);
  assert.equal(game.interact(), false);
});

test('lethal contact ends the simulation and a new expedition resets run supplies', () => {
  const game = createGame(11);
  game.startRun();
  const state = openArena(game);
  state.player.hp = 1;
  state.player.salvage = 99;
  state.enemies = [enemy(18001, 'slime', 215, 200)];
  game.update(0.01);
  assert.equal(state.status, 'dead');
  assert.equal(state.player.hp, 0);
  const time = state.time;
  game.update(0.2, { moveX: 1 });
  assert.equal(state.time, time);
  game.startRun();
  assert.equal(state.status, 'playing');
  assert.equal(state.player.hp, 100);
  assert.equal(state.player.salvage, 0);
  assert.equal(state.player.weaponTier, 1);
  assert.equal(state.enemies.length, 8);
});

test('all twenty material and weapon combinations produce real attacks', () => {
  assert.equal(TIERS.length, 5);
  assert.equal(Object.keys(WEAPONS).length, 4);
  for (let tier = 1; tier <= TIERS.length; tier++) {
    for (const name of Object.keys(WEAPONS)) {
      const game = createGame(100 + tier);
      game.startRun();
      const state = openArena(game);
      game.switchWeapon(name);
      setMaterial(game, tier);
      const target = enemy(21001, 'slime', name === 'bow' || name === 'staff' ? 340 : 260, 200, 1000);
      target.state = 'curled';
      target.curlTime = 100;
      state.enemies = [target];
      assert.equal(game.attack(), true, `${TIERS[tier - 1].name} ${name} attacks`);
      advance(game, 0.5);
      assert.ok(target.hp < 1000, `${TIERS[tier - 1].name} ${name} damages its target`);
      assert.ok(state.player.stamina < state.player.maxStamina);
      assert.equal(state.player.weaponTier, tier);
    }
  }
});

test('stamina costs are atomic and recovery waits until the player catches their breath', () => {
  const game = createGame(301);
  game.startRun();
  const state = openArena(game);
  game.attack();
  assert.equal(state.player.stamina, 92);
  advance(game, 0.5);
  assert.equal(state.player.stamina, 92, 'No recovery before the 0.6 second delay');
  advance(game, 0.2);
  assert.ok(state.player.stamina > 92 && state.player.stamina < 95);
  state.player.stamina = 0;
  state.player.attackCooldown = 0;
  const count = state.player.comboCount;
  assert.equal(game.attack(), false);
  assert.equal(game.dash(), false);
  assert.equal(game.special(), false);
  assert.equal(state.player.attackCooldown, 0);
  assert.equal(state.player.dashCooldown, 0);
  assert.equal(state.player.specialCooldown, 0);
  assert.equal(state.player.comboCount, count);
  assert.equal(state.player.stamina, 0);
  advance(game, 10);
  assert.equal(state.player.stamina, 100, 'Recovery caps at maximum stamina');
});

test('three timely strikes create a stronger finisher and an idle interval resets the combo', () => {
  const game = createGame(302);
  game.startRun();
  const state = openArena(game);
  const target = enemy(22001, 'slime', 250, 200, 1000);
  target.state = 'curled'; target.curlTime = 100;
  state.enemies = [target];
  game.attack();
  assert.equal(state.player.comboCount, 1);
  releaseAttack(game);
  assert.equal(target.hp, 978);
  advance(game, 0.34);
  game.attack();
  assert.equal(state.player.comboCount, 2);
  releaseAttack(game);
  assert.equal(target.hp, 956);
  advance(game, 0.34);
  game.attack();
  assert.equal(state.player.comboCount, 3);
  releaseAttack(game);
  assert.ok(Math.abs(target.hp - (956 - 22 * 1.65)) < 0.0001);
  assert.ok(state.effects.some((item) => item.type === 'combo'));
  advance(game, state.player.attackAction.duration - state.player.attackAction.elapsed + 1.2);
  assert.equal(state.player.comboCount, 0);
  game.attack();
  assert.equal(state.player.comboCount, 1);
});

test('each weapon special spends stamina, has a cooldown, and creates its distinct action', () => {
  for (const name of Object.keys(WEAPONS)) {
    const game = createGame(303);
    game.startRun();
    const state = openArena(game);
    game.switchWeapon(name);
    state.player.hp = 70;
    state.enemies = [enemy(23001, 'slime', 270, 200, 1000)];
    assert.equal(game.special(), true);
    assert.equal(state.player.stamina, 70);
    assert.equal(state.player.specialCooldown, 7);
    assert.equal(game.special(), false);
    assert.equal(state.player.stamina, 70, 'A rejected ability never charges stamina');
    if (name === 'bow') {
      assert.equal(state.projectiles.length, 5);
      advance(game, 0.3);
    }
    assert.ok(state.enemies[0].hp < 1000);
    if (name === 'staff') assert.equal(state.player.hp, 82);
    assert.ok(state.effects.some((item) => item.type === 'ability'));
  }
});

test('an attack intersecting the dodge window grants focus once and empowers the next attack', () => {
  const game = createGame(304);
  game.startRun();
  const state = openArena(game);
  state.projectiles = [{ id: 24001, owner: 'enemy', x: 203, y: 200, vx: 0, vy: 0, r: 6, damage: 12, ttl: 1 }];
  assert.equal(game.dash(), true);
  assert.equal(state.player.stamina, 82);
  game.update(0.01);
  assert.equal(state.player.hp, 100);
  assert.ok(state.player.focusTime > 2.9);
  assert.equal(state.player.stamina, 92);
  state.projectiles.push({ id: 24002, owner: 'enemy', x: state.player.x, y: state.player.y, vx: 0, vy: 0, r: 6, damage: 12, ttl: 1 });
  game.update(0.01);
  assert.equal(state.player.stamina, 92, 'One dash cannot farm focus refunds from multiple hits');
  advance(game, 0.2);
  const target = enemy(24003, 'slime', state.player.x + 50, state.player.y, 1000);
  state.enemies = [target];
  state.player.facing = 0;
  game.attack();
  releaseAttack(game);
  assert.ok(Math.abs(target.hp - 972.5) < 0.0001, 'Focus increases an iron sword hit from 22 to 27.5');
});

test('starting supplies, iron crates, gathering, and a field forge have no resource deadlock', () => {
  const game = createGame(305);
  game.startRun();
  const state = openArena(game);
  assert.deepEqual(state.player.resources, { wood: 8, stone: 6, ore: 0, food: 2 });
  assert.deepEqual(game.getCraftRequirements('campfire'), RECIPES.campfire);
  assert.equal(game.getCraftRequirements('unknown'), null);
  assert.equal(game.craft('campfire'), true);
  assert.deepEqual(state.player.resources, { wood: 2, stone: 3, ore: 0, food: 2 });
  assert.equal(state.player.nearCampfire, true);
  assert.equal(game.craft('forge'), false);
  for (let i = 0; i < 3; i++) {
    state.destructibles = [prop(25000 + i, 'crate', 250, 200)];
    assert.equal(game.attack(), true);
    advance(game, 0.4);
  }
  assert.equal(state.player.resources.ore, 3);
  assert.equal(state.player.resources.wood, 8);
  assert.equal(game.craft('forge'), true);
  assert.equal(state.player.nearForge, true);
  assert.equal(state.structures.length, 2);
  for (const structure of state.structures) {
    const cell = Math.floor(structure.y / TILE_SIZE) * state.map.cols + Math.floor(structure.x / TILE_SIZE);
    assert.equal(state.map.tiles[cell], 0);
    assert.ok(Math.hypot(structure.x - state.player.x, structure.y - state.player.y) < 155);
  }
  for (let i = 0; i < 3; i++) {
    state.destructibles = [prop(25100 + i, 'crate', 250, 200)];
    game.attack();
    advance(game, 0.4);
  }
  assert.equal(game.upgrade('weapon'), true, 'Six accessible crates fund both a forge and the first weapon upgrade');
  assert.equal(state.player.weaponTier, 2);
  assert.ok(state.player.gatheringXP >= 18);
  assert.ok(state.player.gatheringLevel >= 1);
});

test('trees, ore, and berries yield distinct resources, with a modest XP yield improvement', () => {
  const game = createGame(306);
  game.startRun();
  const state = openArena(game);
  game.switchWeapon('hammer');
  state.player.resources = { wood: 0, stone: 0, ore: 0, food: 0 };
  state.destructibles = [{ ...prop(26001, 'crate', 250, 200), type: 'tree', hp: 30, maxHp: 30, r: 15 }];
  game.attack(); advance(game, 2);
  assert.equal(state.player.resources.wood, 5);
  assert.equal(state.player.gatheringXP, 3);
  state.destructibles = [{ ...prop(26002, 'crate', 250, 200), type: 'ore', hp: 36, maxHp: 36, r: 15 }];
  game.attack(); advance(game, 2);
  assert.equal(state.player.resources.ore, 4);
  assert.equal(state.player.resources.stone, 2);
  state.destructibles = [{ ...prop(26003, 'crate', 250, 200), type: 'berries', hp: 1, maxHp: 1, r: 12 }];
  game.attack(); advance(game, 2);
  assert.equal(state.player.resources.food, 2);
  state.player.gatheringXP = 48;
  state.player.gatheringLevel = 4;
  state.destructibles = [{ ...prop(26004, 'crate', 250, 200), type: 'tree', hp: 30, maxHp: 30, r: 15 }];
  const wood = state.player.resources.wood;
  game.attack(); advance(game, 0.5);
  assert.equal(state.player.resources.wood - wood, 6, 'Experienced gathering yields six wood instead of five');
});

test('rations expire cleanly; cooked meals require fire and provide a stronger, longer buff', () => {
  const game = createGame(307);
  game.startRun();
  const state = openArena(game);
  state.player.hp = 50;
  state.player.stamina = 20;
  assert.equal(game.eatFood(), true);
  assert.equal(state.player.resources.food, 1);
  assert.equal(state.player.maxHp, 120);
  assert.equal(state.player.maxStamina, 125);
  assert.equal(state.player.hp, 70);
  assert.equal(state.player.foodTime, 90);
  advance(game, 90.1);
  assert.equal(state.player.foodTime, 0);
  assert.equal(state.player.maxHp, 100);
  assert.equal(state.player.maxStamina, 100);
  assert.equal(game.craft('meal'), false);
  assert.equal(state.player.resources.food, 1, 'A missing station never consumes ingredients');
  assert.equal(game.craft('campfire'), true);
  assert.equal(game.craft('meal'), true);
  assert.equal(state.player.resources.wood, 0);
  assert.equal(state.player.resources.food, 0);
  assert.equal(state.player.foodTime, 120);
  assert.equal(state.player.foodQuality, 2);
  assert.equal(state.player.maxHp, 135);
  assert.equal(state.player.maxStamina, 135);
  state.player.resources.food = 1;
  assert.equal(game.eatFood(), true);
  assert.equal(state.player.foodQuality, 2, 'Eating a ration never weakens an active cooked meal');
  assert.equal(state.player.foodTime, 120);
});

test('a nearby campfire accelerates stamina recovery; forged upgrades enforce proximity', () => {
  const ordinary = createGame(308);
  const rested = createGame(308);
  ordinary.startRun(); rested.startRun();
  openArena(ordinary); openArena(rested);
  rested.craft('campfire');
  ordinary.state.player.stamina = rested.state.player.stamina = 20;
  advance(ordinary, 1); advance(rested, 1);
  assert.ok(rested.state.player.stamina > ordinary.state.player.stamina + 7);
  const state = rested.state;
  Object.assign(state.player.resources, { wood: 100, stone: 100, ore: 100 });
  state.player.salvage = 100;
  assert.equal(rested.craft('forge'), true);
  const before = structuredClone(state.player.resources);
  state.player.x = 650;
  state.player.y = 500;
  assert.equal(rested.upgrade('weapon'), false);
  assert.deepEqual(state.player.resources, before);
  state.player.x = 200; state.player.y = 200;
  assert.equal(rested.upgrade('weapon'), true);
});

test('a sleeping warden is invulnerable and cannot attack before the creature quota', () => {
  const game = createGame(309);
  game.startRun();
  const state = openArena(game);
  Object.assign(state.boss, { x: 260, y: 200 });
  const hp = state.boss.hp;
  game.attack();
  assert.equal(state.boss.hp, hp);
  advance(game, 8);
  assert.equal(state.boss.state, 'sleeping');
  assert.equal(state.player.hp, 100);
  assert.equal(state.projectiles.filter((item) => item.owner === 'enemy').length, 0);
  assert.equal(state.telegraphs.length, 0);
});

test('warden slam is telegraphed and a well-timed dodge earns focus without taking damage', () => {
  const game = createGame(310);
  game.startRun();
  const state = openArena(game);
  Object.assign(state.boss, { state: 'chase', x: 290, y: 200, actionTimer: 0.001 });
  game.update(0.01);
  assert.equal(state.boss.state, 'windup');
  assert.equal(state.boss.attackType, 'slam');
  assert.equal(state.telegraphs[0].type, 'circle');
  assert.equal(state.player.hp, 100);
  advance(game, 0.8);
  assert.equal(state.player.hp, 100);
  game.dash();
  advance(game, 0.22);
  assert.equal(state.player.hp, 100);
  assert.ok(state.player.focusTime > 0);
  assert.equal(state.boss.state, 'chase');
});

test('ranged wardens telegraph a locked volley and their projectiles damage on collision', () => {
  const game = createGame(311);
  game.startRun();
  const state = openArena(game);
  Object.assign(state.boss, { type: 'frostwarden', state: 'chase', x: 400, y: 200, actionTimer: 0.001 });
  game.update(0.01);
  assert.equal(state.boss.state, 'windup');
  assert.equal(state.telegraphs[0].type, 'line');
  assert.equal(state.projectiles.length, 0);
  advance(game, 0.8);
  assert.equal(state.projectiles.length, 0);
  advance(game, 0.22);
  assert.equal(state.projectiles.filter((item) => item.owner === 'enemy').length, 3);
  advance(game, 0.9);
  assert.ok(state.player.hp < 100);
});

test('stalkers telegraph their lunge and sentries warn before firing', () => {
  const stalkerGame = createGame(312);
  stalkerGame.startRun();
  const state = openArena(stalkerGame);
  state.enemies = [{ ...enemy(27001, 'stalker', 315, 200, 52), state: 'chase', attackTimer: 0, actionTimer: 0, angle: 0 }];
  stalkerGame.update(0.01);
  assert.equal(state.enemies[0].state, 'windup');
  assert.equal(state.telegraphs[0].type, 'line');
  advance(stalkerGame, 0.5);
  assert.equal(state.player.hp, 100);
  advance(stalkerGame, 0.55);
  assert.ok(state.player.hp < 100);

  const sentryGame = createGame(313);
  sentryGame.startRun();
  const ranged = openArena(sentryGame);
  ranged.enemies = [{ ...enemy(27002, 'sentry', 400, 200, 44), state: 'chase', attackTimer: 0, actionTimer: 0, angle: 0 }];
  sentryGame.update(0.01);
  assert.equal(ranged.enemies[0].state, 'windup');
  advance(sentryGame, 0.6);
  assert.equal(ranged.projectiles.length, 0);
  advance(sentryGame, 0.3);
  assert.equal(ranged.projectiles.filter((item) => item.owner === 'enemy').length, 1);
  advance(sentryGame, 0.9);
  assert.ok(ranged.player.hp < 100);
});

test('the final astral warden changes phases and combines volleys with a radial barrage', () => {
  const game = createGame(314);
  game.startRun();
  game.newLevel(4);
  const state = openArena(game);
  const boss = state.boss;
  Object.assign(boss, { state: 'chase', x: 400, y: 200, actionTimer: 100, hp: boss.maxHp * 0.6 });
  game.update(0.01);
  assert.equal(boss.phase, 2);
  boss.hp = boss.maxHp * 0.3;
  boss.actionTimer = 0.001;
  game.update(0.01);
  assert.equal(boss.phase, 3);
  assert.equal(boss.state, 'windup');
  advance(game, 1.01);
  assert.equal(state.projectiles.filter((item) => item.owner === 'enemy').length, 17);
});

test('camp grants exactly one offered relic, allows crafting and upgrades, then resumes the expedition', () => {
  const game = createGame(315);
  game.startRun();
  const state = openArena(game);
  state.exit.active = true;
  state.bossDefeated = true;
  state.boss.hp = 0;
  state.boss.state = 'dead';
  state.player.x = state.exit.x; state.player.y = state.exit.y;
  assert.equal(game.interact(), true);
  assert.equal(state.status, 'camp');
  assert.equal(state.player.nearForge, true);
  assert.equal(state.player.nearCampfire, true);
  assert.equal(game.chooseRelic('not-an-offered-relic'), false);
  assert.equal(game.continueExpedition(), false);
  Object.assign(state.player.resources, { wood: 100, stone: 100, ore: 100, food: 5 });
  state.player.salvage = 200;
  assert.equal(game.upgrade('weapon'), true);
  assert.equal(game.craft('meal'), true);
  const relic = state.camp.options[0];
  assert.ok(RELICS.some((item) => item.id === relic.id));
  assert.equal(game.chooseRelic(relic.id), true);
  assert.deepEqual(state.player.relics, [relic.id]);
  assert.equal(game.chooseRelic(state.camp.options[1].id), false);
  const before = game.snapshot();
  advance(game, 5);
  assert.deepEqual(game.snapshot(), before, 'Food, cooldowns, telegraphs, and world time all stay frozen at camp');
  assert.equal(game.continueExpedition(), true);
  assert.equal(state.status, 'playing');
  assert.equal(state.camp, null);
  assert.equal(state.levelIndex, 1);
  assert.equal(state.player.weaponTier, 2);
  assert.equal(state.player.foodTime, 120);
  assert.deepEqual(state.player.relics, [relic.id]);
  assert.equal(state.boss.state, 'sleeping');
});

test('normal attacks reserve stamina immediately but damage and projectiles wait for shared contact frames', () => {
  for (const name of Object.keys(WEAPONS)) {
    const game = createGame(401);
    game.startRun();
    const state = openArena(game);
    game.switchWeapon(name);
    const ranged = name === 'bow' || name === 'staff';
    const target = { ...enemy(28001, 'slime', ranged ? 500 : 250, 200, 1000), state: 'curled', curlTime: 100 };
    state.enemies = [target];
    state.effects = [];
    assert.equal(game.attack(), true);
    const action = state.player.attackAction;
    const profile = getAttackProfile(name);
    assert.equal(action.weapon, name);
    assert.equal(action.tier, 1);
    assert.equal(action.elapsed, 0);
    assert.equal(action.phase, 'windup');
    assert.equal(action.contactFired, false);
    assert.equal(action.contactTime, profile.contactTime);
    assert.equal(state.player.stamina, 100 - WEAPONS[name].staminaCost);
    assert.equal(target.hp, 1000, `${name} cannot hit on button press`);
    assert.equal(state.projectiles.length, 0);
    assert.equal(state.effects.length, 0);
    advance(game, profile.contactTime - 0.001);
    assert.equal(target.hp, 1000);
    assert.equal(state.projectiles.length, 0);
    assert.equal(action.contactFired, false);
    assert.equal(getAttackPose(action).frame, 3);
    advance(game, 0.001);
    assert.equal(action.contactFired, true);
    assert.equal(action.phase, 'active');
    assert.equal(getAttackPose(action).frame, 4, 'Damage and the drawn contact pose share one boundary');
    if (ranged) {
      assert.equal(target.hp, 1000, 'Released shots still need to travel to their target');
      assert.equal(state.projectiles.length, 1);
      const shot = state.projectiles[0];
      assert.equal(shot.actionId, action.id);
      assert.equal(shot.weapon, name);
      assert.equal(shot.muzzleOffset, name === 'bow' ? 36 : 40);
      assert.equal(shot.lift, name === 'bow' ? 36 : 40);
      assert.ok(Math.abs(shot.x - state.player.x - shot.muzzleOffset) < 0.001, 'Release begins at the weapon hand');
    } else {
      assert.equal(target.hp, 1000 - action.damage);
      assert.equal(state.effects.filter((item) => item.type === 'slash' && item.actionId === action.id).length, 1);
      advance(game, profile.activeTime + 0.03);
      assert.equal(target.hp, 1000 - action.damage, 'An active swing does not deal damage again each frame');
    }
    advance(game, 1.5);
    assert.equal(state.player.attackAction, null);
    assert.ok(Math.abs(target.hp - (1000 - action.damage)) < 0.001, `${name} releases exactly once`);
  }
});

test('a committed swing keeps its weapon, material, damage, and aim while movement and selection change', () => {
  const game = createGame(402);
  game.startRun();
  const state = openArena(game);
  const front = { ...enemy(28101, 'slime', 250, 200, 1000), state: 'curled', curlTime: 100 };
  const behind = { ...enemy(28102, 'slime', 150, 200, 1000), state: 'curled', curlTime: 100 };
  state.enemies = [front, behind];
  game.attack();
  const action = state.player.attackAction;
  game.switchWeapon('hammer');
  setMaterial(game, 5);
  state.player.bonuses.damage = 1;
  advance(game, action.contactTime, { moveY: 1, aimX: 100, aimY: 200 });
  assert.ok(state.player.y > 200, 'Movement still works during commitment');
  assert.equal(action.weapon, 'sword');
  assert.equal(action.tier, 1);
  assert.equal(action.angle, 0);
  assert.equal(front.hp, 978, 'The committed iron sword does not become an astral hammer');
  assert.equal(behind.hp, 1000, 'Turning input cannot redirect the committed arc');
  const slash = state.effects.find((item) => item.type === 'slash');
  assert.equal(slash.weapon, 'sword');
  assert.equal(slash.tier, 1);
  assert.equal(slash.angle, 0);
  assert.equal(slash.actionId, action.id);
});

test('a drawn bow retains its original material, release direction, and weapon hand after switching', () => {
  const game = createGame(403);
  game.startRun();
  const state = openArena(game);
  game.switchWeapon('bow');
  game.attack();
  const action = state.player.attackAction;
  game.switchWeapon('staff');
  setMaterial(game, 5);
  state.player.facing = Math.PI;
  releaseAttack(game);
  assert.equal(state.projectiles.length, 1, 'A committed iron shot cannot gain a later material spread');
  const shot = state.projectiles[0];
  assert.equal(shot.kind, 'arrow');
  assert.equal(shot.weapon, 'bow');
  assert.equal(shot.tier, 1);
  assert.equal(shot.lift, 36);
  assert.equal(shot.damage, TIERS[0].damage * WEAPONS.bow.damageMultiplier);
  assert.ok(shot.vx > 0);
  assert.equal(shot.vy, 0);
  assert.equal(shot.actionId, action.id);
});

test('melee collision is evaluated at contact, so targets can leave or enter the actual strike', () => {
  const game = createGame(404);
  game.startRun();
  const state = openArena(game);
  const target = { ...enemy(28201, 'slime', 260, 200, 1000), state: 'curled', curlTime: 100 };
  state.enemies = [target];
  game.attack();
  target.x = 380;
  releaseAttack(game);
  assert.equal(target.hp, 1000, 'Leaving before contact avoids the swing');
  advance(game, 0.35);
  game.attack();
  target.x = 260;
  releaseAttack(game);
  assert.equal(target.hp, 978, 'Entering the committed arc before contact can be hit');
});

test('one slow frame crosses contact once and retains the newly created impact effect', () => {
  const game = createGame(405);
  game.startRun();
  const state = openArena(game);
  game.switchWeapon('hammer');
  const target = { ...enemy(28301, 'slime', 250, 200, 1000), state: 'curled', curlTime: 100 };
  state.enemies = [target];
  game.attack();
  const action = state.player.attackAction;
  game.update(0.25);
  assert.equal(action.contactFired, true);
  assert.ok(Math.abs(target.hp - (1000 - action.damage)) < 0.001);
  const slash = state.effects.find((item) => item.type === 'slash' && item.actionId === action.id);
  assert.ok(slash, 'Contact feedback survives the frame in which it is created');
  assert.ok(slash.ttl > 0.22, 'The effect ages from contact, rather than from the start of the slow frame');
  game.update(0.25); game.update(0.25);
  assert.equal(state.player.attackAction, null);
  assert.ok(Math.abs(target.hp - (1000 - action.damage)) < 0.001);
});

test('dashing cancels every weapon windup without late damage or phantom projectile release', () => {
  for (const name of Object.keys(WEAPONS)) {
    const game = createGame(406);
    game.startRun();
    const state = openArena(game);
    game.switchWeapon(name);
    const target = { ...enemy(28401, 'slime', 250, 200, 1000), state: 'curled', curlTime: 100 };
    state.enemies = [target];
    game.attack();
    const action = state.player.attackAction;
    advance(game, action.contactTime / 2);
    assert.equal(game.attack(), true);
    assert.equal(game.attack(), true);
    assert.equal(game.dash(), true);
    assert.equal(state.player.attackAction, null);
    assert.deepEqual(state.player.attackQueue, []);
    assert.equal(state.player.attackCooldown, 0);
    assert.equal(state.player.comboCount, 0);
    assert.equal(state.player.stamina, 100 - WEAPONS[name].staminaCost - 18, 'Cancellation keeps the committed stamina cost');
    advance(game, 1);
    assert.equal(target.hp, 1000);
    assert.equal(state.projectiles.length, 0);
    assert.ok(!state.effects.some((item) => item.actionId === action.id));
  }
});

test('three rapid taps commit exactly three contact-timed strikes and a stronger finisher for every weapon', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const game = createGame(407);
    game.startRun();
    const state = openArena(game);
    game.switchWeapon(weapon);
    const target = { ...enemy(28501, 'slime', 250, 200, 1000), state: 'curled', curlTime: 100 };
    state.enemies = [target];
    assert.equal(game.attack(), true);
    advance(game, 0.02);
    assert.equal(game.attack(), true, `${weapon} accepts a second tap in early windup`);
    advance(game, 0.02);
    assert.equal(game.attack(), true);
    assert.deepEqual(state.player.attackQueue, [{ weapon, angle: 0 }, { weapon, angle: 0 }]);
    const beforeOverflow = structuredClone(state.player);
    assert.equal(game.attack(), false, 'Only two follow-ups can wait');
    assert.deepEqual(state.player, beforeOverflow, 'Overflow does not charge, retarget, or change the queue');
    assert.equal(target.hp, 1000, 'Rapid taps never bypass the first windup');
    const ids = new Set();
    const baseDamage = TIERS[0].damage * WEAPONS[weapon].damageMultiplier;
    for (let stage = 1; stage <= 3; stage++) {
      const action = state.player.attackAction;
      assert.ok(action);
      ids.add(action.id);
      assert.equal(action.weapon, weapon);
      assert.equal(action.comboCount, stage);
      assert.equal(action.finisher, stage === 3);
      assert.equal(action.damage, baseDamage * (stage === 3 ? 1.65 : 1));
      assert.equal(action.contactFired, false);
      assert.equal(state.player.attackQueue.length, 3 - stage);
      assert.equal(state.player.stamina, 100 - stage * WEAPONS[weapon].staminaCost, 'Only started strikes spend stamina');
      releaseAttack(game);
      const contactEffects = state.effects.filter((item) => item.actionId === action.id);
      assert.ok(contactEffects.length > 0);
      assert.ok(contactEffects.every((item) => item.comboStage === stage), 'Contact visuals carry the committed combo stage');
      advance(game, 0.07); // Ranged attacks must travel from their muzzle to the target.
      state.player.staminaRegenDelay = 100;
      advance(game, action.duration - action.elapsed);
    }
    assert.equal(ids.size, 3);
    assert.equal(state.player.attackAction, null);
    assert.deepEqual(state.player.attackQueue, []);
    assert.ok(Math.abs(target.hp - (1000 - baseDamage * 3.65)) < 0.001, `${weapon} deals two normal hits and one 1.65x finisher`);
    const hp = target.hp;
    advance(game, 1);
    assert.equal(state.player.attackAction, null);
    assert.equal(target.hp, hp, 'Releasing after three taps never creates a fourth strike');
  }
});

test('queued strikes preserve FIFO aim independently of movement and latch upgraded tier only when they start', () => {
  const game = createGame(417);
  game.startRun();
  const state = openArena(game);
  const targets = [[250, 200], [200, 250], [150, 200]].map(([x, y], index) => ({ ...enemy(29100 + index, 'slime', x, y, 1000), state: 'curled', curlTime: 100 }));
  state.enemies = targets;
  game.attack();
  const first = state.player.attackAction;
  state.player.facing = Math.PI / 2;
  game.attack();
  state.player.facing = Math.PI;
  game.attack();
  setMaterial(game, 2);
  for (const [index, angle] of [0, Math.PI / 2, Math.PI].entries()) {
    const action = state.player.attackAction;
    assert.equal(action.angle, angle);
    assert.equal(action.tier, index === 0 ? 1 : 2, 'Waiting input captures aim, while tier is sampled at strike start');
    advance(game, 0.01, { aimX: 400, aimY: 400 });
    assert.equal(action.angle, angle, 'Live input cannot redirect a committed strike');
    releaseAttack(game);
    const damage = (index === 0 ? 22 : 32) * (index === 2 ? 1.65 : 1);
    assert.ok(Math.abs(targets[index].hp - (1000 - damage)) < 0.001);
    for (let later = index + 1; later < 3; later++) assert.equal(targets[later].hp, 1000);
    advance(game, action.duration - action.elapsed);
  }
  assert.equal(first.tier, 1);
  assert.equal(first.damage, 22);
  assert.equal(state.player.attackAction, null);
});

test('all weapons receive the same 1.15 second combo grace after recovery, frozen during each strike', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    for (const [idleTime, expectedStage] of [[1.14, 2], [1.16, 1]]) {
      const game = createGame(418);
      game.startRun();
      const state = openArena(game);
      game.switchWeapon(weapon);
      game.attack();
      const action = state.player.attackAction;
      advance(game, action.duration / 2);
      assert.equal(state.player.comboTimer, 1.15, `${weapon} does not consume continuation grace during its animation`);
      advance(game, action.duration - action.elapsed);
      assert.equal(state.player.attackAction, null);
      assert.ok(Math.abs(state.player.comboTimer - 1.15) < 1e-9);
      advance(game, idleTime);
      assert.equal(game.attack(), true);
      assert.equal(state.player.attackAction.comboCount, expectedStage, `${weapon} uses the same post-recovery deadline`);
    }
  }
});

test('fresh taps are accepted during every attack phase while held polling never queues', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const profile = getAttackProfile(weapon);
    for (const [phase, elapsed] of [
      ['windup', profile.contactTime / 2],
      ['active', profile.contactTime + profile.activeTime / 2],
      ['recovery', profile.contactTime + profile.activeTime + 0.01],
    ]) {
      const game = createGame(420);
      game.startRun();
      const state = openArena(game);
      game.switchWeapon(weapon);
      game.attack();
      advance(game, elapsed);
      assert.equal(state.player.attackAction.phase, phase);
      const before = structuredClone(state.player);
      assert.equal(game.attack({ buffer: false }), false);
      assert.deepEqual(state.player, before);
      assert.equal(game.attack(), true, `${weapon} accepts a deliberate ${phase} tap`);
      assert.equal(game.attack(), true);
      assert.equal(state.player.attackQueue.length, 2);
      assert.equal(state.player.stamina, before.stamina);
      assert.deepEqual(state.player.attackAction, before.attackAction);
    }
  }
});

test('held attack polling never creates a queued extra swing after its input is released', () => {
  const game = createGame(408);
  game.startRun();
  const state = openArena(game);
  const target = { ...enemy(28601, 'slime', 250, 200, 1000), state: 'curled', curlTime: 100 };
  state.enemies = [target];
  assert.equal(game.attack(), true, 'Physical down edge begins the strike');
  for (let frame = 0; frame < 17; frame++) {
    game.update(1 / 60);
    assert.equal(game.attack({ buffer: false }), false);
    assert.deepEqual(state.player.attackQueue, []);
  }
  advance(game, 0.5);
  assert.equal(state.player.attackAction, null);
  assert.equal(target.hp, 978, 'Releasing before recovery ends leaves only the original attack');
  assert.equal(game.attack({ buffer: false }), true, 'Continued hold may begin another attack after the current one finishes');
});

test('buffered aim is latched, while weapon switching or explicitly clearing input discards only the queue', () => {
  const game = createGame(409);
  game.startRun();
  const state = openArena(game);
  const front = { ...enemy(28701, 'slime', 250, 200, 1000), state: 'curled', curlTime: 100 };
  const behind = { ...enemy(28702, 'slime', 150, 200, 1000), state: 'curled', curlTime: 100 };
  state.enemies = [front, behind];
  game.attack();
  advance(game, 0.22);
  state.player.facing = Math.PI;
  game.attack();
  state.player.facing = 0;
  advance(game, 0.100001);
  const second = state.player.attackAction;
  assert.equal(second.angle, Math.PI);
  releaseAttack(game);
  assert.equal(front.hp, 978);
  assert.equal(behind.hp, 978);
  advance(game, 0.14);
  assert.equal(game.attack(), true);
  assert.equal(game.attack(), true);
  const id = state.player.attackAction.id;
  const elapsed = state.player.attackAction.elapsed;
  const stamina = state.player.stamina;
  game.clearAttackBuffer();
  assert.deepEqual(state.player.attackQueue, []);
  assert.equal(state.player.attackAction.id, id);
  assert.equal(state.player.attackAction.elapsed, elapsed);
  assert.equal(state.player.stamina, stamina);
  assert.equal(game.attack(), true);
  assert.equal(game.attack(), true);
  game.switchWeapon('bow');
  assert.deepEqual(state.player.attackQueue, []);
  assert.equal(state.player.attackAction.weapon, 'sword');
  advance(game, 0.3);
  assert.equal(state.player.attackAction, null);
  assert.equal(front.hp, 978);
  assert.equal(behind.hp, 978);
});

test('reselecting the equipped weapon preserves the action and queue, while changing weapons discards follow-ups', () => {
  const game = createGame(419);
  game.startRun();
  const state = openArena(game);
  game.attack();
  game.attack();
  game.attack();
  const before = structuredClone(state.player);
  assert.equal(game.switchWeapon('sword'), true);
  assert.deepEqual(state.player, before, 'Same-weapon selection is intentionally a complete no-op');
  assert.equal(game.switchWeapon('hammer'), true);
  assert.deepEqual(state.player.attackQueue, []);
  assert.deepEqual(state.player.attackAction, before.attackAction, 'An actual equipment change preserves the committed strike');
  advance(game, 1);
  assert.equal(state.player.attackAction, null);
  assert.equal(state.player.weapon, 'hammer');
});

test('insufficient queued stamina drops every waiter atomically and never releases them after regeneration', () => {
  const game = createGame(410);
  game.startRun();
  const state = openArena(game);
  game.attack();
  advance(game, 0.22);
  state.player.stamina = 0;
  assert.equal(game.attack(), true, 'Buffering itself requires no payment');
  assert.equal(game.attack(), true);
  advance(game, 0.100001);
  assert.equal(state.player.attackAction, null);
  assert.deepEqual(state.player.attackQueue, []);
  assert.equal(state.player.stamina, 0);
  assert.equal(state.player.comboCount, 1, 'A failed start never advances the combo');
  advance(game, 5);
  assert.ok(state.player.stamina > WEAPONS.sword.staminaCost);
  assert.equal(state.player.attackAction, null, 'Regeneration cannot resurrect a dropped request');
  assert.deepEqual(state.player.attackQueue, []);
});

test('specials reject committed windup and contact, then can replace recovery without a second normal hit', () => {
  const game = createGame(411);
  game.startRun();
  const state = openArena(game);
  const target = { ...enemy(28801, 'slime', 250, 200, 1000), state: 'curled', curlTime: 100 };
  state.enemies = [target];
  game.attack();
  const action = state.player.attackAction;
  assert.equal(game.special(), false);
  assert.equal(state.player.stamina, 92);
  assert.equal(state.player.attackAction.id, action.id);
  releaseAttack(game);
  assert.equal(game.special(), false, 'Contact follow-through still belongs to the normal strike');
  assert.equal(state.player.stamina, 92);
  advance(game, 0.14);
  assert.equal(state.player.attackAction.phase, 'recovery');
  assert.equal(game.attack(), true);
  assert.equal(game.attack(), true);
  assert.equal(state.player.attackQueue.length, 2);
  assert.equal(game.special(), true);
  assert.equal(state.player.attackAction, null);
  assert.deepEqual(state.player.attackQueue, []);
  assert.equal(state.player.stamina, 62);
  assert.ok(Math.abs(target.hp - (1000 - 22 - 22 * 1.7)) < 0.001);
  const hp = target.hp;
  advance(game, 1);
  assert.equal(target.hp, hp);
});

test('death, level changes, camp extraction, and final extraction clear pending attacks and buffered input', () => {
  const death = createGame(412);
  death.startRun();
  const dead = openArena(death);
  death.switchWeapon('bow');
  dead.player.hp = 1;
  death.attack();
  death.attack();
  death.attack();
  dead.projectiles.push({ id: 29001, owner: 'enemy', x: 200, y: 200, vx: 0, vy: 0, r: 6, damage: 20, ttl: 1 });
  death.update(0.01);
  assert.equal(dead.status, 'dead');
  assert.equal(dead.player.attackAction, null);
  assert.deepEqual(dead.player.attackQueue, []);
  advance(death, 1);
  assert.equal(dead.projectiles.filter((item) => item.owner === 'player').length, 0);

  const level = createGame(413);
  level.startRun(); openArena(level);
  level.switchWeapon('staff');
  level.attack();
  level.attack();
  level.attack();
  level.newLevel();
  assert.equal(level.state.player.attackAction, null);
  assert.deepEqual(level.state.player.attackQueue, []);
  advance(level, 0.5);
  assert.equal(level.state.projectiles.length, 0);

  for (const final of [false, true]) {
    const game = createGame(414);
    game.startRun();
    if (final) game.newLevel(4);
    const state = openArena(game);
    state.exit.active = true;
    state.bossDefeated = true;
    state.boss.hp = 0; state.boss.state = 'dead';
    state.player.x = state.exit.x; state.player.y = state.exit.y;
    game.switchWeapon('bow');
    game.attack();
    game.attack();
    game.attack();
    assert.equal(game.interact(), true);
    assert.equal(state.status, final ? 'victory' : 'camp');
    assert.equal(state.player.attackAction, null);
    assert.deepEqual(state.player.attackQueue, []);
    advance(game, 0.5);
    assert.equal(state.projectiles.length, 0);
    if (!final) {
      game.chooseRelic(state.camp.options[0].id);
      game.continueExpedition();
      advance(game, 0.5);
      assert.equal(state.projectiles.length, 0, 'No old draw is released after leaving camp');
    }
  }
});

test('attack movement has readable weight through windup, contact, and recovery, then returns to full speed', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const game = createGame(415);
    game.startRun();
    const state = openArena(game);
    game.switchWeapon(weapon);
    game.attack();
    const profile = getAttackProfile(weapon);
    let expectedX = 200;
    const phases = [
      ['windup', profile.contactTime],
      ['active', profile.activeTime],
      ['recovery', profile.duration - profile.contactTime - profile.activeTime],
    ];
    for (const [phase, duration] of phases) {
      advance(game, duration, { moveX: 1 });
      expectedX += 155 * profile.moveScale[phase] * duration;
      assert.ok(Math.abs(state.player.x - expectedX) < 0.001, `${weapon} ${phase} movement uses its shared profile`);
    }
    assert.equal(state.player.attackAction, null);
    const before = state.player.x;
    advance(game, 0.2, { moveX: 1 });
    assert.ok(Math.abs(state.player.x - before - 31) < 0.001, 'Finishing a strike restores ordinary movement');
  }
});

test('dodge cancellation preserves full dash speed and restores normal walking after the dodge', () => {
  const game = createGame(416);
  game.startRun();
  const state = openArena(game);
  game.switchWeapon('hammer');
  game.attack();
  advance(game, 0.05, { moveX: 1 });
  assert.ok(Math.abs(state.player.x - 200 - 155 * 0.35 * 0.05) < 0.001);
  const beforeDash = state.player.x;
  assert.equal(game.dash(), true);
  assert.equal(state.player.attackAction, null);
  advance(game, 0.1, { moveX: 1 });
  assert.ok(Math.abs(state.player.x - beforeDash - 47) < 0.001, 'Heavy swing movement weight never slows a dash');
  advance(game, 0.2, { moveX: 1 });
  const beforeWalk = state.player.x;
  advance(game, 0.1, { moveX: 1 });
  assert.ok(Math.abs(state.player.x - beforeWalk - 15.5) < 0.001);
});

test('parry latches each weapon and material, slows movement, freezes without simulation, and ends after half a second', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const game = createGame(501);
    game.startRun();
    const state = openArena(game);
    game.switchWeapon(weapon);
    setMaterial(game, 2);
    state.player.facing = -0.4;
    assert.equal(game.parry(), true);
    const guard = state.player.parryAction;
    assert.deepEqual(guard, { id: guard.id, weapon, tier: 2, angle: -0.4, elapsed: 0, duration: 0.5, window: 0.2 });
    assert.equal(state.player.stamina, 88);
    assert.equal(state.player.parryCooldown, 0.7);
    const frozen = structuredClone(state.player);
    game.update(0);
    assert.deepEqual(state.player, frozen);
    assert.equal(game.attack(), false);
    assert.equal(game.special(), false);
    assert.equal(game.parry(), false);
    assert.deepEqual(state.player, frozen, 'Rejected actions cannot spend stamina or alter the guard');
    advance(game, 0.1, { moveX: 1 });
    assert.equal(guard.angle, -0.4, 'Movement changes facing without redirecting the committed guard');
    game.switchWeapon(weapon === 'sword' ? 'bow' : 'sword');
    assert.equal(guard.weapon, weapon);
    assert.equal(guard.tier, 2);
    advance(game, 0.4, { moveX: 1 });
    assert.equal(state.player.parryAction, null);
    assert.ok(Math.abs(state.player.x - 200 - 155 * 0.45 * 0.5) < 0.001);
    const before = state.player.x;
    advance(game, 0.1, { moveX: 1 });
    assert.ok(Math.abs(state.player.x - before - 15.5) < 0.001, 'Ordinary movement returns when guard ends');
    assert.equal(game.parry(), false, 'Cooldown lasts longer than the guard');
    advance(game, 0.11);
    assert.equal(game.parry(), true);
  }
});

test('parry rejection is atomic during attack windup/contact, dash, cooldown, insufficient stamina, and inactive run states', () => {
  const cases = [
    ['windup', (game) => { game.attack(); }],
    ['contact', (game) => { game.attack(); releaseAttack(game); }],
    ['dash', (game) => { game.dash(); }],
    ['cooldown', (game) => { game.state.player.parryCooldown = 0.1; }],
    ['stamina', (game) => { game.state.player.stamina = 11; }],
    ...['ready', 'dead', 'camp', 'victory'].map((status) => [status, (game) => { game.state.status = status; }]),
  ];
  for (const [name, prepare] of cases) {
    const game = createGame(502);
    game.startRun(); openArena(game);
    prepare(game);
    const before = structuredClone(game.state.player);
    assert.equal(game.parry(), false, name);
    assert.deepEqual(game.state.player, before, `${name} cannot charge or cancel an existing action`);
  }
});

test('parry can replace normal recovery, discards the entire queued combo, and permits attacks after guard recovery', () => {
  const game = createGame(503);
  game.startRun();
  const state = openArena(game);
  const target = { ...enemy(30001, 'slime', 250, 200, 1000), state: 'curled', curlTime: 100 };
  state.enemies = [target];
  game.attack(); game.attack(); game.attack();
  advance(game, 0.2);
  assert.equal(state.player.attackAction.phase, 'recovery');
  assert.equal(state.player.attackQueue.length, 2);
  assert.equal(game.parry(), true);
  assert.equal(state.player.stamina, 80);
  assert.equal(state.player.attackAction, null);
  assert.deepEqual(state.player.attackQueue, []);
  assert.equal(state.player.comboCount, 0);
  advance(game, 0.51);
  assert.equal(target.hp, 978, 'Cancelled follow-ups never become phantom hits');
  assert.equal(game.attack(), true, 'Parry cooldown does not block an ordinary counterattack');
  assert.equal(state.player.attackAction.comboCount, 1);
});

test('a frontal melee parry staggers the creature, removes its telegraph, and enables an immediate Focus counter', () => {
  const game = createGame(504);
  game.startRun();
  const state = openArena(game);
  const attacker = { ...enemy(30002, 'stalker', 225, 200, 1000), state: 'lunging', actionTimer: 0.4, vx: -245, vy: 0, attackTimer: 0 };
  state.enemies = [attacker];
  state.telegraphs = [{ id: 30003, ownerId: attacker.id, type: 'line', x: 225, y: 200, r: 150, ttl: 1, maxTtl: 1 }];
  game.parry();
  game.update(1 / 120);
  assert.equal(state.player.hp, 100);
  assert.equal(state.player.parryAction, null);
  assert.equal(state.player.focusTime, 2.5);
  assert.equal(state.player.invulnerable, 0.2);
  assert.equal(attacker.state, 'staggered');
  assert.equal(attacker.actionTimer, 0.65);
  assert.equal(attacker.attackTimer, 1.2);
  assert.equal(attacker.vx, 0);
  assert.equal(attacker.vy, 0);
  assert.deepEqual(state.telegraphs, []);
  const effect = state.effects.find((item) => item.type === 'parry');
  assert.ok(effect);
  assert.equal(effect.angle, 0);
  assert.equal(effect.r, 45);
  assert.equal(effect.ttl, 0.35);
  assert.match(state.notice.text, /Perfect parry/);
  assert.equal(game.attack(), true, 'A successful guard releases recovery immediately');
  assert.equal(state.player.attackAction.damage, 22 * 1.25);
  releaseAttack(game);
  assert.equal(attacker.hp, 1000 - 22 * 1.25);
});

test('a parried creature stays motionless for its stagger and resumes chase with a fresh attack delay', () => {
  const game = createGame(505);
  game.startRun();
  const state = openArena(game);
  const attacker = enemy(30004, 'slime', 225, 200, 1000);
  state.enemies = [attacker];
  game.parry(); game.update(1 / 120);
  const point = { x: attacker.x, y: attacker.y };
  state.player.x = 600;
  advance(game, 0.64);
  assert.equal(attacker.state, 'staggered');
  assert.deepEqual({ x: attacker.x, y: attacker.y }, point);
  advance(game, 0.01);
  assert.equal(attacker.state, 'chase');
  assert.ok(Math.abs(attacker.attackTimer - 1.2) < 1e-9);
  advance(game, 0.02);
  assert.ok(attacker.x > point.x);
});

test('parry checks its latched frontal cone and the first 0.2 seconds, including angle wrapping', () => {
  for (const [name, facing, incoming, elapsed, succeeds] of [
    ['front', 0, 0, 0.05, true],
    ['inside cone', 0, 1.14, 0.05, true],
    ['outside cone', 0, 1.16, 0.05, false],
    ['rear', 0, Math.PI, 0.05, false],
    ['last moment', 0, 0, 0.199, true],
    ['exact window edge', 0, 0, 0.1995, true],
    ['late', 0, 0, 0.201, false],
    ['wrapped front', -Math.PI + 0.05, Math.PI - 0.05, 0.05, true],
  ]) {
    const game = createGame(506);
    game.startRun();
    const state = openArena(game);
    state.player.facing = facing;
    game.parry();
    advance(game, elapsed);
    state.player.facing = facing + Math.PI;
    const attacker = enemy(30005, 'slime', 200 + Math.cos(incoming) * 20, 200 + Math.sin(incoming) * 20, 1000);
    state.enemies = [attacker];
    game.update(0.0005);
    assert.equal(state.player.hp === 100, succeeds, name);
    assert.equal(state.player.parryAction === null, succeeds, name);
    assert.equal(attacker.state === 'staggered', succeeds, name);
    assert.equal(state.effects.some((item) => item.type === 'parry'), succeeds, name);
  }
});

test('parried projectiles use reverse velocity for facing, disappear without reflection, and grant only short immunity', () => {
  for (const [name, vx, vy, succeeds] of [['incoming front', -200, 0, true], ['incoming side', 0, -200, false], ['incoming rear', 200, 0, false]]) {
    const game = createGame(507);
    game.startRun();
    const state = openArena(game);
    game.parry();
    state.projectiles = [{ id: 30006, owner: 'enemy', x: 214, y: 200, vx, vy, r: 6, damage: 20, ttl: 1 }];
    game.update(0.001);
    assert.equal(state.player.hp === 100, succeeds, name);
    assert.equal(state.projectiles.length, 0, 'Every intercepted projectile is consumed, never reflected');
    if (!succeeds) continue;
    assert.equal(state.player.focusTime, 2.5);
    assert.equal(state.player.stamina, 88, 'Parry does not receive the dodge stamina refund');
    state.projectiles.push({ id: 30007, owner: 'enemy', x: 186, y: 200, vx: 200, vy: 0, r: 6, damage: 20, ttl: 1 });
    game.update(0.01);
    assert.equal(state.player.hp, 100, 'Success briefly protects an immediate counter from another hit');
    advance(game, 0.2);
    state.projectiles.push({ id: 30008, owner: 'enemy', x: 186, y: 200, vx: 200, vy: 0, r: 6, damage: 20, ttl: 1 });
    game.update(0.001);
    assert.equal(state.player.hp, 80, 'The parry immunity ends after 0.2 seconds');
  }
});

test('warden charge contacts can be parried without staggering the boss, while ground slams cannot', () => {
  for (const slam of [false, true]) {
    const game = createGame(508);
    game.startRun();
    const state = openArena(game);
    Object.assign(state.boss, { state: slam ? 'windup' : 'charging', x: 225, y: 200, vx: -60, vy: 0, actionTimer: slam ? 0.001 : 0.5, attackType: slam ? 'slam' : 'charge', telegraph: { x: 200, y: 200, r: 90 } });
    game.parry();
    game.update(0.001);
    if (slam) {
      assert.equal(state.player.hp, 78);
      assert.ok(state.player.parryAction);
      assert.equal(state.player.focusTime, 0);
      assert.equal(state.effects.some((item) => item.type === 'parry'), false);
    } else {
      assert.equal(state.player.hp, 100);
      assert.equal(state.player.parryAction, null);
      assert.equal(state.boss.state, 'charging');
      assert.equal(state.boss.vx, -60);
      assert.ok(state.player.focusTime > 0);
    }
  }
});

test('dodge cancels an unsuccessful parry without a refund or late success', () => {
  const game = createGame(509);
  game.startRun();
  const state = openArena(game);
  game.parry();
  assert.equal(game.dash(), true);
  assert.equal(state.player.parryAction, null);
  assert.equal(state.player.stamina, 70);
  assert.equal(state.player.parryCooldown, 0.7);
  advance(game, 0.8);
  assert.equal(state.effects.some((item) => item.type === 'parry'), false);
  assert.equal(state.player.focusTime, 0);
});

test('death, level change, restart, camp, and final extraction clear a committed parry', () => {
  for (const transition of ['death', 'level', 'restart', 'camp', 'victory']) {
    const game = createGame(510);
    game.startRun();
    if (transition === 'victory') game.newLevel(4);
    const state = openArena(game);
    game.parry();
    if (transition === 'death') {
      state.player.hp = 1;
      state.projectiles = [{ id: 30009, owner: 'enemy', x: 186, y: 200, vx: 200, vy: 0, r: 6, damage: 20, ttl: 1 }];
      game.update(0.001);
      assert.equal(state.status, 'dead');
    } else if (transition === 'level') game.newLevel();
    else if (transition === 'restart') game.startRun();
    else {
      state.exit.active = true;
      state.bossDefeated = true;
      state.boss.hp = 0; state.boss.state = 'dead';
      state.player.x = state.exit.x; state.player.y = state.exit.y;
      assert.equal(game.interact(), true);
      assert.equal(state.status, transition);
    }
    assert.equal(game.state.player.parryAction, null, transition);
    advance(game, 0.8);
    assert.equal(game.state.effects.some((item) => item.type === 'parry'), false, 'A cancelled guard never succeeds later');
    if (transition === 'level' || transition === 'restart') assert.equal(game.state.player.parryCooldown, 0);
  }
});

test('ordinary chasers stop at contact without crossing the player center, retain their source side, and resume pursuit', () => {
  for (const type of ['slime', 'wisp', 'shellback', 'stalker']) {
    const game = createGame(511);
    game.startRun();
    const state = openArena(game);
    const attacker = { ...enemy(30010, type, 270, 200, 1000), state: 'chase', attackTimer: 100 };
    state.enemies = [attacker];
    state.player.invulnerable = 100;
    for (let frame = 0; frame < 120; frame++) {
      game.update(1 / 60);
      assert.ok(attacker.x - state.player.x >= attacker.r + state.player.r, `${type} stays on the incoming side without body overlap`);
      assert.equal(attacker.y, state.player.y);
    }
    assert.ok(Math.hypot(attacker.x - state.player.x, attacker.y - state.player.y) <= attacker.r + state.player.r + 2);
    assert.equal(attacker.vx, 0);
    assert.equal(attacker.vy, 0);
    const stopped = { x: attacker.x, y: attacker.y };
    advance(game, 0.2);
    assert.deepEqual({ x: attacker.x, y: attacker.y }, stopped, 'Contact remains stable across later simulation steps');
    state.player.invulnerable = 0;
    state.player.facing = 0;
    assert.equal(game.parry(), true);
    game.update(0.001);
    assert.equal(state.player.hp, 100, 'The unchanged frontal source can be parried while touching');
    assert.equal(state.player.parryAction, null);
    assert.equal(attacker.state, 'staggered');
    state.player.x = 140;
    advance(game, 0.65);
    const beforeChase = attacker.x;
    game.update(0.1);
    assert.ok(attacker.x < beforeChase, `${type} resumes pursuit when the player moves away`);
    assert.ok(attacker.vx < 0);
  }
});

test('stopped ordinary contact retains its damage radius and damage without requiring another approach', () => {
  const game = createGame(512);
  game.startRun();
  const state = openArena(game);
  const attacker = { ...enemy(30011, 'slime', 226, 200, 1000), state: 'chase' };
  state.enemies = [attacker];
  game.update(0.001);
  assert.ok(state.player.hp < 100);
  assert.equal(attacker.x, 226);
  assert.equal(attacker.vx, 0);
  const hp = state.player.hp;
  advance(game, 0.79);
  assert.equal(state.player.hp, hp, 'Ordinary contact still respects hit immunity');
  advance(game, 0.02);
  assert.ok(state.player.hp < hp, 'Contact damage continues after immunity expires without another movement step');
  assert.equal(attacker.x, 226);
});

test('weapon practice follows clipped real damage and grants exactly ten XP per defeated creature for every family', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const game = createGame(601);
    game.startRun();
    const state = openArena(game);
    game.switchWeapon(weapon);
    const target = { ...enemy(31001, 'slime', 250, 200), state: 'curled', curlTime: 100 };
    state.enemies = [target];
    let strikes = 0;
    while (target.hp > 0 && strikes++ < 4) {
      const beforeHP = target.hp;
      const beforeXP = state.player.weaponXP[weapon];
      assert.equal(game.attack(), true);
      const action = state.player.attackAction;
      assert.equal(state.player.weaponXP[weapon], beforeXP, 'Starting a strike cannot train a skill');
      releaseAttack(game);
      advance(game, 0.07);
      const applied = beforeHP - target.hp;
      assert.ok(applied > 0);
      assert.ok(Math.abs(state.player.weaponXP[weapon] - beforeXP - applied / target.maxHp * 10) < 1e-6, 'Overkill awards only the HP actually removed');
      advance(game, action.duration - action.elapsed);
    }
    assert.equal(target.hp, 0);
    assert.equal(state.player.weaponXP[weapon], 10);
    assert.equal(state.kills, 1);
    game.attack(); advance(game, 1);
    assert.equal(state.player.weaponXP[weapon], 10, 'A corpse or empty swing cannot produce another reward');
    for (const other of Object.keys(WEAPONS)) if (other !== weapon) assert.equal(state.player.weaponXP[other], 0);
  }
});

test('a practice rank gained at contact improves the next strike without altering committed stats, timing, or stamina', () => {
  const game = createGame(602);
  game.startRun();
  const state = openArena(game);
  state.player.weaponXP.sword = 19;
  state.enemies = [{ ...enemy(31002, 'slime', 250, 200, 100), state: 'curled', curlTime: 100 }];
  game.attack(); game.attack();
  const first = state.player.attackAction;
  const duration = first.duration;
  const contactTime = first.contactTime;
  assert.equal(first.damage, 22);
  releaseAttack(game);
  assert.equal(state.player.weaponXP.sword, 21.2);
  assert.match(state.notice.text, /^Sword level 2 · \+2% practice damage!$/);
  assert.equal(first.damage, 22, 'A rank-up cannot change the already committed swing');
  advance(game, duration - first.elapsed);
  const second = state.player.attackAction;
  assert.equal(second.damage, 22 * 1.02);
  assert.equal(second.duration, duration);
  assert.equal(second.contactTime, contactTime);
  assert.equal(state.player.stamina, 84);
});

test('weapon practice rewards cap at level150 and twenty percent damage, independently for each family', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const game = createGame(603);
    game.startRun();
    const state = openArena(game);
    game.switchWeapon(weapon);
    state.player.weaponXP[weapon] = MAX_XP - 1;
    state.enemies = [{ ...enemy(31003, 'slime', 250, 200, 1), state: 'curled', curlTime: 100 }];
    game.attack();
    const action = state.player.attackAction;
    assert.ok(Math.abs(action.damage - TIERS[0].damage * WEAPONS[weapon].damageMultiplier * (1 + getWeaponProgress(MAX_XP - 1).damageBonus)) < 1e-9);
    releaseAttack(game); advance(game, 0.07);
    assert.equal(state.player.weaponXP[weapon], MAX_XP);
    assert.match(state.notice.text, /level 150 · \+20% practice damage!/);
    advance(game, action.duration - action.elapsed);
    const beforeStamina = state.player.stamina;
    game.attack();
    assert.ok(Math.abs(state.player.attackAction.damage - TIERS[0].damage * WEAPONS[weapon].damageMultiplier * 1.2) < 1e-9);
    assert.equal(state.player.weaponXP[weapon], MAX_XP);
    assert.equal(state.player.stamina, beforeStamina - WEAPONS[weapon].staminaCost, 'Proficiency does not change the atomic attack cost');
  }
});

test('props, blocked material hits, sleeping wardens, shell shields, and shell collateral cannot farm weapon XP', () => {
  for (const kind of ['empty', 'crate', 'rock', 'sleeping warden', 'shellback']) {
    const game = createGame(604);
    game.startRun();
    const state = openArena(game);
    if (kind === 'crate' || kind === 'rock') state.destructibles = [prop(31004, kind, 250, 200)];
    if (kind === 'sleeping warden') Object.assign(state.boss, { x: 250, y: 200 });
    if (kind === 'shellback') state.enemies = [enemy(31005, 'shellback', 250, 200, 60), enemy(31006, 'slime', 335, 200)];
    game.attack(); releaseAttack(game);
    assert.deepEqual(state.player.weaponXP, { sword: 0, hammer: 0, bow: 0, staff: 0 }, kind);
    if (kind === 'crate') assert.equal(state.player.gatheringXP, 3, 'Harvesting still trains gathering');
    if (kind === 'shellback') {
      advance(game, 0.34);
      game.attack(); releaseAttack(game);
      advance(game, 0.45);
      assert.ok(state.kills >= 1, 'The launched shell actually damages another creature');
      assert.deepEqual(state.player.weaponXP, { sword: 0, hammer: 0, bow: 0, staff: 0 }, 'Curling, launching, and shell collateral give no proficiency');
    }
  }
});

test('melee and in-flight projectile practice credit the committed family after switching equipment', () => {
  for (const weapon of ['sword', 'bow']) {
    const game = createGame(605);
    game.startRun();
    const state = openArena(game);
    game.switchWeapon(weapon);
    const target = { ...enemy(31007, 'slime', weapon === 'bow' ? 500 : 250, 200, 1000), state: 'curled', curlTime: 100 };
    state.enemies = [target];
    game.attack();
    const action = state.player.attackAction;
    if (weapon === 'bow') {
      advance(game, action.contactTime);
      assert.equal(state.projectiles.length, 1);
      assert.equal(state.player.weaponXP.bow, 0, 'Releasing a projectile is not a confirmed hit');
    }
    game.switchWeapon(weapon === 'bow' ? 'sword' : 'bow');
    advance(game, 0.7);
    assert.ok(target.hp < 1000);
    assert.ok(Math.abs(state.player.weaponXP[weapon] - (1000 - target.hp) / 1000 * 10) < 1e-6);
    assert.equal(state.player.weaponXP[weapon === 'bow' ? 'sword' : 'bow'], 0);
  }
});

test('spread, piercing, splash, sword waves, and radial hammer hits attribute each real target once', () => {
  for (const mode of ['spread', 'piercing', 'splash', 'wave', 'radial']) {
    const game = createGame(606);
    game.startRun();
    const state = openArena(game);
    const weapon = mode === 'splash' ? 'staff' : mode === 'wave' ? 'sword' : mode === 'radial' ? 'hammer' : 'bow';
    game.switchWeapon(weapon);
    setMaterial(game, ['spread', 'wave', 'radial'].includes(mode) ? 3 : mode === 'piercing' ? 2 : 1);
    const points = mode === 'spread' ? [[400, 200], [400, 200 + Math.tan(0.17) * 200], [400, 200 - Math.tan(0.17) * 200]]
      : mode === 'piercing' ? [[360, 200], [420, 200], [500, 200]]
      : mode === 'splash' ? [[350, 200], [350, 230], [350, 270]]
      : mode === 'wave' ? [[250, 200], [400, 200]] : [[250, 200], [150, 200], [200, 250]];
    const targets = points.map(([x, y], index) => ({ ...enemy(31100 + index, 'slime', x, y, 10), state: 'curled', curlTime: 100 }));
    state.enemies = targets;
    game.attack();
    const action = state.player.attackAction;
    advance(game, action.contactTime);
    game.switchWeapon(weapon === 'sword' ? 'bow' : 'sword');
    advance(game, 0.9);
    const expectedKills = mode === 'spread' || mode === 'radial' ? 3 : 2;
    assert.equal(targets.filter((item) => item.hp <= 0).length, expectedKills, mode);
    assert.equal(state.player.weaponXP[weapon], expectedKills * 10, mode);
    for (const other of Object.keys(WEAPONS)) if (other !== weapon) assert.equal(state.player.weaponXP[other], 0, mode);
  }
});

test('weapon skills train only their actual damage, with bow volleys retaining family after equip changes', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const game = createGame(607);
    game.startRun();
    const state = openArena(game);
    game.switchWeapon(weapon);
    const target = { ...enemy(31200, 'slime', 250, 200, 100), state: 'curled', curlTime: 100 };
    state.enemies = [target];
    game.special();
    game.switchWeapon(weapon === 'sword' ? 'bow' : 'sword');
    advance(game, 0.4);
    assert.ok(target.hp < 100);
    assert.ok(Math.abs(state.player.weaponXP[weapon] - (100 - target.hp) / 100 * 10) < 1e-6, weapon);
    for (const other of Object.keys(WEAPONS)) if (other !== weapon) assert.equal(state.player.weaponXP[other], 0);
  }
});

test('an awake warden grants twenty proportional XP across weapons with no overkill or corpse reward', () => {
  const game = createGame(608);
  game.startRun();
  const state = openArena(game);
  Object.assign(state.boss, { x: 250, y: 200, state: 'chase', hp: 40, maxHp: 40, actionTimer: 100 });
  game.attack(); releaseAttack(game);
  assert.equal(state.player.weaponXP.sword, 11);
  const first = state.player.attackAction;
  advance(game, first.duration - first.elapsed);
  game.switchWeapon('hammer');
  game.attack(); releaseAttack(game);
  assert.equal(state.boss.hp, 0);
  assert.equal(state.player.weaponXP.hammer, 9);
  assert.equal(state.player.weaponXP.sword, 11);
  advance(game, 0.8);
  game.attack(); releaseAttack(game);
  assert.equal(state.player.weaponXP.hammer, 9);
  assert.equal(state.exit.active, true);
});

test('parry grants no repeatable practice XP, while its damaging Focus counter trains the latched weapon', () => {
  const game = createGame(609);
  game.startRun();
  const state = openArena(game);
  const attacker = enemy(31201, 'slime', 225, 200, 1000);
  state.enemies = [attacker];
  game.parry(); game.update(1 / 120);
  assert.equal(state.player.parryAction, null);
  assert.equal(state.player.focusTime, 2.5);
  assert.deepEqual(state.player.weaponXP, { sword: 0, hammer: 0, bow: 0, staff: 0 });
  game.attack();
  const action = state.player.attackAction;
  game.switchWeapon('hammer');
  releaseAttack(game);
  assert.equal(action.damage, 22 * 1.25);
  assert.equal(state.player.weaponXP.sword, 0.275);
  assert.equal(state.player.weaponXP.hammer, 0);
});

test('earned weapon practice and gathering carry through camp, biomes and new expeditions while snapshots isolate totals', () => {
  const game = createGame(610);
  game.startRun();
  const state = openArena(game);
  state.enemies = [{ ...enemy(31202, 'slime', 250, 200, 1), state: 'curled', curlTime: 100 }];
  state.destructibles = [prop(31203, 'crate', 260, 220)];
  game.attack(); releaseAttack(game);
  assert.equal(state.player.weaponXP.sword, 10);
  assert.equal(state.player.gatheringXP, 3);
  const copy = game.snapshot();
  copy.player.weaponXP.sword = 200;
  assert.equal(state.player.weaponXP.sword, 10);
  state.exit.active = true;
  state.bossDefeated = true;
  state.boss.hp = 0; state.boss.state = 'dead';
  state.player.x = state.exit.x; state.player.y = state.exit.y;
  game.interact();
  assert.equal(state.status, 'camp');
  assert.equal(state.player.weaponXP.sword, 10);
  game.chooseRelic(state.camp.options[0].id);
  game.continueExpedition();
  assert.equal(state.levelIndex, 1);
  assert.equal(state.player.weaponXP.sword, 10);
  assert.equal(state.player.gatheringXP, 3);
  game.startRun();
  assert.deepEqual(state.player.weaponXP, { sword: 10, hammer: 0, bow: 0, staff: 0 });
  assert.equal(state.player.gatheringXP, 3);
  assert.equal(state.profile.weaponXP.sword, 10);
  assert.equal(state.profile.gatheringXP, 3);
});
