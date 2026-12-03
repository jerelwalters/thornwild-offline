import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, WEAPONS, BIOMES } from '../dist/engine.js';

const json = (value) => JSON.parse(JSON.stringify(value));
function advance(game, seconds, input = {}) {
  for (let remaining = seconds; remaining > 1e-9;) {
    const dt = Math.min(remaining, 0.05);
    game.update(dt, input);
    remaining -= dt;
  }
}
function pair(game) {
  const record = json(game.exportSave());
  game.clearAttackBuffer();
  const restored = createGame('different constructor seed');
  assert.equal(restored.restoreSave(record), true);
  assert.deepEqual(restored.exportSave(), record);
  assert.deepEqual(restored.snapshot(), game.snapshot());
  return restored;
}
function sameFuture(a, b, seconds, input = {}) {
  for (let remaining = seconds; remaining > 1e-9;) {
    const dt = Math.min(remaining, 0.017);
    a.update(dt, input); b.update(dt, input);
    assert.deepEqual(b.exportSave(), a.exportSave());
    remaining -= dt;
  }
}
function arena(game) {
  const s = game.state;
  const enemy = s.enemies.find((item) => item.type === 'slime') ?? s.enemies[0];
  const crate = s.destructibles.find((item) => item.type === 'crate');
  s.map.tiles = s.map.tiles.map((_, cell) => {
    const col = cell % s.map.cols, row = Math.floor(cell / s.map.cols);
    return col === 0 || row === 0 || col === s.map.cols - 1 || row === s.map.rows - 1 ? 1 : 0;
  });
  s.enemies = []; s.destructibles = [];
  Object.assign(s.player, { x: 200, y: 200, facing: 0, invulnerable: 0 });
  return { s, enemy, crate };
}
function makeCamp(game, selected = false, final = false) {
  if (final) game.newLevel(4);
  const s = game.state;
  s.enemies = []; s.kills = s.quota;
  Object.assign(s.boss, { state: 'chase', hp: 1, actionTimer: 100 });
  Object.assign(s.player, { x: s.boss.x - 50, y: s.boss.y, facing: 0 });
  assert.equal(game.attack(), true);
  advance(game, s.player.attackAction.contactTime + 0.001);
  assert.equal(s.bossDefeated, true);
  s.player.x = s.exit.x; s.player.y = s.exit.y;
  assert.equal(game.interact(), true);
  if (selected && !final) assert.equal(game.chooseRelic(s.camp.options[0].id), true);
  return s;
}

test('ready profiles save before starting; a populated expedition roundtrips all world, preparation, gear, and skill data', () => {
  const game = createGame(701);
  assert.equal(game.exportSave().version, 2);
  assert.equal(game.exportSave().state.status, 'ready');
  game.startRun();
  assert.equal(game.craft('campfire'), true);
  assert.equal(game.eatFood(), true);
  game.switchWeapon('bow');
  advance(game, 0.4, { moveX: 0.6, moveY: 0.2 });
  const before = game.snapshot();
  const restored = pair(game);
  assert.deepEqual(restored.snapshot(), before);
  assert.ok(restored.state.destructibles.length > 20);
  assert.equal(restored.state.enemies.length, before.quota);
  assert.equal(restored.state.structures[0].type, 'campfire');
  assert.ok(restored.state.player.foodTime > 0);
  sameFuture(game, restored, 0.5, { moveX: -0.3, aimX: 900, aimY: 300 });
});

test('every weapon preserves windup, contact/recovery, and ranged release without duplicate or missing damage', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    for (const phase of ['windup', 'active', 'recovery']) {
      const game = createGame(702);
      game.startRun();
      const { s, enemy } = arena(game);
      game.switchWeapon(weapon);
      Object.assign(enemy, { type: 'slime', r: 12, x: 500, y: 200, hp: 1000, maxHp: 1000, state: 'curled', curlTime: 100 });
      s.enemies = [enemy];
      game.attack();
      const action = s.player.attackAction;
      const elapsed = phase === 'windup' ? action.contactTime / 2 : phase === 'active' ? action.contactTime + action.activeTime / 2 : action.contactTime + action.activeTime + 0.02;
      advance(game, elapsed);
      assert.equal(action.phase, phase);
      const restored = pair(game);
      sameFuture(game, restored, 1.2);
      assert.equal(restored.state.player.attackAction, null);
      if (weapon === 'bow' || weapon === 'staff') assert.ok(restored.state.enemies[0].hp < 1000);
      else assert.equal(restored.state.enemies[0].hp, 1000, 'A distant target remains a melee miss');
    }
  }
});

test('export discards only waiting taps in its clone while keeping the live queue and committed action untouched', () => {
  const game = createGame(703); game.startRun();
  game.attack(); game.attack(); game.attack();
  const before = game.snapshot();
  const record = game.exportSave();
  assert.deepEqual(game.snapshot(), before);
  assert.equal(game.state.player.attackQueue.length, 2);
  assert.deepEqual(record.state.player.attackQueue, []);
  assert.deepEqual(record.state.player.attackAction, before.player.attackAction);
  const restored = createGame(1);
  assert.equal(restored.restoreSave(json(record)), true);
  const stamina = restored.state.player.stamina;
  advance(restored, 0.5);
  assert.equal(restored.state.player.attackAction, null);
  assert.deepEqual(restored.state.player.attackQueue, []);
  assert.equal(restored.state.player.stamina, stamina, 'No discarded waiter starts or pays stamina after resume');
});

test('parry readiness/recovery, dash direction, immunity, and last movement survive exact continuation', () => {
  for (const mode of ['parry ready', 'parry recovery', 'dash', 'last movement']) {
    const game = createGame(704); game.startRun();
    arena(game);
    if (mode.startsWith('parry')) { game.parry(); advance(game, mode === 'parry ready' ? 0.08 : 0.3); }
    else {
      advance(game, 0.05, { moveX: -0.4, moveY: 0.8 });
      if (mode === 'dash') { game.dash(); advance(game, 0.04); }
    }
    const restored = pair(game);
    if (mode === 'last movement') {
      assert.equal(game.dash(), true); assert.equal(restored.dash(), true);
      assert.equal(restored.state.player.dashX, game.state.player.dashX);
      assert.equal(restored.state.player.dashY, game.state.player.dashY);
    }
    sameFuture(game, restored, 0.8, { moveX: 0.3 });
  }
});

test('RNG, ID cursor, loot rolls, fractional skill credit, and subsequent fresh seeds continue deterministically', () => {
  const game = createGame(705); game.startRun();
  const { s, enemy, crate } = arena(game);
  Object.assign(enemy, { type: 'slime', r: 12, x: 260, y: 200, hp: 38, maxHp: 38, state: 'curled', curlTime: 100 });
  Object.assign(crate, { x: 250, y: 220 });
  s.enemies = [enemy]; s.destructibles = [crate];
  s.player.weaponXP.sword = 19;
  game.attack(); advance(game, 0.03);
  const restored = pair(game);
  sameFuture(game, restored, 0.4);
  assert.equal(restored.state.player.gatheringXP, 3);
  assert.ok(restored.state.player.weaponXP.sword > 19);
  assert.equal(game.attack(), true); assert.equal(restored.attack(), true);
  assert.equal(restored.state.player.attackAction.id, game.state.player.attackAction.id);
  sameFuture(game, restored, 0.5);
  assert.equal(restored.state.kills, 1);
  assert.ok(restored.state.player.resources.wood > 8);
  for (let run = 0; run < 2; run++) {
    game.startRun(); restored.startRun();
    assert.deepEqual(restored.exportSave(), game.exportSave(), 'Restoring initialSeed and runIndex preserves the next expedition sequence');
  }
});

test('navigation cache is serialized exactly and does not change blocked-route decisions after restoring', () => {
  const game = createGame(706); game.startRun();
  advance(game, 0.1, { moveX: 0.4 });
  const record = json(game.exportSave());
  assert.equal(record.pathField.length, 560);
  assert.ok(record.pathTarget >= 0);
  assert.ok(record.pathRefresh > 0);
  const restored = createGame(1);
  assert.equal(restored.restoreSave(record), true);
  assert.deepEqual(restored.exportSave().pathField, record.pathField);
  assert.equal(restored.exportSave().pathRefresh, record.pathRefresh);
  assert.equal(restored.exportSave().pathTarget, record.pathTarget);
  sameFuture(game, restored, 1.5, { moveX: 0.3, moveY: -0.2 });
});

test('boss telegraph aliases are relinked after JSON and retain identical warning expiry and slam results', () => {
  const game = createGame(707); game.startRun();
  const { s } = arena(game);
  s.kills = s.quota;
  Object.assign(s.boss, { state: 'chase', x: 290, y: 200, actionTimer: 0.001 });
  game.update(0.01);
  assert.equal(s.boss.state, 'windup');
  const record = json(game.exportSave());
  assert.notEqual(record.state.boss.telegraph, record.state.telegraphs[0], 'JSON duplicates the mark object');
  const restored = pair(game);
  assert.equal(restored.state.boss.telegraph, restored.state.telegraphs.find((mark) => mark.id === restored.state.boss.telegraph.id));
  sameFuture(game, restored, 1.1);
  assert.equal(restored.state.player.hp, game.state.player.hp);
  assert.equal(restored.state.boss.telegraph, null);
});

test('unchosen and chosen camp saves retain exact relic offers, purchases, bonuses, and next-biome continuation', () => {
  for (const selected of [false, true]) {
    const game = createGame(708); game.startRun();
    const s = makeCamp(game, selected);
    assert.equal(game.craft('campfire'), true);
    assert.equal(game.craft('meal'), true);
    const restored = pair(game);
    const frozen = restored.snapshot();
    restored.update(0.25, { moveX: 1 });
    assert.deepEqual(restored.snapshot(), frozen, 'A restored camp stays frozen');
    if (!selected) {
      const relic = s.camp.options[1].id;
      assert.equal(game.chooseRelic(relic), true); assert.equal(restored.chooseRelic(relic), true);
    }
    assert.equal(game.continueExpedition(), true); assert.equal(restored.continueExpedition(), true);
    assert.equal(restored.state.levelIndex, 1);
    assert.deepEqual(restored.exportSave(), game.exportSave());
    sameFuture(game, restored, 0.5);
  }
});

test('dead and victorious saves remain terminal and cannot resurrect through ordinary input', () => {
  for (const terminal of ['dead', 'victory']) {
    const game = createGame(709); game.startRun();
    if (terminal === 'victory') makeCamp(game, false, true);
    else {
      const { s, enemy } = arena(game);
      Object.assign(enemy, { type: 'slime', r: 12, x: 220, y: 200, state: 'chase' });
      s.enemies = [enemy]; s.player.hp = 1;
      game.update(0.001);
    }
    assert.equal(game.state.status, terminal);
    const restored = pair(game);
    const hp = restored.state.player.hp;
    assert.equal(restored.attack(), false); assert.equal(restored.parry(), false); assert.equal(restored.dash(), false);
    sameFuture(game, restored, 0.5, { moveX: 1 });
    assert.equal(restored.state.status, terminal);
    assert.equal(restored.state.player.hp, hp);
  }
});

test('exported and imported records have no mutable aliases to either running engine', () => {
  const game = createGame(710); game.startRun(); advance(game, 0.1);
  const record = game.exportSave();
  const restored = createGame(2);
  assert.equal(restored.restoreSave(record), true);
  const expected = restored.snapshot();
  record.state.player.resources.wood = 9999;
  record.state.player.weaponXP.sword = 200;
  record.state.map.tiles.fill(0);
  record.pathField.fill(559);
  record.lastMove.x = -1;
  assert.deepEqual(restored.snapshot(), expected);
  assert.deepEqual(game.snapshot(), expected);
  restored.state.player.resources.wood++;
  assert.equal(game.state.player.resources.wood, expected.player.resources.wood);
});

test('malformed saves fail atomically without changing world, RNG, IDs, navigation, or future seed sequence', () => {
  const game = createGame(711); game.startRun();
  const player = game.state.player;
  Object.assign(game.state.boss, { x: player.x + 90, y: player.y, state: 'chase', actionTimer: 0.001 });
  game.switchWeapon('bow'); game.attack(); advance(game, 0.13);
  const original = json(game.exportSave());
  assert.ok(original.state.effects.length && original.state.projectiles.length && original.state.telegraphs.length, 'Corruption cases start from real live visual/projectile/warning records');
  const changes = [
    (r) => { r.version = 3; },
    (r) => { r.rngState = -1; },
    (r) => { r.initialSeed = 1.2; },
    (r) => { r.runIndex = 0; },
    (r) => { r.nextId = r.state.boss.id; },
    (r) => { r.lastMove.x = NaN; },
    (r) => { r.pathField.pop(); },
    (r) => { r.pathField[0] = 560; },
    (r) => { r.pathTarget = 560; },
    (r) => { r.state.status = 'ready'; },
    (r) => { r.state.map.tiles.pop(); },
    (r) => { r.state.map.tiles[0] = 2; },
    (r) => { r.state.player.weapon = 'toString'; },
    (r) => { delete r.state.player.resources; },
    (r) => { r.state.player.weaponXP.bow = Infinity; },
    (r) => { delete r.state.player.bonuses.attackSpeed; },
    (r) => { r.state.player.attackQueue = [{ weapon: 'sword', angle: 0 }]; },
    (r) => { r.state.player.parryAction = {}; },
    (r) => { r.state.enemies[0].id = r.state.boss.id; },
    (r) => { r.state.enemies[0].type = 'constructor'; },
    (r) => { r.state.enemies[0].hitIds = [r.nextId]; },
    (r) => { r.state.destructibles[0].type = 'toString'; },
    (r) => { r.state.structures = [{ id: 1, type: 'forge' }]; },
    (r) => { r.state.projectiles = [{}]; },
    (r) => { r.state.projectiles[0].damage = -1; },
    (r) => { r.state.projectiles[0].splash = -1; },
    (r) => { r.state.projectiles[0].ttl = -0.01; },
    (r) => { r.state.effects = [{}]; },
    (r) => { r.state.effects[0].maxTtl = 0; },
    (r) => { r.state.effects[0].maxTtl = -1; },
    (r) => { r.state.effects[0].maxTtl = Infinity; },
    (r) => { r.state.effects[0].ttl = NaN; },
    (r) => { r.state.effects[0].ttl = -0.01; },
    (r) => { r.state.effects[0].ttl = r.state.effects[0].maxTtl + 0.01; },
    (r) => { r.state.telegraphs = [{}]; },
    (r) => { for (const mark of [r.state.telegraphs[0], r.state.boss.telegraph]) mark.maxTtl = 0; },
    (r) => { for (const mark of [r.state.telegraphs[0], r.state.boss.telegraph]) mark.maxTtl = -1; },
    (r) => { for (const mark of [r.state.telegraphs[0], r.state.boss.telegraph]) mark.ttl = mark.maxTtl + 0.01; },
    (r) => { r.state.boss.telegraph = { id: 1 }; },
    (r) => { r.state.boss.hp = 0; },
    (r) => { r.state.camp = {}; },
    (r) => { r.state.notice.text = 'x'.repeat(2001); },
  ];
  for (const change of changes) {
    const corrupt = json(original); change(corrupt);
    assert.equal(game.restoreSave(corrupt), false, change.toString());
    assert.deepEqual(game.exportSave(), original, 'Failure cannot partially restore state or hidden cursors');
  }
  for (const invalid of [null, undefined, [], {}, 'save', () => {}, { version: 1, recursive: null }]) {
    if (invalid && typeof invalid === 'object' && 'recursive' in invalid) invalid.recursive = invalid;
    assert.equal(game.restoreSave(invalid), false);
    assert.deepEqual(game.exportSave(), original);
  }
  const control = createGame(1); assert.equal(control.restoreSave(original), true);
  sameFuture(game, control, 0.3, { moveX: 0.3 });
  game.startRun(); control.startRun();
  assert.deepEqual(game.exportSave(), control.exportSave());
});

test('natural procedural saves restore at varied frames in all five biomes without regenerating the map', () => {
  for (let seed = 0; seed < 6; seed++) {
    const game = createGame(seed * 991); game.startRun();
    for (let level = 0; level < BIOMES.length; level++) {
      if (level) game.newLevel(level);
      game.switchWeapon(Object.keys(WEAPONS)[(seed + level) % 4]);
      game.attack();
      for (const elapsed of [0.03, 0.07, 0.2]) {
        advance(game, elapsed, { moveX: 0.2, moveY: -0.1 });
        const restored = pair(game);
        sameFuture(game, restored, 0.03);
      }
    }
  }
});

test('piercing hit history may reference removed enemies and still resumes without striking them twice', () => {
  const game = createGame(712); game.startRun();
  const originals = game.state.enemies.slice(0, 2);
  const { s } = arena(game);
  originals.forEach((enemy, index) => Object.assign(enemy, { type: 'slime', r: 12, x: index ? 450 : 350, y: 200, hp: index ? 1000 : 1, maxHp: index ? 1000 : 1, state: 'curled', curlTime: 100 }));
  s.enemies = originals;
  game.switchWeapon('bow');
  s.player.salvage = 100;
  Object.assign(s.player.resources, { wood: 100, stone: 100, ore: 100 });
  assert.equal(game.craft('forge'), true);
  assert.equal(game.upgrade('weapon'), true);
  game.attack(); advance(game, 0.32);
  assert.equal(originals[0].hp, 0);
  assert.equal(s.enemies.length, 1);
  assert.ok(s.projectiles[0].hitIds.includes(originals[0].id));
  assert.ok(!s.enemies.some((enemy) => enemy.id === s.projectiles[0].hitIds[0]));
  const restored = pair(game);
  sameFuture(game, restored, 0.6);
  assert.ok(restored.state.enemies[0].hp < 1000);
  assert.equal(restored.state.projectiles.length, 0);
});

test('a boss mark that just expired from the public warning list can still complete its committed slam', () => {
  const game = createGame(713); game.startRun();
  const { s } = arena(game);
  s.kills = s.quota;
  Object.assign(s.boss, { state: 'chase', x: 290, y: 200, actionTimer: 0 });
  game.update(1 / 120);
  for (let frame = 0; frame < 150 && s.telegraphs.length; frame++) game.update(1 / 120);
  assert.equal(s.boss.state, 'windup');
  assert.equal(s.telegraphs.length, 0);
  assert.ok(s.boss.telegraph);
  assert.ok(s.boss.telegraph.ttl <= 0);
  const restored = pair(game);
  sameFuture(game, restored, 0.1);
  assert.equal(restored.state.boss.telegraph, null);
  assert.ok(restored.state.player.hp < 100);
});

test('incoherent active timelines and malformed claimed relic choices are rejected without partial restoration', () => {
  const game = createGame(714); game.startRun(); game.attack();
  advance(game, 0.03);
  const good = json(game.exportSave());
  for (const change of [
    (r) => { r.state.player.attackAction.weapon = 'toString'; },
    (r) => { r.state.player.attackAction.contactFired = true; },
    (r) => { r.state.player.attackAction.phase = 'active'; },
    (r) => { r.state.player.attackAction.elapsed = r.state.player.attackAction.duration; },
    (r) => { r.state.player.attackAction.moveScale.windup = 1; },
    (r) => { r.state.player.attackCooldown = 0; },
    (r) => { r.state.player.dashTime = 0.1; },
    (r) => { r.state.player.comboCount = 2; },
    (r) => { r.state.player.x = 0; },
    (r) => { r.state.map.tiles[0] = 0; },
    (r) => { r.initialSeed = 41; r.state.player.weapon = 'invalid'; },
  ]) {
    const invalid = json(good); change(invalid);
    assert.equal(game.restoreSave(invalid), false);
    assert.deepEqual(game.exportSave(), good);
  }
  const camp = createGame(715); camp.startRun(); makeCamp(camp, true);
  const checkpoint = json(camp.exportSave());
  const invalid = json(checkpoint);
  invalid.state.camp.selected = null;
  assert.equal(camp.restoreSave(invalid), false, 'A claimed relic cannot become claimable again after load');
  assert.deepEqual(camp.exportSave(), checkpoint);
});
