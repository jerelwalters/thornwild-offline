import test from 'node:test';
import assert from 'node:assert/strict';
import { Renderer } from '../dist/renderer.js';
import { createGame } from '../dist/engine.js';
import { COSMETICS, rollLoot } from '../dist/progression.js';

function scene(angle = 0, reducedMotion = false) {
  const game = createGame(504); game.startRun();
  const operations = [], ctx = new Proxy({}, { get(target, key) {
    return key in target ? target[key] : (...args) => operations.push([key, ...args]);
  }, set(target, key, value) { target[key] = value; operations.push(['style', key, value]); return true; } });
  const renderer = Object.assign(Object.create(Renderer.prototype), {
    ctx, canvas: { dataset: {} }, angle, width: 390, height: 600, introOffset: 0, reducedMotion, time: 1.3,
    heroBody: () => null,
    sprite() { throw Error('RPG loot must not fall back to an unrelated atlas sprite'); },
  });
  renderer.transform(game.state);
  return { renderer, game, operations };
}

test('real level100/150 reward drops render as readable bags without changing loot or simulation', () => {
  for (const level of [100, 150]) for (const angle of [0, .5, 1]) for (const quiet of [false, true]) {
    const { renderer, game, operations } = scene(angle, quiet);
    const loot = rollLoot({ seed: 'render-gear', enemyLevel: level, difficulty: 5, boss: true });
    assert.ok(loot.items.length);
    const pickup = { id: 404, type: 'loot', x: game.state.player.x, y: game.state.player.y, loot };
    const before = JSON.stringify({ pickup, state: game.state });
    renderer.drawObject({ kind: 'pickup', value: pickup }, game.state, {});
    assert.ok(operations.some(([op, text]) => op === 'fillText' && text === `Lv${level}`));
    assert.ok(operations.some(([op]) => op === 'stroke'));
    const anchor = operations.find(([op]) => op === 'translate'), expected = renderer.project(pickup.x, pickup.y);
    assert.equal(anchor[1], expected.x);
    assert.equal(anchor[2], expected.y - (quiet ? 0 : Math.sin(renderer.time * 4 + pickup.id) * 2));
    assert.equal(operations.filter(([op]) => op === 'save').length, operations.filter(([op]) => op === 'restore').length);
    assert.equal(JSON.stringify({ pickup, state: game.state }), before);
  }
});

test('owned cosmetic accents use their actual catalog color at the ground anchor and have no combat effect', () => {
  for (const [id, cosmetic] of Object.entries(COSMETICS)) for (const angle of [0, 1]) {
    const { renderer, game, operations } = scene(angle, true), state = game.state;
    assert.equal(game.buyDemo(id).ok, true); assert.equal(game.equipCosmetic(id).ok, true);
    const before = JSON.stringify(state), rings = [];
    renderer.floorRing = (...args) => rings.push(args);
    renderer.drawObject({ kind: 'hero', value: state.player }, state, { facing: 0, state: 'idle', frame: 0 });
    assert.deepEqual(rings, [[state.player.x, state.player.y, 21, cosmetic.color, { alpha: .65, lineWidth: 2 }]]);
    assert.equal(JSON.stringify(state), before);
    assert.equal(operations.filter(([op]) => op === 'save').length, operations.filter(([op]) => op === 'restore').length);
    assert.equal(game.equipCosmetic(null).ok, true); rings.length = 0;
    renderer.drawObject({ kind: 'hero', value: state.player }, state, { facing: 0, state: 'idle', frame: 0 });
    assert.equal(rings.length, 0);
  }
});

test('actual socketed Cinder and Storm projectile rendering retains the spell color instead of the metal tier', () => {
  for (const id of ['cinder-sigil', 'storm-prism']) {
    const { game, renderer, operations } = scene();
    const purchase = game.buyDemo(id); assert.equal(purchase.ok, true);
    const weaponId = game.state.profile.equipped.weapons.sword;
    assert.equal(game.socketPower(weaponId, 0, purchase.itemId).ok, true);
    assert.equal(game.selectPower(purchase.itemId).ok, true);
    assert.equal(game.special(), true);
    const projectile = game.state.projectiles.find(p => p.owner === 'player'); assert.ok(projectile?.spellId);
    const before = JSON.stringify(projectile);
    renderer.drawProjectile(projectile, game.state.player);
    assert.ok(operations.some(([op, key, value]) => op === 'style' && key === 'strokeStyle' && value === projectile.color));
    assert.equal(JSON.stringify(projectile), before);
  }
});
