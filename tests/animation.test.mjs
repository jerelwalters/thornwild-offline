import test from 'node:test';
import assert from 'node:assert/strict';
import { HeroAnimator, weaponPose, getCombatOrientation } from '../dist/animation.js';
import { ATTACK_PROFILES, getAttackProfile, getAttackPose } from '../dist/combat.js';
import { createGame, WEAPONS } from '../dist/engine.js';
import { Renderer } from '../dist/renderer.js';

const player = (values = {}) => ({ x: 100, y: 100, hp: 100, weapon: 'sword', weaponTier: 1, facing: Math.PI / 2, attackAction: null, attackCooldown: 0, comboCount: 0, comboTimer: 0, dashTime: 0, ...values });
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-8, message || `${actual} differs from ${expected}`);
const action = (weapon = 'sword', values = {}) => ({ id: 1, weapon, tier: 1, angle: 0, elapsed: 0, comboCount: 1, finisher: false, ...getAttackProfile(weapon), ...values });
function stepRight(animator, p, distance = 13, options = {}) { p.x += distance; return animator.update(p, .1, options); }
function advanceAnimated(game, animator, seconds, options = {}) {
  for (let remaining = seconds; remaining > 1e-9;) {
    const dt = Math.min(.01, remaining);
    game.update(dt); animator.update(game.state.player, dt, options);
    remaining -= dt;
  }
}

function timelineSamples(profile) {
  const end = profile.contactTime + profile.activeTime, recovery = profile.duration - end;
  return [0, .3, .55, .8].map((t) => profile.contactTime * t)
    .concat([0, .3, .55, .8].map((t) => profile.contactTime + profile.activeTime * t))
    .concat([0, .14, .27, .4, .54, .67, .8, .94].map((t) => end + recovery * t));
}

test('side walking cycles all eight true stride poses by distance and stops at rest', () => {
  const animator = new HeroAnimator(), p = player(); animator.update(p, .016);
  const frames = [];
  for (let i = 0; i < 8; i++) {
    const pose = stepRight(animator, p); frames.push(pose.sideWalkFrame);
    assert.equal(pose.facing, 0);
  }
  assert.deepEqual(frames, [1, 2, 3, 4, 5, 6, 7, 0]);
  const idle = animator.update(p, .016);
  assert.equal(idle.state, 'idle'); assert.equal(idle.sideWalkFrame, 2);
  p.y -= 26;
  assert.ok(animator.update(p, .1).frame >= 4);
  p.x -= 26;
  assert.equal(animator.update(p, .1).flip, true);
});

test('passing and foot-contact phases depend on distance rather than refresh rate', () => {
  const a = new HeroAnimator(), b = new HeroAnimator(), p = player(), q = player();
  a.update(p, .016); b.update(q, .016);
  const passing = stepRight(a, p, 26);
  for (let i = 0; i < 4; i++) stepRight(b, q, 6.5);
  assert.equal(passing.sideWalkFrame, 2); assert.equal(passing.sideWalkFrame, b.current.sideWalkFrame);
  near(passing.gaitPhase, b.current.gaitPhase);
  assert.equal(stepRight(a, p, 26).sideWalkFrame, 4);
  assert.equal(stepRight(a, p, 26).sideWalkFrame, 6);
  assert.equal(stepRight(a, p, 26).sideWalkFrame, 0);
});

for (const [direction, sign, legacyBase] of [['down', 1, 0], ['up', -1, 4]]) {
  test(`${direction} walking cycles eight distinct poses over one 104-unit stride and preserves legacy fallback frames`, () => {
    const animator = new HeroAnimator(), p = player();
    animator.update(p, .016);
    const frames = [];
    for (let step = 1; step <= 8; step++) {
      p.y += sign * 13;
      const pose = animator.update(p, .1);
      frames.push(pose.walkFrame);
      assert.equal(pose.state, 'walk');
      assert.equal(pose.sideWalkFrame, pose.walkFrame, 'The old side field remains an alias');
      assert.equal(pose.frame, legacyBase + Math.floor(step / 2) % 4, 'Four-frame legacy artwork retains its original sampling');
      assert.equal(pose.flip, false, 'Vertical anatomy stays unmirrored');
      near(pose.facing, sign * Math.PI / 2);
    }
    assert.deepEqual(frames, [1, 2, 3, 4, 5, 6, 7, 0]);
    assert.equal(new Set(frames).size, 8);
    near(animator.walkDistance, 104);
    near(animator.current.gaitPhase, 0);
  });
}

test('vertical gait reaches the same phase with split travel and larger movement increments', () => {
  for (const sign of [-1, 1]) {
    const large = new HeroAnimator(), split = new HeroAnimator(), p = player(), q = player();
    large.update(p, .016); split.update(q, .016);
    p.y += sign * 52;
    let direct = large.update(p, .1);
    for (let step = 0; step < 8; step++) { q.y += sign * 6.5; split.update(q, .0125); }
    assert.equal(direct.walkFrame, 4);
    assert.equal(split.current.walkFrame, 4);
    near(direct.gaitPhase, split.current.gaitPhase);
    near(large.walkDistance, split.walkDistance);
    p.y += sign * 39;
    direct = large.update(p, .075);
    for (let step = 0; step < 3; step++) { q.y += sign * 13; split.update(q, .025); }
    assert.equal(direct.walkFrame, 7);
    assert.equal(split.current.walkFrame, 7);
    near(direct.gaitPhase, split.current.gaitPhase);
    p.y += sign * 13; q.y += sign * 13;
    assert.equal(large.update(p, .025).walkFrame, 0);
    assert.equal(split.update(q, .025).walkFrame, 0);
  }
});

test('vertical walking freezes on pause, holds stable idle, and resumes the accumulated stride', () => {
  for (const sign of [-1, 1]) {
    const animator = new HeroAnimator(), p = player();
    animator.update(p, .016);
    p.y += sign * 39;
    const moving = animator.update(p, .1);
    assert.equal(moving.walkFrame, 3);
    const frozen = structuredClone(moving);
    for (let update = 0; update < 4; update++) assert.deepEqual(animator.update(p, 0), frozen);
    near(animator.walkDistance, 39);
    const stopped = structuredClone(animator.update(p, .016));
    assert.equal(stopped.state, 'idle');
    assert.equal(stopped.walkFrame, 2);
    assert.equal(stopped.sideWalkFrame, 2);
    assert.equal(stopped.frame, sign > 0 ? 0 : 4);
    assert.equal(stopped.moving, false);
    for (let update = 0; update < 20; update++) assert.deepEqual(animator.update(p, .016), stopped, 'Stationary updates never advance the gait');
    near(animator.walkDistance, 39);
    near(animator.current.gaitPhase, frozen.gaitPhase);
    p.y += sign * 13;
    assert.equal(animator.update(p, .1).walkFrame, 4, 'Walking resumes at the next distance phase');
  }
});

test('walking phase stays continuous across world direction changes and real camera projection changes', () => {
  const game = createGame(518), animator = new HeroAnimator();
  game.startRun();
  const state = game.state, p = state.player;
  const renderer = Object.create(Renderer.prototype);
  Object.assign(renderer, { angle: 0, width: 960, height: 640, introOffset: 0 });
  renderer.transform(state);
  const projectFacing = (world) => renderer.screenAngle(world);
  animator.update(p, .016, { projectFacing });
  p.y += 26;
  let pose = animator.update(p, .1, { projectFacing });
  assert.equal(pose.walkFrame, 2);
  near(pose.gaitPhase, Math.PI / 2);
  p.y -= 13;
  pose = animator.update(p, .1, { projectFacing });
  assert.equal(pose.walkFrame, 3, 'Reversing vertical direction does not restart the stride');
  near(pose.facing, projectFacing(-Math.PI / 2));
  p.x += 13;
  pose = animator.update(p, .1, { projectFacing });
  assert.equal(pose.walkFrame, 4, 'Changing to side travel shares the same accumulated stride');
  renderer.angle = 1; renderer.transform(state);
  p.y += 13;
  pose = animator.update(p, .1, { projectFacing });
  assert.equal(pose.walkFrame, 5);
  near(pose.facing, projectFacing(Math.PI / 2));
  near(pose.gaitPhase, Math.PI * 1.25);
  renderer.angle = 0; renderer.transform(state);
  p.y += 13;
  pose = animator.update(p, .1, { projectFacing });
  assert.equal(pose.walkFrame, 6);
  assert.equal(pose.sideWalkFrame, 6);
  near(pose.gaitPhase, Math.PI * 1.5);
  near(animator.walkDistance, 78);
});

test('idle and carried weapons ignore mouse aim; locomotion follows actual travel', () => {
  const animator = new HeroAnimator(), p = player({ facing: 0 });
  let pose = animator.update(p, .016);
  const angles = Object.fromEntries(Object.keys(WEAPONS).map((weapon) => [weapon, weaponPose(weapon, pose).angle]));
  for (const aim of [Math.PI, -.8, .5, -Math.PI / 2]) {
    p.facing = aim; pose = animator.update(p, .016);
    assert.equal(pose.facing, Math.PI / 2);
    for (const weapon of Object.keys(WEAPONS)) near(weaponPose(weapon, pose).angle, angles[weapon]);
  }
  const right = stepRight(animator, p);
  assert.equal(right.facing, 0); assert.equal(right.flip, false);
  assert.deepEqual(Object.keys(weaponPose('sword', right)), ['angle'], 'Carry poses contain no unused fake recoil or hand offsets');
});

test('vertical sword carry uses the front/back hand angles only for idle and walking, including sector boundaries', () => {
  const downLeft = Math.PI - 1.2, downRight = 1.2;
  const boundary = Math.acos(.55), epsilon = 1e-7;
  const cases = [
    [0, downRight], [Math.PI, downLeft],
    [Math.PI / 2, downLeft], [-Math.PI / 2, downRight],
    [boundary - epsilon, downRight], [boundary + epsilon, downLeft],
    [-Math.PI + boundary - epsilon, downLeft], [-Math.PI + boundary + epsilon, downRight],
  ];
  for (const state of ['idle', 'walk']) {
    for (const [facing, expected] of cases) near(weaponPose('sword', { state, facing }).angle, expected);
    for (const [vertical, expected] of [[Math.PI / 2, downLeft], [-Math.PI / 2, downRight]]) {
      for (const offset of [-1e-9, 0, 1e-9]) for (const wrap of [-Math.PI * 2, 0, Math.PI * 2]) {
        near(weaponPose('sword', { state, facing: vertical + offset + wrap }).angle, expected, 'Tiny cosine signs do not switch vertical carry hands');
      }
    }
  }
  for (const state of ['dodge', 'attack', 'guard', undefined]) {
    near(weaponPose('sword', { state, facing: Math.PI / 2 }).angle, downRight, 'Dodge and missing-sheet combat fallback retain their old angle');
    near(weaponPose('sword', { state, facing: -Math.PI / 2 }).angle, downRight);
    near(weaponPose('sword', { state, facing: Math.PI }).angle, downLeft);
    near(weaponPose('sword', { state, facing: 0 }).angle, downRight);
  }
});

test('staff retains its original carry angle in every locomotion and fallback state', () => {
  const facings = [0, Math.PI / 2, -Math.PI / 2, Math.PI];
  const expected = [-Math.PI / 2 + .12, -Math.PI / 2 + .12, -Math.PI / 2 + .12, -Math.PI / 2 - .12];
  for (const state of ['idle', 'walk', 'dodge', 'attack', 'guard', 'parry', undefined]) {
    for (const [index, facing] of facings.entries()) assert.deepEqual(weaponPose('staff', { state, facing }), { angle: expected[index] });
  }
});

test('hammer carries head-up across cardinal views, left-sector boundaries, wrapping, and fallback states', () => {
  const boundary = Math.acos(.55), epsilon = 1e-7;
  const cases = [
    [0, 0], [Math.PI / 2, 0], [-Math.PI / 2, 0], [Math.PI, Math.PI], [-Math.PI, Math.PI],
    [Math.PI - boundary - epsilon, 0], [Math.PI - boundary + epsilon, Math.PI],
    [-Math.PI + boundary - epsilon, Math.PI], [-Math.PI + boundary + epsilon, 0],
    [boundary - epsilon, 0], [boundary + epsilon, 0],
  ];
  for (const state of ['idle', 'walk', 'attack', 'guard', 'parry', undefined]) {
    for (const [facing, expected] of cases) for (const wrap of [-Math.PI * 2, 0, Math.PI * 2]) {
      assert.deepEqual(weaponPose('hammer', { state, facing: facing + wrap }), { angle: expected });
    }
  }
});

test('bow carry mirrors its upright curve toward the body without a half-turn across sectors and wrapped views', () => {
  const boundary = Math.acos(.55), epsilon = 1e-7;
  const cases = [
    [0, false], [Math.PI / 2, false], [-Math.PI / 2, true], [Math.PI, true], [-Math.PI, true],
    [boundary - epsilon, false], [boundary + epsilon, false],
    [-boundary + epsilon, false], [-boundary - epsilon, true],
    [Math.PI - boundary - epsilon, false], [Math.PI - boundary + epsilon, true],
    [-Math.PI + boundary - epsilon, true], [-Math.PI + boundary + epsilon, true],
  ];
  for (const state of ['idle', 'walk', 'attack', 'guard', 'parry', undefined]) {
    for (const [facing, mirror] of cases) for (const wrap of [-Math.PI * 2, 0, Math.PI * 2]) {
      assert.deepEqual(weaponPose('bow', { state, facing: facing + wrap }), { angle: mirror ? .1 : -.1, flipX: mirror });
    }
  }
});

test('hammer and bow dodge carry follow the body flip even when it disagrees with the facing sector', () => {
  for (const facing of [0, Math.PI / 2, -Math.PI / 2, Math.PI, Math.PI * 3, -Math.PI * 3]) {
    for (const flip of [false, true]) {
      assert.deepEqual(weaponPose('hammer', { state: 'dodge', facing, flip }), { angle: flip ? Math.PI : 0 });
      assert.deepEqual(weaponPose('bow', { state: 'dodge', facing, flip }), { angle: flip ? .1 : -.1, flipX: flip });
    }
  }
});

test('sword carry hand follows actual camera-projected travel while preserving the locomotion phase', () => {
  const downLeft = Math.PI - 1.2, downRight = 1.2;
  for (const [world, topDownAngle, angledAngle] of [[.9, downRight, downLeft], [.9 + Math.PI, downLeft, downRight]]) {
    const game = createGame(602), animator = new HeroAnimator(); game.startRun();
    const state = game.state, p = state.player;
    const renderer = Object.create(Renderer.prototype);
    Object.assign(renderer, { angle: 0, width: 960, height: 640, introOffset: 0 });
    renderer.transform(state);
    const projectFacing = (angle) => renderer.screenAngle(angle);
    animator.update(p, .016, { projectFacing });
    p.x += Math.cos(world) * 13; p.y += Math.sin(world) * 13;
    const walking = animator.update(p, .1, { projectFacing });
    assert.equal(walking.state, 'walk');
    near(weaponPose('sword', walking).angle, topDownAngle);
    const phase = walking.gaitPhase, distance = animator.walkDistance;
    p.facing = -world; // A new pointer aim must not choose non-combat carry anatomy.
    renderer.angle = 1; renderer.transform(state);
    const angled = animator.update(p, .016, { projectFacing });
    assert.equal(angled.state, 'idle');
    near(weaponPose('sword', angled).angle, angledAngle);
    near(angled.gaitPhase, phase);
    near(animator.walkDistance, distance);
    renderer.angle = 0; renderer.transform(state);
    const restored = animator.update(p, .016, { projectFacing });
    near(weaponPose('sword', restored).angle, topDownAngle);
    near(restored.gaitPhase, phase);
    assert.equal(restored.combatFrame, null);
  }
});

test('front and back idle/walking sword carry ignore pointer aim outside an explicit attack', () => {
  for (const [sign, expected] of [[1, Math.PI - 1.2], [-1, 1.2]]) {
    const animator = new HeroAnimator(), p = player();
    animator.update(p, .016);
    p.y += sign * 13;
    near(weaponPose('sword', animator.update(p, .1)).angle, expected);
    for (const pointerAim of [0, Math.PI, -Math.PI / 2, Math.PI / 2]) {
      p.facing = pointerAim;
      const idle = animator.update(p, .016);
      assert.equal(idle.state, 'idle');
      near(idle.facing, sign * Math.PI / 2);
      near(weaponPose('sword', idle).angle, expected);
      p.y += sign * 13;
      const walking = animator.update(p, .1);
      assert.equal(walking.state, 'walk');
      near(weaponPose('sword', walking).angle, expected);
      assert.equal(walking.combatFrame, null);
    }
  }
});

test('only an explicit engine action can start combat animation', () => {
  const animator = new HeroAnimator(), p = player(); animator.update(p, .016);
  p.attackCooldown = 10; p.specialCooldown = 7; p.weapon = 'staff'; p.facing = 0;
  const idle = animator.update(p, .016);
  assert.equal(idle.state, 'idle'); assert.equal(idle.combatFrame, null); assert.equal(idle.phase, null);
});

for (const [weapon, baseContact] of [['sword', .08], ['hammer', .18], ['bow', .12], ['staff', .10]]) {
  test(`${weapon} shared timing scales windup and recovery without removing contact`, () => {
    const base = getAttackProfile(weapon), fast = getAttackProfile(weapon, 5, .1);
    assert.equal(base.contactTime, baseContact);
    assert.deepEqual(base.moveScale, weapon === 'hammer' ? { windup: .35, active: .2, recovery: .8 } : { windup: .55, active: .35, recovery: .8 });
    assert.ok(Object.isFrozen(base.moveScale));
    assert.equal(base.frameCount, 16); assert.equal(base.contactFrame, 4); assert.equal(base.guardFrame, 15);
    assert.equal(base.duration, ATTACK_PROFILES[weapon].duration);
    assert.equal(base.duration, WEAPONS[weapon].cooldown);
    near(fast.duration / base.duration, fast.contactTime / base.contactTime);
    near(fast.duration / base.duration, fast.activeTime / base.activeTime);
    assert.ok(fast.contactTime > 0 && fast.duration < base.duration);
  });

  test(`${weapon} owns sixteen ordered poses and reaches contact frame4 exactly at engine contact time`, () => {
    const a = action(weapon), animator = new HeroAnimator(), p = player({ weapon, attackAction: a });
    const frames = [];
    for (const elapsed of timelineSamples(a)) {
      a.elapsed = elapsed;
      const pose = animator.update(p, .016);
      frames.push(pose.combatFrame);
      assert.equal(pose.combatWeapon, weapon); assert.equal(pose.combatTier, 1);
      assert.notEqual(pose.frame, 13, 'Unarmed punch art is not used by new normal attacks');
    }
    assert.deepEqual(frames, Array.from({ length: 16 }, (_, i) => i));
    assert.equal(getAttackPose({ ...a, elapsed: a.contactTime - 1e-9 }).phase, 'windup');
    const contact = getAttackPose({ ...a, elapsed: a.contactTime });
    assert.equal(contact.frame, 4); assert.equal(contact.phase, 'active'); assert.equal(contact.contactProgress, 0);
    const recovery = getAttackPose({ ...a, elapsed: a.contactTime + a.activeTime });
    assert.equal(recovery.frame, 8); assert.equal(recovery.phase, 'recovery');
    assert.equal(getAttackPose({ ...a, elapsed: a.duration }).phase, 'complete');
  });

  test(`${weapon} actual damage or projectile release waits for its visible contact pose`, () => {
    const game = createGame(282), animator = new HeroAnimator(); game.startRun();
    const s = game.state, p = s.player;
    s.map.tiles.fill(0); s.destructibles = []; s.enemies = [];
    p.weapon = weapon; p.facing = 0;
    const melee = weapon === 'sword' || weapon === 'hammer';
    if (melee) s.enemies.push({ id: 999, type: 'slime', x: p.x + 45, y: p.y, r: 12, hp: 1, maxHp: 1, state: 'chase', vx: 0, vy: 0, flash: 0 });
    animator.update(p, .016);
    assert.equal(game.attack(), true);
    assert.equal(animator.update(p, .016).combatFrame, 0, 'First input visibly starts the actual guard/windup');
    const contactTime = p.attackAction.contactTime;
    game.update(contactTime - .001);
    const before = animator.update(p, .016);
    assert.equal(before.phase, 'windup'); assert.equal(before.combatFrame, 3);
    assert.equal(s.kills, 0); assert.equal(s.projectiles.length, 0);
    game.update(.001);
    const contact = animator.update(p, .016);
    assert.equal(contact.phase, 'active'); assert.equal(contact.combatFrame, 4);
    assert.equal(p.attackAction.contactFired, true);
    if (melee) assert.equal(s.kills, 1); else assert.ok(s.projectiles.length > 0);
  });
}

test('explicit action direction, weapon and tier remain fixed through movement, equip and camera changes', () => {
  const animator = new HeroAnimator(), a = action('hammer', { tier: 3, angle: 0 }), p = player({ attackAction: a });
  let camera = 0;
  const projectFacing = (world) => world + camera;
  const first = animator.update(p, .016, { projectFacing });
  assert.equal(first.actionId, 1);
  p.weapon = 'bow'; p.weaponTier = 5; p.facing = Math.PI; p.y -= 13; a.elapsed = a.contactTime * .5;
  const windup = animator.update(p, .016, { projectFacing });
  assert.equal(windup.combatWeapon, 'hammer'); assert.equal(windup.combatTier, 3); assert.equal(windup.facing, 0);
  camera = .5; a.elapsed = a.contactTime + a.activeTime + .01;
  const recovery = animator.update(p, .016, { projectFacing });
  assert.equal(recovery.attackWorldFacing, 0); near(recovery.attackFacing, .5);
  assert.equal(recovery.phase, 'recovery'); assert.equal(recovery.actionId, 1);
  p.attackAction = null;
  assert.equal(animator.update(p, .016, { projectFacing }).state, 'idle', 'Equip does not restart an old action or carry its old guard');
});

test('combo stage and finisher follow the committed action rather than the player counter or queued taps', () => {
  for (const stage of [1, 2, 3]) {
    const animator = new HeroAnimator(), a = action('sword', { comboCount: stage, finisher: stage === 3 });
    const p = player({ attackAction: a, comboCount: stage, attackQueue: [] });
    const started = animator.update(p, .016);
    assert.equal(started.comboStage, stage); assert.equal(started.finisher, stage === 3);
    assert.equal(started.combatFrame, 0);
    p.comboCount = stage % 3 + 1;
    p.attackQueue.push({ weapon: 'hammer', angle: Math.PI }, { weapon: 'bow', angle: -Math.PI / 2 });
    a.elapsed = a.contactTime;
    const contact = animator.update(p, .016);
    assert.equal(contact.comboStage, stage); assert.equal(contact.finisher, stage === 3);
    assert.equal(contact.combatWeapon, 'sword'); assert.equal(contact.actionId, a.id);
    assert.equal(contact.combatFrame, 4); assert.equal(contact.attackWorldFacing, 0);
    p.comboCount = 0; p.attackQueue = [];
    a.elapsed = a.contactTime + a.activeTime;
    const recovery = animator.update(p, .016);
    assert.equal(recovery.comboStage, stage); assert.equal(recovery.finisher, stage === 3);
    assert.equal(recovery.combatFrame, 8);
    a.elapsed = a.duration - .005;
    assert.equal(animator.update(p, .016).comboStage, stage, 'Even late active presentation comes from the committed action');
    // A genuine completion retains this engine counter/window; cancellation clears them.
    p.comboCount = stage; p.comboTimer = 1.15; p.attackAction = null;
    const guard = animator.update(p, .016);
    assert.equal(guard.state, 'guard'); assert.equal(guard.comboStage, stage);
    assert.equal(guard.finisher, stage === 3);
  }
});

test('three combo stages increase whole-body lunge while preserving authored timing and reduced-motion frames', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    for (const [index, peak] of [1.8, 2.2, 3].entries()) {
      const stage = index + 1, a = action(weapon, { comboCount: stage, finisher: stage === 3 });
      a.elapsed = a.contactTime + a.activeTime / 2 + 1e-9;
      const p = player({ weapon, attackAction: a });
      const pose = new HeroAnimator().update(p, .016);
      near(pose.bodyOffset.x, peak); near(pose.bodyOffset.y, 0);
      assert.equal(pose.comboStage, stage); assert.equal(pose.finisher, stage === 3);
      assert.equal(pose.phase, 'active'); assert.equal(pose.combatFrame, 6);
      const quiet = new HeroAnimator().update(p, .016, { reducedMotion: true });
      assert.deepEqual(quiet.bodyOffset, { x: 0, y: 0 }); assert.equal(quiet.lean, 0);
      assert.equal(quiet.comboStage, stage); assert.equal(quiet.finisher, stage === 3);
      assert.equal(quiet.combatFrame, pose.combatFrame); assert.equal(quiet.facing, pose.facing);
      assert.equal(quiet.flip, pose.flip); assert.equal(quiet.combatWeapon, pose.combatWeapon);
    }
  }
});

for (const weapon of Object.keys(WEAPONS)) {
  test(`${weapon} real engine chain exposes stages1→2→3 with contact frame4 and matching retained guards`, () => {
    const game = createGame(114), animator = new HeroAnimator(); game.startRun();
    const s = game.state, p = s.player;
    s.map.tiles.fill(0); s.enemies = []; s.destructibles = [];
    p.weapon = weapon; p.facing = 0;
    animator.update(p, .016);
    for (const stage of [1, 2, 3]) {
      assert.equal(game.attack(), true);
      const committed = p.attackAction;
      const windup = animator.update(p, .016);
      assert.equal(windup.comboStage, stage); assert.equal(windup.finisher, stage === 3);
      assert.equal(windup.combatFrame, 0);
      game.update(committed.contactTime);
      const contact = animator.update(p, .016);
      assert.equal(contact.comboStage, stage); assert.equal(contact.finisher, stage === 3);
      assert.equal(contact.combatFrame, 4); assert.equal(committed.contactFired, true);
      let remaining = committed.duration - committed.elapsed - .005;
      while (remaining > 1e-9) {
        const dt = Math.min(.1, remaining); game.update(dt); remaining -= dt;
      }
      const recovery = animator.update(p, .016);
      assert.equal(recovery.comboStage, stage); assert.equal(recovery.combatFrame, 15);
      game.update(.005);
      assert.equal(p.attackAction, null);
      const guard = animator.update(p, .016);
      assert.equal(guard.state, 'guard'); assert.equal(guard.comboStage, stage);
      assert.equal(guard.finisher, stage === 3); assert.equal(guard.combatFrame, 15);
    }
  });
}

test('two queued clicks advance each weapon through three committed stages without an idle animation gap', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const game = createGame(921), animator = new HeroAnimator(); game.startRun();
    const s = game.state, p = s.player;
    s.map.tiles.fill(0); s.enemies = []; s.destructibles = [];
    p.weapon = weapon;
    animator.update(p, .016);
    const angles = [0, .2, .4];
    for (const angle of angles) { p.facing = angle; assert.equal(game.attack(), true); }
    assert.equal(p.attackQueue.length, 2);
    for (const stage of [1, 2, 3]) {
      const committed = p.attackAction;
      const started = animator.update(p, .016);
      assert.equal(started.state, 'attack'); assert.equal(started.comboStage, stage);
      assert.equal(started.finisher, stage === 3); assert.equal(started.combatFrame, 0);
      near(started.attackWorldFacing, angles[stage - 1]);
      assert.equal(p.attackQueue.length, 3 - stage);
      game.update(committed.contactTime - committed.elapsed);
      const contact = animator.update(p, .016);
      assert.equal(contact.combatFrame, 4); assert.equal(contact.comboStage, stage);
      assert.equal(committed.contactFired, true);
      let remaining = committed.duration - committed.elapsed, next;
      while (remaining > 1e-9) {
        const dt = Math.min(.1, remaining);
        game.update(dt); next = animator.update(p, dt); remaining -= dt;
      }
      if (stage < 3) {
        assert.equal(next.state, 'attack', 'An accepted follow-up replaces recovery directly');
        assert.equal(next.comboStage, stage + 1); assert.equal(next.combatFrame, 0);
        assert.notEqual(next.actionId, committed.id);
      } else {
        assert.equal(next.state, 'guard'); assert.equal(next.comboStage, 3);
        assert.equal(next.finisher, true); assert.equal(next.combatFrame, 15);
        assert.equal(p.attackAction, null); assert.equal(p.attackQueue.length, 0);
      }
    }
  }
});

test('dash cancellation removes windup visuals and cannot produce a delayed ghost strike', () => {
  const game = createGame(191), animator = new HeroAnimator(); game.startRun();
  const s = game.state, p = s.player;
  s.map.tiles.fill(0); s.enemies = []; s.destructibles = []; p.weapon = 'bow';
  animator.update(p, .016); game.attack(); game.update(.03);
  assert.equal(animator.update(p, .016).phase, 'windup');
  assert.equal(game.dash(), true);
  const dodge = animator.update(p, .016);
  assert.equal(dodge.state, 'dodge'); assert.equal(dodge.combatFrame, null); assert.equal(dodge.actionId, null);
  assert.equal(dodge.comboStage, 0); assert.equal(dodge.finisher, false);
  game.update(.25); game.update(.25);
  const after = animator.update(p, .016);
  assert.equal(after.combatFrame, null); assert.equal(s.projectiles.length, 0);
  assert.equal(after.comboStage, 0); assert.equal(after.finisher, false);
  assert.equal(p.attackAction, null);
});

test('completed stationary attacks settle briefly on guard15 and movement interrupts that guard', () => {
  const animator = new HeroAnimator(), a = action('sword', { comboCount: 3, finisher: true }), p = player({ attackAction: a, comboCount: 3, comboTimer: 1.15 });
  animator.update(p, .016);
  a.elapsed = a.duration - .005; animator.update(p, .016);
  p.attackAction = null;
  const guard = animator.update(p, .016);
  assert.equal(guard.state, 'guard'); assert.equal(guard.phase, 'guard'); assert.equal(guard.combatFrame, 15);
  assert.equal(guard.combatWeapon, 'sword');
  assert.equal(guard.comboStage, 3); assert.equal(guard.finisher, true);
  const walk = stepRight(animator, p, 13);
  assert.equal(walk.state, 'walk'); assert.equal(walk.combatFrame, null);
  assert.equal(walk.comboStage, 0); assert.equal(walk.finisher, false);
});

test('a cancelled early action does not masquerade as completed guard or restart from cooldown', () => {
  const animator = new HeroAnimator(), a = action('hammer', { elapsed: .03, comboCount: 3, finisher: true }), p = player({ attackAction: a });
  animator.update(p, .016); p.attackAction = null; p.attackCooldown = .6;
  const idle = animator.update(p, .016);
  assert.equal(idle.state, 'idle'); assert.equal(idle.combatFrame, null);
  assert.equal(idle.comboStage, 0); assert.equal(idle.finisher, false);
});

test('late disappearance requires both a surviving combo window and matching engine stage before retaining guard', () => {
  for (const [comboCount, comboTimer] of [[1, 0], [2, 1.15], [0, 0]]) {
    const animator = new HeroAnimator(), a = action('hammer');
    a.elapsed = a.duration - .005;
    const p = player({ weapon: 'hammer', attackAction: a, comboCount, comboTimer });
    const active = animator.update(p, .016);
    assert.equal(active.comboStage, 1, 'An active action retains its own stage despite a different player counter');
    p.attackAction = null;
    const cancelled = animator.update(p, .016);
    assert.equal(cancelled.state, 'idle'); assert.equal(cancelled.combatFrame, null);
    assert.equal(cancelled.comboStage, 0); assert.equal(cancelled.finisher, false);
    assert.equal(animator.guardRemaining, 0);
  }
});

for (const weapon of Object.keys(WEAPONS)) {
  test(`${weapon} real late skill cancellation never inherits a normal guard, while completed stages retain guard through pause and camera changes`, () => {
    for (const stage of [1, 2, 3]) for (const cancel of [false, true]) {
      const game = createGame(721), animator = new HeroAnimator(); game.startRun();
      const s = game.state, p = s.player;
      s.map.tiles.fill(0); s.enemies = []; s.destructibles = [];
      game.switchWeapon(weapon); p.facing = .9;
      const renderer = Object.create(Renderer.prototype);
      Object.assign(renderer, { angle: 0, width: 960, height: 640, introOffset: 0 }); renderer.transform(s);
      const options = { projectFacing: (angle) => renderer.screenAngle(angle) };
      animator.update(p, .016, options);
      for (let earlier = 1; earlier < stage; earlier++) {
        assert.equal(game.attack(), true);
        animator.update(p, .016, options);
        advanceAnimated(game, animator, p.attackAction.duration, options);
      }
      assert.equal(game.attack(), true);
      const committed = p.attackAction;
      assert.equal(committed.comboCount, stage);
      assert.equal(committed.finisher, stage === 3);
      animator.update(p, .016, options);
      const stamina = p.stamina;
      assert.equal(game.special(), false, 'Windup cannot be cancelled by a skill');
      assert.equal(p.stamina, stamina);
      advanceAnimated(game, animator, committed.duration - .005, options);
      assert.equal(p.attackAction.phase, 'recovery');
      near(committed.duration - committed.elapsed, .005);
      assert.equal(animator.current.combatFrame, 15);
      if (cancel) {
        assert.equal(game.special(), true);
        assert.equal(p.attackAction, null);
        assert.equal(p.comboCount, 0); assert.equal(p.comboTimer, 0);
        const carry = animator.update(p, .016, options);
        assert.equal(carry.state, 'idle'); assert.equal(carry.combatFrame, null);
        assert.equal(carry.comboStage, 0); assert.equal(carry.finisher, false);
        assert.equal(animator.guardRemaining, 0);
        advanceAnimated(game, animator, .08, options);
        assert.equal(animator.current.state, 'idle', 'A rejected retained guard cannot appear on a later frame');
      } else {
        game.update(.005);
        assert.equal(p.attackAction, null); assert.equal(p.comboCount, stage);
        assert.ok(p.comboTimer > 0);
        const guard = animator.update(p, .016, options);
        assert.equal(guard.state, 'guard'); assert.equal(guard.combatFrame, 15);
        assert.equal(guard.comboStage, stage); assert.equal(guard.finisher, stage === 3);
        assert.equal(guard.actionId, committed.id);
        const frozen = structuredClone(guard), remaining = animator.guardRemaining;
        assert.deepEqual(animator.update(p, 0, options), frozen);
        assert.equal(animator.guardRemaining, remaining, 'Pause cannot consume the retained guard');
        renderer.angle = 1; renderer.transform(s);
        const reprojected = animator.update(p, .016, options);
        assert.equal(reprojected.state, 'guard'); assert.equal(reprojected.combatFrame, 15);
        assert.equal(reprojected.combatDirection, 'front');
        assert.equal(reprojected.actionId, committed.id);
        near(reprojected.attackWorldFacing, .9); near(reprojected.gaitPhase, frozen.gaitPhase);
        advanceAnimated(game, animator, .3, options);
        assert.equal(animator.current.state, 'idle'); assert.equal(animator.current.combatFrame, null);
      }
    }
  });
}

test('animator reset removes inherited combo stage and finisher from its neutral pose', () => {
  const animator = new HeroAnimator(), p = player({ attackAction: action('sword', { comboCount: 3, finisher: true }) });
  assert.equal(animator.update(p, .016).comboStage, 3);
  animator.reset();
  assert.equal(animator.current.state, 'idle'); assert.equal(animator.current.comboStage, 0);
  assert.equal(animator.current.finisher, false); assert.equal(animator.current.combatFrame, null);
  p.attackAction = null; p.comboCount = 3;
  const idle = animator.update(p, .016);
  assert.equal(idle.comboStage, 0); assert.equal(idle.finisher, false);
});

test('a successful skill clears an already retained guard immediately while rejected skills preserve it', () => {
  for (const weapon of Object.keys(WEAPONS)) for (const stage of [1, 2, 3]) {
    for (const outcome of ['success', 'no stamina', 'cooldown']) {
      const game = createGame(722), animator = new HeroAnimator(); game.startRun();
      const s = game.state, p = s.player;
      s.map.tiles.fill(0); s.enemies = []; s.destructibles = [];
      game.switchWeapon(weapon);
      animator.update(p, .016);
      for (let strike = 1; strike <= stage; strike++) {
        assert.equal(game.attack(), true);
        animator.update(p, .016);
        advanceAnimated(game, animator, p.attackAction.duration);
      }
      assert.equal(p.attackAction, null);
      assert.equal(animator.current.state, 'guard');
      assert.equal(animator.current.comboStage, stage);
      assert.equal(animator.current.finisher, stage === 3);
      const actionId = animator.current.actionId;
      if (outcome === 'no stamina') p.stamina = 0;
      if (outcome === 'cooldown') p.specialCooldown = 1;
      const stamina = p.stamina;
      assert.equal(game.special(), outcome === 'success', `${weapon} stage ${stage}: ${outcome}`);
      const after = animator.update(p, .016);
      if (outcome === 'success') {
        assert.equal(p.comboCount, 0); assert.equal(p.comboTimer, 0);
        assert.equal(after.state, 'idle'); assert.equal(after.combatFrame, null);
        assert.equal(after.comboStage, 0); assert.equal(after.finisher, false);
        assert.equal(animator.guardRemaining, 0);
      } else {
        assert.equal(p.stamina, stamina, 'A rejected skill cannot spend stamina');
        assert.equal(p.comboCount, stage); assert.ok(p.comboTimer > 0);
        assert.equal(after.state, 'guard'); assert.equal(after.combatFrame, 15);
        assert.equal(after.actionId, actionId); assert.equal(after.comboStage, stage);
        assert.equal(after.finisher, stage === 3); assert.ok(animator.guardRemaining > 0);
      }
    }
  }
});

test('pause freezes the exact combat pose and gait; reduced motion preserves real frames', () => {
  const normal = new HeroAnimator(), reduced = new HeroAnimator(), a = action('sword', { comboCount: 3, finisher: true }), b = { ...a };
  const p = player({ attackAction: a }), q = player({ attackAction: b });
  a.elapsed = b.elapsed = a.contactTime + a.activeTime * .5;
  const pose = normal.update(p, .016), quiet = reduced.update(q, .016, { reducedMotion: true });
  assert.ok(pose.bodyOffset.x > 0); assert.deepEqual(quiet.bodyOffset, { x: 0, y: 0 });
  assert.equal(pose.combatFrame, quiet.combatFrame);
  assert.equal(pose.comboStage, 3); assert.equal(quiet.comboStage, 3);
  assert.equal(pose.finisher, true); assert.equal(quiet.finisher, true);
  const frozen = structuredClone(pose); a.elapsed += .05;
  assert.deepEqual(normal.update(p, 0), frozen);
  p.attackAction = null; q.attackAction = null;
  const walk = stepRight(normal, p), quietWalk = stepRight(reduced, q, 13, { reducedMotion: true });
  assert.equal(walk.sideWalkFrame, quietWalk.sideWalkFrame);
  assert.equal(quietWalk.lean, 0); assert.notEqual(walk.lean, 0);
});

test('teleporting is never interpreted as a sprint or inherited combat guard', () => {
  const animator = new HeroAnimator(), p = player(); animator.update(p, .016); stepRight(animator, p);
  p.x += 600;
  const pose = animator.update(p, .016);
  assert.equal(pose.state, 'idle'); assert.equal(pose.sideWalkFrame, 2); assert.equal(animator.walkDistance, 0);
});


const combatWeapons = Object.keys(WEAPONS);
for (const [weaponIndex, weapon] of combatWeapons.entries()) {
  test(`${weapon} combat selects front/back cardinals and mirrored sides at the .55 threshold`, () => {
    assert.deepEqual(getCombatOrientation(weapon, 0), { direction: 'side', flip: false });
    assert.deepEqual(getCombatOrientation(weapon, Math.PI), { direction: 'side', flip: true });
    assert.deepEqual(getCombatOrientation(weapon, Math.PI / 2), { direction: 'front', flip: false });
    assert.deepEqual(getCombatOrientation(weapon, -Math.PI / 2), { direction: 'back', flip: false });
    const threshold = Math.acos(.55), epsilon = 1e-7;
    for (const sign of [-1, 1]) {
      const vertical = sign > 0 ? 'front' : 'back';
      assert.deepEqual(getCombatOrientation(weapon, sign * (threshold - epsilon)), { direction: 'side', flip: false });
      assert.deepEqual(getCombatOrientation(weapon, sign * (threshold + epsilon)), { direction: vertical, flip: false });
      assert.deepEqual(getCombatOrientation(weapon, sign * (Math.PI - threshold - epsilon)), { direction: vertical, flip: false });
      assert.deepEqual(getCombatOrientation(weapon, sign * (Math.PI - threshold + epsilon)), { direction: 'side', flip: true });
    }
  });

  test(`${weapon} near-vertical aim keeps front/back anatomy unmirrored across wrapped angles`, () => {
    for (const [vertical, direction] of [[Math.PI / 2, 'front'], [-Math.PI / 2, 'back']]) {
      for (const epsilon of [-1e-9, 0, 1e-9]) for (const wrap of [-Math.PI * 2, 0, Math.PI * 2]) {
        assert.deepEqual(getCombatOrientation(weapon, vertical + epsilon + wrap), { direction, flip: false });
      }
    }
  });

  test(`${weapon} committed view reprojects through the camera without restarting contact or following new aim`, () => {
    const game = createGame(827), animator = new HeroAnimator(); game.startRun();
    const s = game.state, p = s.player;
    s.enemies = []; s.destructibles = []; s.map.tiles.fill(0);
    p.weapon = weapon; p.facing = .9;
    const renderer = Object.create(Renderer.prototype);
    Object.assign(renderer, { angle: 0, width: 960, height: 640, introOffset: 0 }); renderer.transform(s);
    const projectFacing = (world) => renderer.screenAngle(world);
    animator.update(p, .016, { projectFacing });
    assert.equal(game.attack(), true);
    game.update(p.attackAction.contactTime);
    const committed = p.attackAction;
    const side = animator.update(p, .016, { projectFacing });
    assert.equal(side.combatDirection, 'side'); assert.equal(side.combatFrame, 4);
    const timing = { id: committed.id, elapsed: committed.elapsed, phase: committed.phase };
    game.switchWeapon(combatWeapons[(weaponIndex + 1) % combatWeapons.length]); p.facing = -Math.PI / 2;
    renderer.angle = 1; renderer.transform(s);
    const front = animator.update(p, .016, { projectFacing });
    assert.equal(front.combatDirection, 'front'); assert.equal(front.flip, false);
    assert.equal(front.combatWeapon, weapon, 'Use the committed weapon despite a new equipped weapon');
    assert.equal(front.attackWorldFacing, .9, 'The pointer cannot choose the active art');
    assert.equal(front.combatFrame, side.combatFrame); assert.equal(front.actionId, side.actionId);
    assert.deepEqual({ id: committed.id, elapsed: committed.elapsed, phase: committed.phase }, timing);
    renderer.angle = 0; renderer.transform(s);
    assert.equal(animator.update(p, .016, { projectFacing }).combatDirection, 'side');
  });

  test(`${weapon} retained guard keeps its back view and movement clears combat orientation`, () => {
    const animator = new HeroAnimator(), a = action(weapon, { angle: -Math.PI / 2 });
    const p = player({ weapon, attackAction: a, comboCount: a.comboCount, comboTimer: 1.15 }), projectFacing = (world) => world;
    a.elapsed = a.duration - .005;
    const recovery = animator.update(p, .016, { projectFacing });
    assert.equal(recovery.combatDirection, 'back'); assert.equal(recovery.flip, false);
    p.attackAction = null; p.facing = 0;
    const guard = animator.update(p, .016, { projectFacing });
    assert.equal(guard.state, 'guard'); assert.equal(guard.combatFrame, 15);
    assert.equal(guard.combatDirection, 'back'); assert.equal(guard.flip, false);
    assert.equal(guard.attackWorldFacing, -Math.PI / 2);
    const walk = stepRight(animator, p, 13, { projectFacing });
    assert.equal(walk.state, 'walk'); assert.equal(walk.combatDirection, null); assert.equal(walk.flip, false);
  });
}

test('unknown weapon orientations retain side fallback instead of selecting absent directional art', () => {
  for (const weapon of [undefined, null, 'unknown', 'constructor']) {
    assert.deepEqual(getCombatOrientation(weapon, Math.PI * 2 / 3), { direction: 'side', flip: true });
  }
});

test('real parry actions retain guard15, weapon, tier and projected committed aim through equip and camera changes', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const game = createGame(379), animator = new HeroAnimator(); game.startRun();
    const s = game.state, p = s.player;
    s.map.tiles.fill(0); s.enemies = []; s.destructibles = [];
    p.weapon = weapon; p.weaponTier = 3; p.facing = .9;
    const renderer = Object.create(Renderer.prototype);
    Object.assign(renderer, { angle: 0, width: 960, height: 640, introOffset: 0 }); renderer.transform(s);
    const projectFacing = (angle) => renderer.screenAngle(angle);
    assert.equal(game.parry(), true);
    const committed = p.parryAction;
    for (const camera of [0, .5, 1, 0]) {
      renderer.angle = camera; renderer.transform(s);
      p.weapon = weapon === 'sword' ? 'staff' : 'sword'; p.weaponTier = 5; p.facing = -Math.PI / 2;
      p.x += 1;
      const pose = animator.update(p, .016, { projectFacing });
      assert.equal(pose.state, 'parry'); assert.equal(pose.phase, 'parry'); assert.equal(pose.combatFrame, 15);
      assert.equal(pose.combatWeapon, weapon); assert.equal(pose.combatTier, 3); assert.equal(pose.actionId, committed.id);
      assert.equal(pose.attackWorldFacing, .9); near(pose.facing, projectFacing(.9));
      assert.equal(pose.combatDirection, camera > 0 ? 'front' : 'side');
      assert.equal(pose.parryReady, true); assert.equal(pose.comboStage, 0); assert.equal(pose.finisher, false);
      assert.deepEqual(pose.bodyOffset, { x: 0, y: 0 }); assert.equal(pose.lean, 0);
    }
    game.update(.201);
    const recovery = animator.update(p, .016, { projectFacing });
    assert.equal(recovery.state, 'parry'); assert.equal(recovery.combatFrame, 15); assert.equal(recovery.parryReady, false);
    game.update(.25); game.update(.05);
    const expired = animator.update(p, .016, { projectFacing });
    assert.equal(p.parryAction, null); assert.equal(expired.state, 'idle'); assert.equal(expired.combatFrame, null);
    assert.equal(expired.parryReady, false); assert.equal(animator.guardRemaining, 0);
  }
});

test('parry readiness matches the inclusive engine window and pause/reduced motion preserve the static guard', () => {
  const animator = new HeroAnimator(), quiet = new HeroAnimator();
  const guard = { id: 4, weapon: 'hammer', tier: 4, angle: -Math.PI / 2, elapsed: .1, duration: .5, window: .2 };
  const p = player({ parryAction: guard });
  const ready = animator.update(p, .016), reduced = quiet.update(p, .016, { reducedMotion: true });
  assert.equal(ready.parryReady, true); assert.equal(ready.combatDirection, 'back'); assert.equal(ready.flip, false);
  assert.deepEqual(reduced.bodyOffset, { x: 0, y: 0 }); assert.equal(reduced.combatFrame, 15); assert.equal(reduced.parryReady, true);
  const frozen = structuredClone(ready); guard.elapsed = .3;
  assert.deepEqual(animator.update(p, 0), frozen, 'A paused stance does not advance its visual window');
  guard.elapsed = .2;
  assert.equal(animator.update(p, .016).parryReady, true, 'The exact engine window boundary remains valid');
  guard.elapsed += .000001;
  const recovering = animator.update(p, .016);
  assert.equal(recovering.parryReady, false); assert.equal(recovering.combatFrame, 15);
  near(recovering.bodyOffset.x, 0); near(recovering.bodyOffset.y, 0);
});

test('explicit parry takes priority and clears previous attack history without resurrecting a completed guard', () => {
  const animator = new HeroAnimator(), a = action('sword', { comboCount: 3, finisher: true });
  a.elapsed = a.duration - .005;
  const p = player({ attackAction: a }); animator.update(p, .016);
  p.parryAction = { id: 5, weapon: 'staff', tier: 2, angle: Math.PI, elapsed: .05, duration: .5, window: .2 };
  const guard = animator.update(p, .016);
  assert.equal(guard.state, 'parry'); assert.equal(guard.combatWeapon, 'staff'); assert.equal(guard.combatFrame, 15);
  assert.equal(guard.comboStage, 0); assert.equal(guard.finisher, false);
  assert.equal(animator.lastAction, null); assert.equal(animator.guardAction, null);
  p.attackAction = null; p.parryAction = null;
  const idle = animator.update(p, .016);
  assert.equal(idle.state, 'idle'); assert.equal(idle.combatFrame, null); assert.equal(idle.parryReady, false);
});

test('a successful real parry or dodge clears its stance immediately with no delayed guard', () => {
  for (const cancel of ['success', 'dodge']) {
    const game = createGame(388), animator = new HeroAnimator(); game.startRun();
    const s = game.state, p = s.player;
    s.map.tiles.fill(0); s.enemies = []; s.destructibles = []; p.facing = 0; p.invulnerable = 0;
    assert.equal(game.parry(), true); assert.equal(animator.update(p, .016).state, 'parry');
    if (cancel === 'success') {
      s.projectiles = [{ id: 39000, owner: 'enemy', x: p.x + 14, y: p.y, vx: -200, vy: 0, r: 6, damage: 20, ttl: 1 }];
      game.update(.001);
      assert.ok(s.effects.some((effect) => effect.type === 'parry'));
    } else assert.equal(game.dash(), true);
    assert.equal(p.parryAction, null);
    const cancelled = animator.update(p, .016);
    assert.equal(cancelled.state, cancel === 'success' ? 'idle' : 'dodge');
    assert.equal(cancelled.combatFrame, null); assert.equal(cancelled.parryReady, false); assert.equal(cancelled.actionId, null);
    game.update(.25);
    const after = animator.update(p, .016);
    assert.equal(after.state, 'idle'); assert.equal(after.combatFrame, null); assert.equal(after.parryReady, false);
  }
});

function presentationArena(weapon, tier = 1) {
  const game = createGame(948); game.startRun(); game.switchWeapon(weapon);
  const s = game.state, p = s.player, enemy = s.enemies[0];
  s.map.tiles = s.map.tiles.map((_,cell) => cell%s.map.cols === 0 || cell%s.map.cols === s.map.cols-1
    || cell < s.map.cols || cell >= s.map.cols*(s.map.rows-1) ? 1 : 0);
  s.enemies = []; s.destructibles = []; p.invulnerable = 999;
  const profile = structuredClone(s.profile), id = profile.equipped.weapons[weapon];
  profile.inventory.find(item => item.id === id).materialTier = tier;
  s.profile = profile; assert.equal(game.equipGear(id).ok,true);
  return { game, s, p, enemy };
}

test('real 30/60/120Hz strikes show contact once observed across every weapon and tier without changing action timing', (t) => {
  let transitions = 0, corrected = 0;
  for (const weapon of Object.keys(WEAPONS)) for (const tier of [1,2,3,4,5]) for (const hz of [30,60,120]) {
    const { game, p } = presentationArena(weapon,tier), animator = new HeroAnimator(), dt = 1/hz;
    animator.update(p,dt); p.facing = 0; assert.equal(game.attack(),true); animator.update(p,dt);
    const committed = p.attackAction, timing = [committed.duration,committed.contactTime,committed.activeTime];
    let observed = 0;
    while (p.attackAction) {
      const previousPhase = animator.current.phase; p.facing = Math.PI; game.update(dt);
      const actual = p.attackAction && getAttackPose(p.attackAction), before = game.exportSave();
      const pose = animator.update(p,dt);
      assert.deepEqual(game.exportSave(),before,'Presentation cannot advance damage, projectiles, RNG or IDs');
      if (!actual) break;
      assert.equal(pose.actionId,committed.id); near(pose.attackWorldFacing,0);
      if (previousPhase === 'windup' && actual.phase === 'active') {
        assert.equal(committed.contactFired,true); assert.equal(pose.combatFrame,4); observed++; transitions++;
        if (actual.frame !== 4) corrected++;
        const frozen = structuredClone(pose);
        assert.deepEqual(animator.update(p,0),frozen); assert.deepEqual(animator.update(p,0),frozen);
      } else assert.equal(pose.combatFrame,actual.frame,'Only the observed first contact sample is corrected');
    }
    assert.equal(observed,1); assert.deepEqual([committed.duration,committed.contactTime,committed.activeTime],timing);
    advanceAnimated(game,animator,.3); assert.equal(animator.current.state,'idle'); near(animator.current.facing,0);
  }
  assert.ok(corrected > 0,'This exercises the real skipped-contact cadence, not only already-correct boundaries');
  t.diagnostic(transitions+' real contact transitions; '+corrected+' otherwise-skipped contact poses preserved');
});

test('a restored active action never replays contact and an entirely skipped active window never invents it', () => {
  for (const weapon of Object.keys(WEAPONS)) for (const tier of [1,5]) {
    const { game, p } = presentationArena(weapon,tier), animator = new HeroAnimator();
    animator.update(p,.016); p.facing=0; game.attack(); animator.update(p,.016);
    game.update(p.attackAction.contactTime+p.attackAction.activeTime*.5);
    const raw = getAttackPose(p.attackAction); assert.equal(raw.frame,6);
    const restored = createGame(949), record = JSON.parse(JSON.stringify(game.exportSave()));
    assert.equal(restored.restoreSave(record),true);
    const fresh = new HeroAnimator(), first = fresh.update(restored.state.player,0);
    assert.equal(first.combatFrame,6,'A first restored-active sample has no observed windup to replay');
    assert.deepEqual(fresh.update(restored.state.player,0),first); assert.deepEqual(restored.exportSave(),record);
    advanceAnimated(restored,fresh,restored.state.player.attackAction.duration-restored.state.player.attackAction.elapsed+.3);
    assert.equal(fresh.current.state,'idle'); near(fresh.current.facing,0,'A restored action adopts its own committed direction only after normal completion');
    const latched = animator.update(p,.016); assert.equal(latched.combatFrame,4);
    assert.deepEqual(animator.update(p,0),latched);
    game.update(p.attackAction.activeTime*.2);
    assert.equal(animator.update(p,.016).combatFrame,getAttackPose(p.attackAction).frame,'The next active sample resumes its authoritative pose');

    const other = presentationArena(weapon,tier), skipped = new HeroAnimator();
    skipped.update(other.p,.016); other.game.attack(); skipped.update(other.p,.016);
    other.game.update(other.p.attackAction.contactTime-.001); skipped.update(other.p,.016);
    other.game.update(other.p.attackAction.activeTime+.002);
    const recovery = skipped.update(other.p,.016);
    assert.equal(other.p.attackAction.contactFired,true); assert.equal(recovery.phase,'recovery');
    assert.ok(recovery.combatFrame >= 8,'A whole active window skipped between renders is not reintroduced later');
  }
});

test('completed stationary strikes retain their projected rest direction through idle and pause until actual travel or reset', () => {
  for (const weapon of Object.keys(WEAPONS)) for (const angle of [0,Math.PI,Math.PI/2,-Math.PI/2]) for (const camera of [0,1]) {
    const { game, s, p } = presentationArena(weapon), animator = new HeroAnimator();
    const renderer = Object.create(Renderer.prototype);
    Object.assign(renderer,{angle:camera,width:960,height:640,introOffset:0}); renderer.transform(s);
    const options = {projectFacing:world=>renderer.screenAngle(world)};
    animator.update(p,.016,options); p.facing = angle; game.attack(); animator.update(p,.016,options);
    const stamina = p.stamina; assert.equal(game.special(),false); assert.equal(p.stamina,stamina);
    advanceAnimated(game,animator,p.attackAction.duration,options); assert.equal(animator.current.state,'guard');
    p.facing = angle+Math.PI; advanceAnimated(game,animator,.3,options);
    const idle = animator.current; assert.equal(idle.state,'idle'); near(idle.facing,options.projectFacing(angle));
    assert.deepEqual(animator.update(p,0,options),idle);
    p.facing += .7; near(animator.update(p,.016,options).facing,options.projectFacing(angle),'Passive aim cannot turn the rest pose');
    game.update(.02,{moveX:0,moveY:-1}); const walking = animator.update(p,.02,options);
    assert.equal(walking.state,'walk'); near(walking.facing,options.projectFacing(-Math.PI/2));
    game.update(.02); near(animator.update(p,.02,options).facing,options.projectFacing(-Math.PI/2));
    animator.reset(.4); near(animator.update(p,.016,options).facing,options.projectFacing(.4));
  }
});

test('movement and dodge replace completed-strike rest direction while active aim remains committed', () => {
  for (const weapon of Object.keys(WEAPONS)) {
    const { game, p } = presentationArena(weapon), animator = new HeroAnimator();
    animator.update(p,.016); p.facing = Math.PI; game.attack(); animator.update(p,.016);
    while (p.attackAction) {
      game.update(.01,{moveX:0,moveY:-1}); const pose = animator.update(p,.01);
      if (pose.state === 'attack') near(pose.attackWorldFacing,Math.PI);
    }
    assert.equal(animator.current.state,'walk'); near(animator.current.facing,-Math.PI/2);
    game.update(.01); near(animator.update(p,.01).facing,-Math.PI/2,'A moving completion never replaces travel with attack aim');
    p.facing = 0; game.attack(); animator.update(p,.016); advanceAnimated(game,animator,p.attackAction.duration+.3);
    near(animator.current.facing,0); assert.equal(game.dash(),true); game.update(.01);
    const dodge = animator.update(p,.01); assert.equal(dodge.state,'dodge'); near(dodge.facing,-Math.PI/2);
    advanceAnimated(game,animator,.25); assert.equal(animator.current.state,'idle'); near(animator.current.facing,-Math.PI/2);
  }
});

test('late skill, parry, dodge and actual death cancellation never adopt an unfinished strike as rest facing', () => {
  for (const weapon of Object.keys(WEAPONS)) for (const cancel of ['skill','parry','dodge','death']) {
    const { game, s, p, enemy } = presentationArena(weapon), animator = new HeroAnimator();
    animator.update(p,.016); p.facing = 0; game.attack(); animator.update(p,.016);
    advanceAnimated(game,animator,p.attackAction.duration-.005);
    if (cancel === 'skill') assert.equal(game.special(),true);
    if (cancel === 'parry') assert.equal(game.parry(),true);
    if (cancel === 'dodge') assert.equal(game.dash(),true);
    if (cancel === 'death') {
      Object.assign(enemy,{type:'slime',x:p.x+20,y:p.y,r:12,hp:1000,maxHp:1000,state:'chase',attackTimer:100});
      s.enemies=[enemy]; p.hp=1; p.invulnerable=0; game.update(.001); assert.equal(s.status,'dead');
    }
    animator.update(p,.016); advanceAnimated(game,animator,.6);
    assert.equal(p.attackAction,null); assert.equal(animator.current.state,'idle'); near(animator.current.facing,Math.PI/2);
    assert.equal(animator.current.combatFrame,null); assert.equal(animator.guardRemaining,0);
  }
});
