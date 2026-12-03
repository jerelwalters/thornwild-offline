import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, WEAPONS } from '../dist/engine.js';
import { getAttackProfile } from '../dist/combat.js';
import { enemyPose } from '../dist/enemy-animation.js';

const json = (value) => JSON.parse(JSON.stringify(value));
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-7, message ?? `${actual} differs from ${expected}`);
function advance(game, seconds) {
  for (let remaining = seconds; remaining > 1e-10;) {
    const dt = Math.min(.01, remaining);
    game.update(dt); remaining -= dt;
  }
}
function arena(seed = 801) {
  const game = createGame(seed); game.startRun();
  const s = game.state, originals = s.enemies;
  const slime = originals.find((enemy) => enemy.type === 'slime');
  const shell = originals.find((enemy) => enemy.type === 'shellback');
  s.map.tiles = s.map.tiles.map((_, cell) => {
    const col = cell % s.map.cols, row = Math.floor(cell / s.map.cols);
    return col === 0 || row === 0 || col === s.map.cols - 1 || row === s.map.rows - 1 ? 1 : 0;
  });
  s.enemies = []; s.destructibles = []; s.pickups = []; s.projectiles = []; s.effects = [];
  Object.assign(s.player, { x: 200, y: 200, facing: .4, invulnerable: 0 });
  Object.assign(slime, { x: 200 + Math.cos(.4) * 50, y: 200 + Math.sin(.4) * 50, hp: 1000, maxHp: 1000, state: 'curled', curlTime: 100 });
  return { game, s, slime, shell };
}
function contact(game) {
  const action = game.state.player.attackAction;
  advance(game, action.contactTime - action.elapsed);
  return action;
}

test('a completed warden charge settles at rest and resumes real pursuit without stale movement velocity', () => {
  const { game, s } = arena(846), boss = s.boss;
  Object.assign(s.player, { invulnerable: 999 });
  Object.assign(boss, { state: 'chase', x: 400, y: 200, actionTimer: 0 });
  game.update(.001);
  assert.equal(boss.attackType, 'charge'); assert.equal(boss.state, 'windup');
  for (let i = 0; i < 100 && boss.state !== 'charging'; i++) game.update(.01);
  assert.equal(boss.state, 'charging'); near(boss.actionTimer, .7);
  const start = { x: boss.x, y: boss.y }, before = game.exportSave();
  let steps = 0;
  while (boss.state === 'charging' && steps < 100) { game.update(.01); steps++; }
  assert.ok(steps >= 70 && steps <= 71);
  assert.equal(boss.state, 'chase'); near(boss.actionTimer, 2.1);
  near(start.x - boss.x, steps * .01 * 245, 'Existing charging displacement remains unchanged');
  near(boss.y, start.y);
  assert.equal(boss.vx, 0); assert.equal(boss.vy, 0);
  const end = { x: boss.x, y: boss.y };
  advance(game, .3);
  assert.deepEqual({ x: boss.x, y: boss.y }, end);
  assert.equal(enemyPose(boss, { time: s.time, boss: true }).phase, 'idle');
  assert.equal(s.player.hp, 100); assert.equal(s.kills, 0);
  const rested = game.exportSave();
  assert.equal(rested.rngState, before.rngState); assert.equal(rested.nextId, before.nextId);
  const restored = createGame(847); assert.equal(restored.restoreSave(json(rested)), true);
  game.update(.01); restored.update(.01); assert.deepEqual(restored.exportSave(), game.exportSave());
  s.player.x = 800; game.update(.01);
  assert.ok(boss.vx > 0); assert.ok(boss.x > end.x);
  assert.equal(enemyPose(boss, { time: s.time, boss: true }).phase, 'move');
});

test('all weapon families record real hit direction at contact without changing HP, shove, stamina, XP, IDs, or RNG', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const { game, s, slime } = arena();
    s.enemies = [slime]; game.switchWeapon(weapon);
    const before = game.exportSave(), origin = { x: slime.x, y: slime.y };
    game.attack();
    const action = s.player.attackAction;
    assert.equal(action.contactTime, getAttackProfile(weapon).contactTime);
    advance(game, action.contactTime - .001);
    assert.equal(slime.hp, 1000); assert.equal(slime.flash, 0);
    assert.equal(Object.hasOwn(slime, 'hitAngle'), false);
    assert.equal(Object.hasOwn(slime, 'hitKind'), false);
    contact(game);
    if (weapon === 'bow' || weapon === 'staff') {
      assert.equal(slime.hp, 1000, 'Release itself cannot create impact metadata');
      assert.equal(Object.hasOwn(slime, 'hitKind'), false);
      game.update(.000001);
    }
    assert.equal(slime.hitKind, 'damage'); near(slime.hitAngle, .4);
    assert.ok(slime.flash > .1599 && slime.flash <= .16);
    near(slime.hp, 1000 - action.damage);
    near(slime.x - origin.x, 9 * Math.cos(.4)); near(slime.y - origin.y, 9 * Math.sin(.4));
    assert.equal(slime.state, 'curled');
    assert.equal(s.player.stamina, 100 - WEAPONS[weapon].staminaCost);
    near(s.player.weaponXP[weapon], action.damage / 1000 * 10);
    const after = game.exportSave();
    assert.equal(after.rngState, before.rngState, 'Directional metadata consumes no loot randomness');
    const existingIds = { sword: 2, hammer: 3, bow: 3, staff: 4 }[weapon];
    assert.equal(after.nextId - before.nextId, existingIds, 'No presentation effect or ID is added by a hit');
  }
});

test('all real weapons deliver boss hit angles while the warden keeps its HP rules, position, state, and warning resistance', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const { game, s } = arena(802);
    game.switchWeapon(weapon);
    Object.assign(s.boss, { x: 200 + Math.cos(.4) * 50, y: 200 + Math.sin(.4) * 50, hp: 1000, maxHp: 1000, state: 'chase', actionTimer: 100 });
    const point = { x: s.boss.x, y: s.boss.y };
    game.attack(); const action = contact(game);
    if (weapon === 'bow' || weapon === 'staff') game.update(.000001);
    assert.equal(s.boss.hitKind, 'damage'); near(s.boss.hitAngle, .4);
    near(s.boss.hp, 1000 - action.damage);
    assert.deepEqual({ x: s.boss.x, y: s.boss.y }, point, 'Wardens do not acquire the ordinary nine-unit shove');
    assert.equal(s.boss.state, 'chase');
    near(s.player.weaponXP[weapon], action.damage / 1000 * 20);
    assert.ok(s.boss.flash > .1599 && s.boss.flash <= .16);
  }
});

test('boss radial and weapon-skill feedback uses source-to-target direction rather than unrelated facing', () => {
  for (const mode of ['radial hammer', 'sword skill', 'hammer skill', 'staff skill']) {
    const { game, s } = arena(803);
    const weapon = mode.split(' ')[0] === 'radial' ? 'hammer' : mode.split(' ')[0];
    game.switchWeapon(weapon); s.player.facing = 0;
    const angle = mode === 'radial hammer' ? Math.PI : 2.1;
    Object.assign(s.boss, { x: 200 + Math.cos(angle) * 50, y: 200 + Math.sin(angle) * 50, hp: 1000, maxHp: 1000, state: 'chase', actionTimer: 100 });
    const point = { x: s.boss.x, y: s.boss.y };
    if (mode === 'radial hammer') { s.player.weaponTier = 3; game.attack(); contact(game); }
    else assert.equal(game.special(), true);
    assert.equal(s.boss.hitKind, 'damage'); near(s.boss.hitAngle, angle);
    assert.ok(s.boss.hp < 1000);
    assert.deepEqual({ x: s.boss.x, y: s.boss.y }, point);
  }
});

test('spread-arrow hit feedback follows its actual velocity after changing the equipped weapon', () => {
  for (const targetKind of ['enemy', 'boss']) {
    const { game, s, slime } = arena(804);
    game.switchWeapon('bow'); s.player.weaponTier = 3; s.player.facing = 0;
    const target = targetKind === 'enemy' ? slime : s.boss;
    Object.assign(target, { x: 200 + Math.cos(.17) * 200, y: 200 + Math.sin(.17) * 200, hp: 1000, maxHp: 1000, state: targetKind === 'boss' ? 'windup' : 'curled', actionTimer: 100, curlTime: 100 });
    if (targetKind === 'enemy') s.enemies = [target];
    game.attack(); contact(game); game.switchWeapon('sword');
    advance(game, .4);
    assert.equal(target.hitKind, 'damage'); near(target.hitAngle, .17);
    assert.ok(target.hp < 1000);
    assert.ok(s.player.weaponXP.bow > 0); assert.equal(s.player.weaponXP.sword, 0);
  }
});

test('an orb splash records the boss direction from its actual detonation point and avoids duplicate direct damage', () => {
  const { game, s, slime } = arena(805);
  s.player.facing = 0; game.switchWeapon('staff');
  Object.assign(slime, { x: 250, y: 200 }); s.enemies = [slime];
  Object.assign(s.boss, { x: 250, y: 230, hp: 1000, maxHp: 1000, state: 'chase', actionTimer: 100 });
  game.attack(); const action = contact(game), shot = s.projectiles[0];
  const dt = .000001, source = { x: shot.x + shot.vx * dt, y: shot.y + shot.vy * dt };
  game.update(dt);
  assert.equal(slime.hitKind, 'damage'); near(slime.hitAngle, 0);
  assert.equal(s.boss.hitKind, 'damage'); near(s.boss.hitAngle, Math.atan2(230 - source.y, 250 - source.x));
  near(slime.hp, 1000 - action.damage);
  near(s.boss.hp, 1000 - action.damage * .65);
  assert.equal(s.boss.x, 250); assert.equal(s.boss.y, 230);
});

test('shell curl and launch remain shield feedback while actual shell collateral becomes directional damage', () => {
  const { game, s, slime, shell } = arena(806);
  s.player.facing = 0;
  Object.assign(shell, { x: 250, y: 200, state: 'chase' });
  Object.assign(slime, { x: 335, y: 200 }); s.enemies = [shell, slime];
  Object.assign(s.boss, { x: 335, y: 230, hp: 1000, maxHp: 1000, state: 'chase', actionTimer: 0 });
  game.update(.001); // Begin a real charge warning; hits must not cancel that warning.
  const warningId = s.boss.telegraph.id, point = { x: s.boss.x, y: s.boss.y };
  game.attack(); contact(game);
  assert.equal(shell.state, 'curled'); assert.equal(shell.hp, 60);
  assert.equal(shell.hitKind, 'shell'); near(shell.hitAngle, 0);
  assert.equal(s.player.weaponXP.sword, 0);
  advance(game, s.player.attackAction.duration - s.player.attackAction.elapsed);
  game.attack(); contact(game);
  assert.equal(shell.state, 'rolling'); assert.equal(shell.hp, 60);
  assert.equal(shell.hitKind, 'shell'); near(shell.hitAngle, 0);
  advance(game, .24);
  assert.equal(slime.hp, 890); assert.equal(slime.hitKind, 'damage'); near(slime.hitAngle, 0);
  assert.equal(s.boss.hp, 890); assert.equal(s.boss.hitKind, 'damage'); near(s.boss.hitAngle, 0);
  assert.equal(s.boss.state, 'windup'); assert.equal(s.boss.telegraph.id, warningId);
  assert.deepEqual({ x: s.boss.x, y: s.boss.y }, point);
  assert.equal(s.player.weaponXP.sword, 0, 'Shell interactions retain the existing proficiency policy');
});

test('lethal hit metadata adds no new effects or random calls and preserves existing kill rewards', () => {
  const { game, s, slime } = arena(807);
  s.enemies = [slime]; slime.hp = slime.maxHp = 1;
  const before = game.exportSave();
  game.attack(); contact(game);
  assert.equal(slime.hitKind, 'damage'); near(slime.hitAngle, .4);
  assert.equal(slime.hp, 0); assert.equal(s.enemies.length, 0); assert.equal(s.kills, 1);
  assert.equal(s.player.weaponXP.sword, 10);
  assert.deepEqual(s.effects.map((effect) => effect.type), ['slash', 'burst']);
  const after = game.exportSave();
  assert.equal(after.rngState, (before.rngState + 0x6d2b79f5) >>> 0, 'The same one heal roll is the only random call');
  assert.ok([6, 7].includes(after.nextId - before.nextId), 'IDs cover only the existing action/slash/death/loot records');
  advance(game, .15);
  assert.equal(s.player.salvage, 4); assert.equal(s.player.resources.ore, 1);
  assert.equal(s.player.resources.wood, 10);
});

test('finite hit feedback and flash roundtrip in v2, while migrated version-one saves may omit both fields', () => {
  const { game, s, slime } = arena(808);
  s.enemies = [slime];
  Object.assign(s.boss, { x: slime.x, y: slime.y, hp: 1000, maxHp: 1000, state: 'chase', actionTimer: 100 });
  game.attack(); contact(game);
  const record = json(game.exportSave()), restored = createGame(99);
  assert.equal(record.version, 2);
  assert.equal(restored.restoreSave(record), true);
  assert.deepEqual(restored.exportSave(), record);
  assert.equal(restored.state.enemies[0].flash, slime.flash);
  assert.equal(restored.state.enemies[0].hitAngle, slime.hitAngle);
  assert.equal(restored.state.boss.hitAngle, s.boss.hitAngle);
  for (const entity of [...record.state.enemies, record.state.boss]) { delete entity.hitAngle; delete entity.hitKind; }
  const old = json(record); old.version = 1;
  delete old.state.profile; delete old.state.expeditionLevel; delete old.state.difficulty;
  for (const entity of [...old.state.enemies, old.state.boss]) { delete entity.level; delete entity.difficulty; }
  const legacy = createGame(98);
  assert.equal(legacy.restoreSave(old), true, 'Both optional fields remain absent in a valid older v1 payload');
  assert.deepEqual(legacy.exportSave(), record);
  assert.equal(Object.hasOwn(legacy.state.enemies[0], 'hitKind'), false);
  assert.equal(Object.hasOwn(legacy.state.boss, 'hitAngle'), false);
});

test('invalid optional feedback on either enemies or wardens fails restore atomically', () => {
  const { game, s, slime } = arena(809); s.enemies = [slime];
  game.attack(); contact(game);
  const original = json(game.exportSave());
  for (const target of ['enemy', 'boss']) for (const [key, value] of [
    ['hitAngle', NaN], ['hitAngle', Infinity], ['hitAngle', null], ['hitAngle', '0'],
    ['hitKind', 'blocked'], ['hitKind', 0], ['hitKind', null],
  ]) {
    const invalid = json(original);
    const entity = target === 'boss' ? invalid.state.boss : invalid.state.enemies[0];
    entity[key] = value;
    assert.equal(game.restoreSave(invalid), false, `${target}: ${key}=${String(value)}`);
    assert.deepEqual(game.exportSave(), original);
  }
});
