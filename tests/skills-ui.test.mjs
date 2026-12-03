import test from 'node:test';
import assert from 'node:assert/strict';
import { getWeaponProgress, getGatheringProgress } from '../dist/engine.js';

const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-10,
  `${label}: expected ${expected}, received ${actual}`);

function checkProgress(model, expected, bonusKey, bonusPerRank, { minimum = 0, maximum = 5, bonus = expected.level * bonusPerRank } = {}) {
  for (const key of ['xp', 'level', 'levelXP', 'nextLevelXP']) assert.equal(model[key], expected[key], key);
  near(model.progress, expected.progress, 'bar fraction');
  near(model[bonusKey], bonus, bonusKey);
  for (const key of ['xp', 'level', 'levelXP', 'progress', bonusKey]) assert.ok(Number.isFinite(model[key]), key + ' stays finite');
  assert.ok(Number.isInteger(model.level) && model.level >= minimum && model.level <= maximum);
  assert.ok(model.progress >= 0 && model.progress <= 1, 'The UI bar stays within its bounds');
  if (model.nextLevelXP === null) {
    assert.equal(model.level, maximum); assert.equal(model.progress, 1, 'A mastered skill has a full bar and no invented next target');
  } else {
    assert.ok(model.nextLevelXP > model.levelXP, 'UI thresholds remain absolute and increase');
    assert.ok(model.xp >= model.levelXP && model.xp < model.nextLevelXP);
  }
}

const checkWeapon = (model, expected, bonus) => checkProgress(model, expected, 'damageBonus', 0, { minimum: 1, maximum: 150, bonus });

test('weapon skill display preserves old raw XP boundaries as levels1..6 and reaches a bounded level150 bar', () => {
  const rows = [
    [0, 1, 0, 20, 0, 0], [19.99, 1, 0, 20, 19.99 / 20, 0],
    [20, 2, 20, 50, 0, .02], [49.99, 2, 20, 50, 29.99 / 30, .02],
    [50, 3, 50, 90, 0, .04], [89.99, 3, 50, 90, 39.99 / 40, .04],
    [90, 4, 90, 140, 0, .06], [139.99, 4, 90, 140, 49.99 / 50, .06],
    [140, 5, 140, 200, 0, .08], [199.99, 5, 140, 200, 59.99 / 60, .08],
    [200, 6, 200, 270, 0, .1], [113240, 150, 113240, null, 1, .2], [200000, 150, 113240, null, 1, .2],
  ];
  for (const [input, level, levelXP, nextLevelXP, progress, bonus] of rows) {
    checkWeapon(getWeaponProgress(input), { xp: Math.min(input, 113240), level, levelXP, nextLevelXP, progress }, bonus);
  }
  for (let level = 7; level < 150; level++) {
    const model = getWeaponProgress(5 * (level - 1) * (level + 2));
    assert.equal(model.level, level); assert.equal(model.progress, 0);
    assert.ok(model.damageBonus > .1 && model.damageBonus < .2);
    assert.ok(Number.isFinite(model.nextLevelXP) && model.nextLevelXP > model.xp);
  }
});

test('gathering display preserves twelve-XP ranks, destruction increments and capped yield progression', () => {
  const rows = [
    [0, 0, 0, 12, 0], [3, 0, 0, 12, .25], [11.99, 0, 0, 12, 11.99 / 12],
    [12, 1, 12, 24, 0], [23.99, 1, 12, 24, 11.99 / 12],
    [24, 2, 24, 36, 0], [36, 3, 36, 48, 0], [48, 4, 48, 60, 0],
    [59.99, 4, 48, 60, 11.99 / 12], [60, 5, 60, null, 1], [1000, 5, 60, null, 1],
  ];
  for (const [input, level, levelXP, nextLevelXP, progress] of rows) {
    checkProgress(getGatheringProgress(input), { xp: Math.min(input, 60), level, levelXP, nextLevelXP, progress }, 'yieldBonus', .08);
  }
});

test('fractional skill XP produces a usable interval bar and floating-point rank completion does not leave it stuck', () => {
  checkWeapon(getWeaponProgress(35), { xp: 35, level: 2, levelXP: 20, nextLevelXP: 50, progress: .5 }, .02);
  checkProgress(getGatheringProgress(18), { xp: 18, level: 1, levelXP: 12, nextLevelXP: 24, progress: .5 }, 'yieldBonus', .08);
  const fractional = getWeaponProgress(7.333333333);
  near(fractional.xp, 7.33333333, 'Proportional XP retains display precision');
  near(fractional.progress, 7.33333333 / 20, 'The bar uses retained fractional XP');
  checkWeapon(getWeaponProgress(20 - 5e-7), { xp: 20, level: 2, levelXP: 20, nextLevelXP: 50, progress: 0 }, .02);
  checkProgress(getGatheringProgress(12 - 5e-7), { xp: 12, level: 1, levelXP: 12, nextLevelXP: 24, progress: 0 }, 'yieldBonus', .08);
});

test('invalid XP displays an initial level or gathering rank while finite overshoots remain bounded', () => {
  for (const input of [undefined, null, NaN, Infinity, -Infinity, -1, -.25, '20', {}, []]) {
    checkWeapon(getWeaponProgress(input), { xp: 0, level: 1, levelXP: 0, nextLevelXP: 20, progress: 0 }, 0);
    checkProgress(getGatheringProgress(input), { xp: 0, level: 0, levelXP: 0, nextLevelXP: 12, progress: 0 }, 'yieldBonus', .08);
  }
  checkWeapon(getWeaponProgress(Number.MAX_VALUE), { xp: 113240, level: 150, levelXP: 113240, nextLevelXP: null, progress: 1 }, .2);
  checkProgress(getGatheringProgress(Number.MAX_VALUE), { xp: 60, level: 5, levelXP: 60, nextLevelXP: null, progress: 1 }, 'yieldBonus', .08);
});
