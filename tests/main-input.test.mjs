import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../dist/engine.js';
import { dispatchAttack, dispatchHeldAttack } from '../dist/controls.js';

function arena() {
  const game = createGame(77);
  game.startRun();
  const state = game.state;
  state.map.tiles.fill(0);
  state.destructibles = [];
  state.pickups = [];
  state.projectiles = [];
  Object.assign(state.player, { x: 200, y: 200, facing: 0, invulnerable: 1000 });
  const target = { id: 99001, type: 'slime', x: 260, y: 200, r: 12, hp: 1000, maxHp: 1000, state: 'curled', curlTime: 100, flash: 0, vx: 0, vy: 0, hitIds: [] };
  state.enemies = [target];
  return { game, state, player: state.player, target };
}

test('moving held attacks reacquire a real target after each completed strike instead of using the stick heading', () => {
  const { game, player, target } = arena();
  game.attack(); // The initial physical press already committed its aim.
  const starts = [];
  let resolutions = 0;
  const resolveAim = () => { resolutions++; return target; };
  for (let frame = 0; frame < 60; frame++) {
    const input = { moveX: 0, moveY: 1, attack: true };
    game.update(1 / 60, input);
    if (dispatchHeldAttack(game, input, resolveAim)) {
      const expected = Math.atan2(target.y - player.y, target.x - player.x);
      starts.push(player.attackAction);
      assert.ok(Math.abs(player.attackAction.angle - expected) < 1e-10, 'Each new strike uses the target from the updated world');
      assert.ok(Math.abs(player.attackAction.angle - Math.PI / 2) > 1, 'Moving down does not redirect the strike down');
    }
  }
  assert.ok(starts.length >= 3, 'Continuous hold starts subsequent strikes');
  assert.equal(resolutions, starts.length, 'Aim is resolved once for each new held strike');
  assert.ok(new Set(starts.map((action) => action.angle)).size >= 3, 'Aim follows the changing player-to-target angle');
  assert.ok(target.hp < 950, 'The real engine lands follow-up strikes while the player moves');
});

test('held input never resolves aim, changes committed direction, or fills the tap queue during an active strike', () => {
  const { game, player } = arena();
  game.attack();
  const action = player.attackAction;
  let resolutions = 0;
  const resolveAim = () => { resolutions++; return { x: 100, y: 200 }; };
  for (let frame = 0; frame < 17; frame++) {
    const input = { moveX: 0, moveY: 1, attack: true };
    game.update(1 / 60, input);
    assert.equal(dispatchHeldAttack(game, input, resolveAim), false);
    assert.equal(player.attackAction.id, action.id);
    assert.equal(player.attackAction.angle, 0);
    assert.deepEqual(player.attackQueue, []);
  }
  assert.equal(resolutions, 0);
  assert.equal(player.stamina, 92, 'Held polling never pays for an unstarted extra strike');
  game.update(0.05, { moveY: 1 });
  assert.equal(player.attackAction, null);
  assert.equal(dispatchHeldAttack(game, { attack: true }, resolveAim), true);
  assert.equal(resolutions, 1);
  assert.notEqual(player.attackAction.id, action.id);
  assert.ok(player.attackAction.angle < -2, 'The next commitment can use a different aim');
  assert.equal(player.stamina, 84);
});

test('releasing held input cannot schedule another strike when the current recovery ends', () => {
  const { game, player, target } = arena();
  let resolutions = 0;
  const resolveAim = () => { resolutions++; return target; };
  assert.equal(dispatchHeldAttack(game, { attack: true }, resolveAim), true);
  for (let frame = 0; frame < 17; frame++) {
    game.update(1 / 60);
    dispatchHeldAttack(game, { attack: true }, resolveAim);
  }
  for (let frame = 0; frame < 30; frame++) {
    game.update(1 / 60);
    assert.equal(dispatchHeldAttack(game, { attack: false }, resolveAim), false);
  }
  assert.equal(resolutions, 1);
  assert.equal(player.attackAction, null);
  assert.deepEqual(player.attackQueue, []);
  assert.equal(target.hp, 978);
});

test('a fresh recovery press queues its new leftward aim while the moving rightward strike remains committed', () => {
  const { game, state, player, target } = arena();
  const left = { ...target, id: 99002, x: 140 };
  state.enemies.push(left);
  const resolveAim = (input) => input.pointer;
  assert.equal(dispatchAttack(game, { pointer: target }, resolveAim), true);
  const first = player.attackAction;
  assert.equal(first.angle, 0);
  game.update(0.22, { moveY: 1 });
  assert.equal(player.facing, Math.PI / 2, 'Movement has changed the uncommitted facing direction');
  const pointer = { x: 140, y: player.y };
  assert.equal(dispatchAttack(game, { pointer }, resolveAim), true);
  assert.equal(player.attackAction.id, first.id);
  assert.equal(first.angle, 0, 'Fresh input cannot redirect the current strike');
  assert.equal(player.attackQueue[0].angle, Math.PI, 'The new request captures leftward aim instead of the stick heading');
  assert.equal(player.stamina, 92, 'The queued press has no cost before it starts');
  game.update(0.100001, { moveY: 1 });
  assert.notEqual(player.attackAction.id, first.id);
  assert.equal(player.attackAction.angle, Math.PI);
  assert.equal(player.stamina, 84);
  game.update(0.09);
  assert.equal(target.hp, 978);
  assert.equal(left.hp, 978, 'The actual engine lands the queued strike on the newly selected side');
});

test('three rapid physical taps retain FIFO aim and complete exactly one three-strike combo after release', () => {
  const { game, state, player, target } = arena();
  const left = { ...target, id: 99003, x: 140 };
  const down = { ...target, id: 99004, x: 200, y: 260 };
  state.enemies.push(left, down);
  const resolveAim = (input) => input.pointer;
  assert.equal(dispatchAttack(game, { pointer: target }, resolveAim), true);
  const first = player.attackAction;
  game.update(0.04, { moveY: 1 });
  assert.equal(first.phase, 'windup', 'Extra taps arrive early, before the old late-buffer window');
  const leftAim = { x: 140, y: player.y }, downAim = { x: player.x, y: 300 };
  assert.equal(dispatchAttack(game, { pointer: leftAim }, resolveAim), true);
  assert.equal(dispatchAttack(game, { pointer: downAim }, resolveAim), true);
  assert.equal(player.attackAction.id, first.id);
  assert.equal(first.angle, 0);
  assert.deepEqual(player.attackQueue, [{ weapon: 'sword', angle: Math.PI }, { weapon: 'sword', angle: Math.PI / 2 }]);
  assert.equal(player.stamina, 92, 'Queued taps reserve no stamina before their strikes start');
  leftAim.x = 999; downAim.y = -999;
  const actions = new Map([[first.id, first]]);
  const neverAim = () => assert.fail('Released input must not reacquire aim or synthesize a strike');
  for (let frame = 0; frame < 180; frame++) {
    game.update(1 / 120, { moveX: .2, moveY: .4 });
    assert.equal(dispatchHeldAttack(game, { attack: false }, neverAim), false);
    if (player.attackAction) actions.set(player.attackAction.id, player.attackAction);
    if (!player.attackAction && !player.attackQueue.length) break;
  }
  const strikes = [...actions.values()];
  assert.equal(strikes.length, 3, 'Three taps create exactly three accepted actions');
  assert.deepEqual(strikes.map((action) => action.comboCount), [1, 2, 3]);
  assert.deepEqual(strikes.map((action) => action.finisher), [false, false, true]);
  assert.deepEqual(strikes.map((action) => action.angle), [0, Math.PI, Math.PI / 2], 'Movement and mutable pointer objects cannot redirect accepted taps');
  assert.ok(strikes.every((action) => action.contactFired), 'Each real action reaches contact once');
  assert.equal(player.stamina, 76, 'Only the three started sword strikes are charged');
  assert.equal(player.attackAction, null);
  assert.deepEqual(player.attackQueue, []);
  for (const [victim, action] of [[target, strikes[0]], [left, strikes[1]], [down, strikes[2]]]) {
    assert.ok(Math.abs(victim.hp - (1000 - action.damage)) < 1e-8, 'Each FIFO aim lands exactly one strike on its own side');
  }
  assert.ok(strikes[2].damage > strikes[1].damage, 'The third real strike is the stronger combo finisher');
});

test('a fourth rapid tap rejects without replacing accepted FIFO aim, charging stamina, or cancelling the action', () => {
  const { game, player, target } = arena();
  let resolutions = 0;
  const resolveAim = (input) => { resolutions++; return input.pointer; };
  for (const pointer of [target, { x: 140, y: 200 }, { x: 200, y: 260 }]) {
    assert.equal(dispatchAttack(game, { pointer }, resolveAim), true);
  }
  const first = player.attackAction, queue = structuredClone(player.attackQueue);
  assert.equal(dispatchAttack(game, { pointer: { x: 200, y: 100 } }, resolveAim), false);
  assert.equal(resolutions, 4, 'Every physical tap still captures its own fresh intent');
  assert.equal(player.attackAction, first); assert.equal(first.angle, 0); assert.equal(first.elapsed, 0);
  assert.deepEqual(player.attackQueue, queue, 'Overflow cannot overwrite either accepted follow-up');
  assert.equal(player.attackQueue.length, 2); assert.equal(player.stamina, 92);
});

test('a physical press and same-frame held polling cannot create a duplicate queued strike', () => {
  const { game, player, target } = arena();
  let resolutions = 0;
  const resolveAim = () => { resolutions++; return target; };
  const input = { pointer: target, attack: true };
  assert.equal(dispatchAttack(game, input, resolveAim), true);
  const first = player.attackAction;
  assert.equal(dispatchHeldAttack(game, input, resolveAim), false);
  for (let frame = 0; frame < 17; frame++) {
    game.update(1 / 60);
    assert.equal(dispatchHeldAttack(game, input, resolveAim), false);
  }
  assert.equal(resolutions, 1); assert.deepEqual(player.attackQueue, []);
  game.update(.1);
  assert.equal(dispatchHeldAttack(game, { attack: false }, resolveAim), false);
  assert.equal(player.attackAction, null); assert.deepEqual(player.attackQueue, []);
  assert.equal(first.contactFired, true); assert.equal(target.hp, 978);
});

test('clearing queued tap intent preserves the active strike and prevents both follow-ups after release', () => {
  const { game, state, player, target } = arena();
  const left = { ...target, id: 99005, x: 140 }, down = { ...target, id: 99006, x: 200, y: 260 };
  state.enemies.push(left, down);
  const resolveAim = (input) => input.pointer;
  for (const pointer of [target, left, down]) assert.equal(dispatchAttack(game, { pointer }, resolveAim), true);
  game.update(.04);
  const first = player.attackAction, snapshot = structuredClone(first);
  assert.equal(player.attackQueue.length, 2);
  game.clearAttackBuffer();
  assert.deepEqual(player.attackQueue, []); assert.deepEqual(player.attackAction, snapshot);
  assert.equal(player.stamina, 92, 'Clearing unstarted intent has no stamina cost or refund');
  for (let frame = 0; frame < 60; frame++) {
    game.update(1 / 120);
    assert.equal(dispatchHeldAttack(game, { attack: false }, resolveAim), false);
  }
  assert.equal(first.contactFired, true); assert.equal(player.attackAction, null); assert.deepEqual(player.attackQueue, []);
  assert.equal(target.hp, 978); assert.equal(left.hp, 1000); assert.equal(down.hp, 1000);
});

test('held Attack waits through a real parry and acquires exactly one fresh Focus counter after frontal success', () => {
  const { game, state, player, target } = arena();
  player.invulnerable = 0; // Success must come from the guard, not the fixture's immunity.
  const left = { ...target, id: 99007, x: 140 };
  state.enemies.push(left);
  let resolutions = 0;
  const resolveAim = () => { resolutions++; return left; };
  assert.equal(game.parry(), true);
  const guard = player.parryAction;
  assert.equal(guard.angle, 0); assert.equal(player.stamina, 88);
  for (let frame = 0; frame < 6; frame++) {
    game.update(1 / 120);
    assert.equal(dispatchHeldAttack(game, { attack: true }, resolveAim), false);
    assert.equal(player.parryAction, guard); assert.equal(player.attackAction, null);
    assert.equal(player.facing, 0, 'Held polling does not resolve the new leftward intent during guard');
    assert.deepEqual(player.attackQueue, []);
  }
  assert.equal(resolutions, 0); assert.equal(player.stamina, 88);
  const attacker = { ...target, id: 99008, type: 'stalker', x: 225, state: 'lunging',
    actionTimer: .4, vx: -245, vy: 0, attackTimer: 0, curlTime: 0 };
  state.enemies.push(attacker);
  game.update(1 / 120);
  assert.equal(player.hp, 100); assert.equal(player.parryAction, null, 'Real frontal contact releases successful guard immediately');
  assert.equal(attacker.state, 'staggered'); assert.equal(player.focusTime, 2.5);
  assert.ok(state.effects.some((effect) => effect.type === 'parry'));
  assert.equal(player.attackAction, null); assert.deepEqual(player.attackQueue, []);
  assert.equal(dispatchHeldAttack(game, { attack: true }, resolveAim), true);
  const counter = player.attackAction;
  assert.equal(resolutions, 1); assert.equal(counter.angle, Math.PI, 'The counter resolves new aim instead of inheriting the guard heading');
  assert.equal(counter.damage, 22 * 1.25, 'The newly committed counter captures actual Focus damage');
  assert.equal(player.stamina, 80); assert.deepEqual(player.attackQueue, []);
  for (let frame = 0; frame < 15; frame++) {
    game.update(1 / 120);
    assert.equal(dispatchHeldAttack(game, { attack: true }, resolveAim), false);
    assert.equal(player.attackAction.id, counter.id); assert.equal(counter.angle, Math.PI);
    assert.deepEqual(player.attackQueue, []);
  }
  assert.equal(left.hp, 1000 - 22 * 1.25, 'The real Focus counter lands on its fresh target');
  assert.equal(target.hp, 1000); assert.equal(attacker.hp, 1000);
  for (let frame = 0; frame < 30; frame++) {
    game.update(1 / 120);
    assert.equal(dispatchHeldAttack(game, { attack: false }, resolveAim), false);
  }
  assert.equal(resolutions, 1); assert.equal(player.attackAction, null); assert.deepEqual(player.attackQueue, []);
  assert.equal(left.hp, 1000 - 22 * 1.25, 'Releasing after the counter leaves no synthesized follow-up');
});
