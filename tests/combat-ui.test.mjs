import test from 'node:test';
import assert from 'node:assert/strict';
import { getComboDisplay, getParryDisplay } from '../dist/combat.js';
import { createGame } from '../dist/engine.js';

test('the chain display distinguishes current contact, accepted taps, and unrequested strikes', () => {
  const player = { comboCount: 3, comboTimer: 1, attackQueue: [{}, {}],
    attackAction: { comboCount: 1, phase: 'windup' } };
  assert.deepEqual(getComboDisplay(player), { stage: 1, queued: 2, label: 'Strike 1/3', pips: ['active', 'queued', 'queued'] });
  player.attackAction.phase = 'active';
  assert.deepEqual(getComboDisplay(player).pips, ['contact', 'queued', 'queued']);
  player.attackAction = { comboCount: 2, phase: 'recovery' }; player.attackQueue.shift();
  assert.deepEqual(getComboDisplay(player), { stage: 2, queued: 1, label: 'Strike 2/3', pips: ['complete', 'active', 'queued'] });
});

test('the third strike is labeled as a finisher without claiming a confirmed hit', () => {
  const player = { comboCount: 3, comboTimer: 1.15, attackQueue: [], attackAction: { comboCount: 3, phase: 'windup' } };
  assert.equal(getComboDisplay(player).label, 'Finisher!');
  player.attackAction = null;
  assert.deepEqual(getComboDisplay(player), { stage: 3, queued: 0, label: 'Chain complete', pips: ['complete', 'complete', 'complete'] });
  player.comboTimer = 0;
  assert.deepEqual(getComboDisplay(player), { stage: 0, queued: 0, label: 'Tap to chain', pips: ['idle', 'idle', 'idle'] });
});

test('clearing two queued taps updates the display while preserving the committed strike', () => {
  const game = createGame(309); game.startRun();
  const player = game.state.player;
  game.attack(); game.attack(); game.attack();
  const action = player.attackAction;
  assert.equal(getComboDisplay(player).queued, 2);
  game.clearAttackBuffer();
  assert.equal(player.attackAction, action);
  assert.deepEqual(getComboDisplay(player).pips, ['active', 'idle', 'idle']);
  assert.equal(getComboDisplay(player).queued, 0);
});

test('queued strikes crossing into a new chain keep their count without relabeling completed slots', () => {
  const player = { comboCount: 2, comboTimer: 1, attackQueue: [{}, {}], attackAction: { comboCount: 2, phase: 'active' } };
  assert.deepEqual(getComboDisplay(player), { stage: 2, queued: 2, label: 'Strike 2/3', pips: ['complete', 'contact', 'queued'] });
  player.attackAction = { comboCount: 1, phase: 'windup' }; player.attackQueue = [{}];
  assert.deepEqual(getComboDisplay(player).pips, ['active', 'queued', 'idle']);
});

test('parry display follows a real guard window, recovery and cooldown without changing the engine', () => {
  const game = createGame(501); game.startRun();
  game.state.enemies = []; game.state.destructibles = [];
  const p = game.state.player;
  assert.deepEqual(getParryDisplay(p), { state: 'ready', label: 'Parry [R]', hint: 'Ready', ready: true });
  assert.equal(game.parry(), true);
  const guard = p.parryAction;
  assert.deepEqual(getParryDisplay(p), { state: 'window', label: 'Parry ready', hint: 'Guard', ready: false });
  for (let i = 0; i < 20; i++) game.update(.01);
  assert.equal(getParryDisplay(p).state, 'window', 'The inclusive .2-second engine window stays visibly active');
  game.update(.01);
  assert.deepEqual(getParryDisplay(p), { state: 'recovery', label: 'Parry recovering', hint: 'Recover', ready: false });
  for (let i = 0; i < 30; i++) game.update(.01);
  assert.equal(p.parryAction, null);
  assert.equal(getParryDisplay(p).state, 'cooldown');
  p.parryCooldown = .001;
  assert.equal(getParryDisplay(p).hint, '0.1s', 'A positive cooldown never claims zero seconds');
  p.parryCooldown = 0;
  assert.equal(getParryDisplay(p).ready, true);
  assert.equal(guard.window, .2); assert.equal(guard.duration, .5);
});

test('parry display explains rejected stamina, dodge and committed-swing requests while recovery remains cancellable', () => {
  const game = createGame(502); game.startRun();
  game.state.enemies = []; game.state.destructibles = [];
  const p = game.state.player;
  p.stamina = 11.999;
  assert.equal(game.parry(), false);
  assert.deepEqual(getParryDisplay(p), { state: 'tired', label: 'Parry needs 12 stamina', hint: 'Tired', ready: false });
  p.stamina = 12; assert.equal(getParryDisplay(p).ready, true);
  p.stamina = 100; assert.equal(game.dash(), true);
  assert.equal(getParryDisplay(p).state, 'dodge'); assert.equal(game.parry(), false);
  for (let i = 0; i < 20; i++) game.update(.01);
  assert.equal(game.attack(), true);
  assert.equal(getParryDisplay(p).state, 'attack'); assert.equal(game.parry(), false);
  while (p.attackAction.phase !== 'recovery') game.update(.01);
  assert.equal(getParryDisplay(p).ready, true);
  assert.equal(game.parry(), true, 'The cue agrees with the engine at the recovery-cancel boundary');
});
