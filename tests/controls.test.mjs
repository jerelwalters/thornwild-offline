import test from 'node:test';
import assert from 'node:assert/strict';
import { joystickVector, createHeldActions, createControls, dispatchAttack, selectAutoAimTarget } from '../dist/controls.js';
import { createGame } from '../dist/engine.js';

test('ranged sigil skill aim reaches 550 with a melee weapon while ordinary strikes and parry prediction stay separate', () => {
  const game = createGame(501); game.startRun(); const state = game.state;
  const p = state.player, enemy = state.enemies[0];
  state.enemies = [enemy]; state.boss = null; state.destructibles = [];
  Object.assign(enemy, { x: p.x + 400, y: p.y, hp: 100, state: 'chase' });
  state.projectiles = [{ owner: 'enemy', x: p.x - 30, y: p.y, vx: 250, vy: 0, r: 5, ttl: 1 }];
  for (const family of ['sword', 'hammer']) {
    game.switchWeapon(family);
    assert.equal(selectAutoAimTarget(state), null, 'The ordinary melee strike retains its original range');
    assert.equal(selectAutoAimTarget(state, { ranged: true }), enemy, 'A selected ranged spell aims at a reachable target');
    assert.notEqual(selectAutoAimTarget(state, { hostileOnly: true }), enemy, 'The incoming bolt remains a defensive aim decision');
    enemy.x = p.x + 550;
    assert.equal(selectAutoAimTarget(state, { ranged: true }), null, 'Spell auto-aim keeps the strict range boundary');
    enemy.x = p.x + 400;
  }
});

test('thumbstick dead zone prevents drift at rest', () => {
  assert.deepEqual(joystickVector(2, -1, 40), { x: 0, y: 0 });
  assert.deepEqual(joystickVector(0, 0, 40), { x: 0, y: 0 });
});

test('thumbstick supports partial movement and caps diagonal speed', () => {
  assert.deepEqual(joystickVector(20, 0, 40), { x: .5, y: 0 });
  const diagonal = joystickVector(80, 80, 40);
  assert.ok(Math.abs(Math.hypot(diagonal.x, diagonal.y) - 1) < 1e-10);
  assert.equal(diagonal.x, diagonal.y);
  const left = joystickVector(-100, 0, 40);
  assert.equal(left.x, -1);
});

test('invalid thumbstick geometry is stationary', () => {
  for (const args of [[0, 0, 0], [10, 10, -2], [Infinity, 0, 40], [0, NaN, 40]]) {
    assert.deepEqual(joystickVector(...args), { x: 0, y: 0 });
  }
});

test('touch actions retain other fingers when one pointer is released or cancelled', () => {
  const held = createHeldActions();
  held.press('attack', 1); held.press('attack', 2); held.press('dash', 3);
  held.release('attack', 1);
  assert.equal(held.has('attack'), true);
  held.release('dash', 3);
  assert.equal(held.has('attack'), true);
  assert.equal(held.has('dash'), false);
  held.release('attack', 2);
  assert.equal(held.has('attack'), false);
  held.press('attack', 4); held.clear();
  assert.equal(held.has('attack'), false);
  held.press('parry', 5); held.release('parry', 5);
  assert.equal(held.has('parry'), false);
});

test('defensive auto-aim ignores a nearer harvestable crate and reaches threats within 550 for every weapon', () => {
  const crate = { type: 'crate', x: 20, y: 0, requiredTier: 1 }, threat = { type: 'stalker', x: 300, y: 0 };
  const state = { player: { x: 0, y: 0, weapon: 'sword', weaponTier: 1 }, enemies: [threat], boss: null, destructibles: [crate] };
  for (const weapon of ['sword', 'hammer', 'bow', 'staff']) {
    state.player.weapon = weapon; threat.x = 300;
    assert.equal(selectAutoAimTarget(state), crate, weapon + ': ordinary Attack can still select nearby supplies');
    assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), threat, weapon + ': parry selects the farther hostile instead');
    threat.x = 549.999;
    assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), threat, weapon + ': defensive range is independent of melee/ranged family');
    threat.x = 550;
    assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), null, weapon + ': defensive range keeps its strict boundary');
  }
  state.enemies = [];
  assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), null, 'Supplies alone cannot supply a defensive facing target');
});

test('defensive auto-aim excludes sleeping/dead wardens and selects the nearest active threat', () => {
  const enemy = { x: 300, y: 0 }, boss = { x: 100, y: 0, state: 'sleeping' };
  const state = { player: { x: 0, y: 0, weapon: 'sword', weaponTier: 1 }, enemies: [enemy], boss,
    destructibles: [{ x: 5, y: 0, requiredTier: 1 }] };
  for (const status of ['sleeping', 'dead']) {
    boss.state = status;
    assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), enemy, status + ': inactive boss cannot hide another attacker');
    state.enemies = [];
    assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), null, status + ': no active threat yields no auto-aim');
    state.enemies = [enemy];
  }
  for (const status of ['chase', 'windup', 'charging']) {
    boss.state = status;
    assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), boss, status + ': active closer boss is a defensive target');
  }
  boss.x = 400;
  assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), enemy, 'Nearest active threat wins across ordinary enemies and the warden');
});

test('ordinary auto-aim preserves melee/ranged distance limits and material-gated harvesting', () => {
  const enemy = { x: 0, y: 0 }, stone = { type: 'rock', x: 20, y: 0, requiredTier: 2 };
  const state = { player: { x: 0, y: 0, weapon: 'sword', weaponTier: 1 }, enemies: [enemy], boss: null, destructibles: [] };
  for (const weapon of ['sword', 'hammer', 'bow', 'staff']) {
    state.player.weapon = weapon;
    const range = ['bow', 'staff'].includes(weapon) ? 550 : 145;
    enemy.x = range - .001;
    assert.equal(selectAutoAimTarget(state), enemy, weapon + ': existing ordinary range reaches just inside its boundary');
    enemy.x = range;
    assert.equal(selectAutoAimTarget(state), null, weapon + ': existing ordinary range excludes its boundary');
    enemy.x = 60; state.destructibles = [stone]; state.player.weaponTier = 1;
    assert.equal(selectAutoAimTarget(state), enemy, weapon + ': an unbreakable closer prop cannot steal ordinary aim');
    state.player.weaponTier = 2;
    assert.equal(selectAutoAimTarget(state), stone, weapon + ': upgrading material restores the eligible closer prop');
    state.destructibles = [];
  }
});

// Real EventTarget dispatch exercises the production listeners. Only browser
// surfaces read by createControls are supplied; this is not physical-device QA.
class ControlSurface extends EventTarget {
  constructor(action) {
    super(); this.dataset = action ? { touch: action } : {}; this.style = {};
    this.captured = new Set(); this.focusCount = 0;
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 120, height: 120 }; }
  setPointerCapture(id) { this.captured.add(id); }
  focus() { this.focusCount++; }
  closest() { return null; }
}

function controlHarness(overrides = {}) {
  const window = new ControlSurface(), document = new ControlSurface(), canvas = new ControlSurface();
  const joystick = new ControlSurface(), knob = new ControlSurface();
  const attack = new ControlSurface('attack'), parry = new ControlSurface('parry'), ability = new ControlSurface('ability');
  const actions = [], calls = { gestures: 0, blur: 0, pause: 0, camera: 0, pack: 0, equips: [] };
  document.hidden = false;
  document.getElementById = (id) => ({ joystick, 'joystick-knob': knob })[id];
  document.querySelectorAll = (selector) => {
    assert.equal(selector, '[data-touch]'); return [attack, parry, ability];
  };
  const previous = new Map(['window', 'document'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries({ window, document })) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const controls = createControls(canvas, {
    onAction(action) { actions.push(action); overrides.onAction?.(action); },
    onGesture() { calls.gestures++; },
    onBlur() { calls.blur++; overrides.onBlur?.(); },
    onPause() { calls.pause++; }, onCamera() { calls.camera++; }, onPack() { calls.pack++; },
    onEquip(weapon) { calls.equips.push(weapon); },
  });
  function fire(surface, type, props = {}) {
    const event = new Event(type, { cancelable: true });
    const { target, ...properties } = props;
    Object.assign(event, type.startsWith('pointer') ? { pointerId: 1, pointerType: 'touch', button: 0, clientX: 60, clientY: 60 } : {}, properties);
    // Model the focused descendant whose key event reaches the real window listener.
    if (target) Object.defineProperty(event, 'target', { value: target });
    surface.dispatchEvent(event);
    // Browsers relinquish capture after pointerup/cancel. A normal release plus
    // lost capture must not synthesize another press or erase accepted tap intent.
    if (['pointerup', 'pointercancel'].includes(type) && surface.captured.delete(event.pointerId)) {
      fire(surface, 'lostpointercapture', { pointerId: event.pointerId });
    }
    return event;
  }
  return { controls, window, document, canvas, joystick, knob, attack, parry, ability, actions, calls, fire,
    dispose() {
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
      }
    },
  };
}

for (const mode of [
  { name: 'on-screen touch Attack', surface: 'attack', pointerType: 'touch' },
  { name: 'canvas mouse Attack', surface: 'canvas', pointerType: 'mouse' },
]) test(mode.name + ' down/up events commit three physical taps while normal release preserves the FIFO', (t) => {
  const game = createGame(301); game.startRun();
  const state = game.state; state.map.tiles.fill(0); state.enemies = []; state.destructibles = [];
  let harness;
  harness = controlHarness({ onAction(action) {
    if (action === 'attack') dispatchAttack(game, harness.controls.sample(), () => ({ x: state.player.x + 60, y: state.player.y }));
  } });
  t.after(() => harness.dispose());
  const surface = harness[mode.surface];
  for (let pointerId = 11; pointerId <= 13; pointerId++) {
    const down = harness.fire(surface, 'pointerdown', { pointerId, pointerType: mode.pointerType });
    assert.equal(down.defaultPrevented, true);
    assert.equal(harness.controls.sample().attack, true, 'Pointer hold is sampled during the down interval');
    assert.equal(surface.captured.has(pointerId), true);
    harness.fire(surface, 'pointerup', { pointerId, pointerType: mode.pointerType });
    assert.equal(harness.controls.sample().attack, false, 'Normal up and lost capture release the held sample');
    assert.equal(state.player.attackQueue.length, pointerId - 11, 'Release retains each accepted follow-up');
  }
  assert.deepEqual(harness.actions, ['attack', 'attack', 'attack']);
  assert.equal(harness.calls.gestures, 3); assert.equal(state.player.stamina, 92);
  const ids = new Set([state.player.attackAction.id]), combos = [state.player.attackAction.comboCount];
  for (let frame = 0; frame < 150; frame++) {
    game.update(1 / 120);
    const action = state.player.attackAction;
    if (action && !ids.has(action.id)) { ids.add(action.id); combos.push(action.comboCount); }
    if (!action && !state.player.attackQueue.length) break;
  }
  assert.deepEqual(combos, [1, 2, 3]); assert.equal(ids.size, 3);
  assert.equal(state.player.attackAction, null); assert.deepEqual(state.player.attackQueue, []);
  assert.equal(state.player.stamina, 76, 'Exactly three started attacks are charged');
});

test('R key parry is a fresh-press action, ignores repeats/modifiers and never becomes held Attack', (t) => {
  const h = controlHarness(); t.after(() => h.dispose());
  for (const modifier of ['metaKey', 'ctrlKey', 'altKey']) {
    h.fire(h.window, 'keydown', { key: 'r', [modifier]: true });
    h.fire(h.window, 'keydown', { key: 'j', [modifier]: true });
  }
  assert.deepEqual(h.actions, []); assert.equal(h.controls.sample().attack, false);
  h.fire(h.window, 'keydown', { key: 'R', repeat: false });
  h.fire(h.window, 'keydown', { key: 'r', repeat: true });
  for (let sample = 0; sample < 5; sample++) {
    assert.equal(h.controls.sample().attack, false); assert.ok(!h.controls.sample().parry);
  }
  assert.deepEqual(h.actions, ['parry']);
  h.fire(h.window, 'keyup', { key: 'R' });
  h.fire(h.window, 'keydown', { key: 'r', repeat: false });
  assert.deepEqual(h.actions, ['parry', 'parry']);
});

test('on-screen parry is tap-only and pointer cancellation cannot release another held Attack finger', (t) => {
  const h = controlHarness(); t.after(() => h.dispose());
  h.fire(h.parry, 'pointerdown', { pointerId: 21 });
  assert.deepEqual(h.actions, ['parry']);
  for (let sample = 0; sample < 5; sample++) {
    assert.equal(h.controls.sample().attack, false); assert.ok(!h.controls.sample().parry);
  }
  h.fire(h.parry, 'pointerup', { pointerId: 21 });
  assert.deepEqual(h.actions, ['parry'], 'Normal release and lost capture never repeat a tap action');
  h.fire(h.attack, 'pointerdown', { pointerId: 22 });
  h.fire(h.parry, 'pointerdown', { pointerId: 23 });
  h.fire(h.parry, 'pointercancel', { pointerId: 23 });
  assert.equal(h.controls.sample().attack, true, 'Cancelling parry leaves the independent Attack pointer held');
  h.fire(h.attack, 'pointerup', { pointerId: 22 });
  assert.equal(h.controls.sample().attack, false);
  assert.deepEqual(h.actions, ['parry', 'attack', 'parry']);
});

test('window blur clears keyboard, mouse, touch and joystick state through createControls', (t) => {
  const h = controlHarness(); t.after(() => h.dispose());
  h.fire(h.window, 'keydown', { key: 'd', repeat: false });
  h.fire(h.attack, 'pointerdown', { pointerId: 31 });
  h.fire(h.joystick, 'pointerdown', { pointerId: 32, clientX: 60, clientY: 0 });
  h.fire(h.canvas, 'pointerdown', { pointerId: 33, pointerType: 'mouse', clientX: 90, clientY: 40 });
  const held = h.controls.sample();
  assert.equal(held.attack, true); assert.ok(held.moveX > 0 && held.moveY < 0); assert.ok(held.pointer);
  assert.equal(h.canvas.focusCount, 1);
  h.fire(h.window, 'blur');
  assert.deepEqual(h.controls.sample(), { moveX: 0, moveY: 0, pointer: null, attack: false });
  assert.equal(h.knob.style.transform, 'translate(-50%, -50%)'); assert.equal(h.calls.blur, 1);
  for (const [surface, pointerId] of [[h.attack, 31], [h.joystick, 32], [h.canvas, 33]]) h.fire(surface, 'pointerup', { pointerId });
  assert.equal(h.controls.sample().attack, false, 'Late release events cannot restore cleared input');
});

test('modal Arrow and Space keys retain native scrolling without entering game input, while canvas keys still move and prevent scrolling', (t) => {
  const h = controlHarness(); t.after(() => h.dispose());
  const dialog = new ControlSurface(), content = new ControlSurface(), button = new ControlSurface();
  content.closest = (selector) => selector === '[role="dialog"]' ? dialog : null;
  button.closest = (selector) => selector === '[role="dialog"]' ? dialog : selector === 'button' ? button : null;
  for (const target of [content, button]) for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ']) {
    for (const repeat of [false, true]) {
      const event = h.fire(h.window, 'keydown', { key, repeat, target });
      assert.equal(event.defaultPrevented, false, 'Dialog navigation remains available to the browser');
      assert.deepEqual(h.controls.sample(), { moveX: 0, moveY: 0, pointer: null, attack: false });
    }
    h.fire(h.window, 'keyup', { key, target });
  }
  assert.deepEqual(h.actions, [], 'Modal Space never dispatches a dash');
  for (const [key, moveX, moveY] of [['ArrowUp', 0, -1], ['ArrowDown', 0, 1], ['ArrowLeft', -1, 0], ['ArrowRight', 1, 0]]) {
    const event = h.fire(h.window, 'keydown', { key, target: h.canvas });
    assert.equal(event.defaultPrevented, true, 'Canvas movement still suppresses page scrolling');
    assert.equal(h.controls.sample().moveX, moveX); assert.equal(h.controls.sample().moveY, moveY);
    h.fire(h.window, 'keyup', { key, target: h.canvas });
    assert.equal(h.controls.sample().moveX, 0); assert.equal(h.controls.sample().moveY, 0);
  }
  assert.equal(h.fire(h.window, 'keydown', { key: ' ', target: h.canvas }).defaultPrevented, true);
  assert.deepEqual(h.actions, ['dash'], 'Ordinary game Space preserves its action');
  h.fire(h.window, 'keyup', { key: ' ', target: h.canvas });
  for (const key of [' ', 'Enter']) {
    assert.equal(h.fire(h.window, 'keydown', { key, target: button }).defaultPrevented, false, 'Native button activation remains untouched');
  }
  assert.deepEqual(h.actions, ['dash']);
});

test('modal scroll exemption preserves Escape, B, P and F commands', (t) => {
  const h = controlHarness(); t.after(() => h.dispose());
  const dialog = new ControlSurface(), content = new ControlSurface();
  content.closest = (selector) => selector === '[role="dialog"]' ? dialog : null;
  for (const key of ['Escape', 'B', 'P', 'F']) {
    h.fire(h.window, 'keydown', { key, target: content });
    h.fire(h.window, 'keyup', { key, target: content });
  }
  assert.equal(h.calls.pause, 2); assert.equal(h.calls.pack, 1);
  assert.deepEqual(h.actions, ['food']);
  assert.deepEqual(h.controls.sample(), { moveX: 0, moveY: 0, pointer: null, attack: false });
});

function parryScene() {
  return {
    player: { x: 0, y: 0, r: 12, weapon: 'sword', weaponTier: 1 },
    enemies: [{ id: 1, type: 'slime', state: 'chase', hp: 38, x: -40, y: 0, r: 12 }],
    boss: null, destructibles: [], projectiles: [],
  };
}
function bolt(values = {}) {
  return { owner: 'enemy', kind: 'bolt', x: 38, y: 0, vx: -200, vy: 0, r: 6, ttl: 1, ...values };
}

test('defensive aim faces reverse bolt velocity before a nearby idle threat, without changing Attack targeting or state', () => {
  const state = parryScene();
  state.projectiles = [bolt({ y: 17 })]; // Offset entry crosses the hero, but its position angle differs from incoming velocity.
  const before = structuredClone(state);
  for (const weapon of ['sword', 'hammer', 'bow', 'staff']) {
    state.player.weapon = weapon;
    assert.deepEqual(selectAutoAimTarget(state, { hostileOnly: true }), { x: 1, y: 0 });
    assert.equal(selectAutoAimTarget(state), state.enemies[0], 'Ordinary Attack still resolves its original nearest entity');
  }
  state.player.weapon = before.player.weapon;
  assert.deepEqual(state, before, 'Prediction must not move a projectile, alter an enemy, or mutate player facing');
});

test('defensive aim selects the earliest predicted entry and retains projectile order for equal-time ties', () => {
  const state = parryScene();
  const front = bolt(), below = bolt({ x: 0, y: 28, vx: 0, vy: -200 });
  state.projectiles = [front, below];
  assert.deepEqual(selectAutoAimTarget(state, { hostileOnly: true }), { x: 0, y: 1 }, '50ms entry wins over100ms entry');
  const rear = bolt({ x: -38, vx: 200 });
  state.projectiles = [front, rear];
  assert.deepEqual(selectAutoAimTarget(state, { hostileOnly: true }), { x: 1, y: 0 });
  state.projectiles.reverse();
  assert.deepEqual(selectAutoAimTarget(state, { hostileOnly: true }), { x: -1, y: 0 }, 'Simultaneous threats use stable world order');
});

test('incoming projectile prediction respects the inclusive200ms window and the projectile lifetime', () => {
  const state = parryScene();
  for (const [x, ttl, incoming] of [[57.999, 1, true], [58, 1, true], [58.0002, 1, false], [58, .199, false], [58, .2, true]]) {
    state.projectiles = [bolt({ x, ttl })];
    const target = selectAutoAimTarget(state, { hostileOnly: true });
    if (incoming) assert.deepEqual(target, { x: 1, y: 0 });
    else assert.equal(target, state.enemies[0], 'A hit after the guard or projectile expires cannot steal defensive aim');
  }
});

test('strict grazing misses preserve nearest-hostile fallback while a crossing just inside the circle is predicted', () => {
  const state = parryScene();
  for (const [y, incoming] of [[17.999, true], [18, false], [18.001, false]]) {
    state.projectiles = [bolt({ y })];
    const target = selectAutoAimTarget(state, { hostileOnly: true });
    if (incoming) assert.deepEqual(target, { x: 1, y: 0 });
    else assert.equal(target, state.enemies[0], 'Tangency alone is not the strict overlap used by engine collision');
  }
});

test('outgoing, friendly, expired, missing, stationary and noncolliding projectiles never override defensive fallback', () => {
  const state = parryScene();
  const invalid = [
    null, undefined, {}, bolt({ vx: 200 }), bolt({ owner: 'player' }), bolt({ ttl: 0 }), bolt({ ttl: -1 }),
    bolt({ vx: 0 }), bolt({ vx: undefined }), bolt({ r: undefined }), bolt({ ttl: undefined }),
    bolt({ x: NaN }), bolt({ vx: Infinity }), bolt({ x: 1e308, vx: -1e150 }),
    bolt({ x: 70 }), bolt({ x: 50, ttl: .05 }), bolt({ y: 30 }),
  ];
  for (const projectile of invalid) {
    state.projectiles = [projectile];
    assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), state.enemies[0]);
  }
  state.projectiles = [];
  assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), state.enemies[0]);
  state.enemies = [];
  assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), null);
});

test('actual contacting melee and lunge threats win priority while harmless contact poses do not hide a bolt', () => {
  const state = parryScene(), enemy = state.enemies[0];
  enemy.x = -26;
  state.projectiles = [bolt()];
  for (const status of ['idle', 'chase', 'lunging']) {
    enemy.state = status;
    assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), enemy, status + ': immediate body contact keeps priority');
  }
  for (const status of ['curled', 'rolling', 'staggered', 'windup']) {
    enemy.state = status;
    assert.deepEqual(selectAutoAimTarget(state, { hostileOnly: true }), { x: 1, y: 0 }, status + ': no immediate contact damage');
  }
  enemy.state = 'chase'; enemy.type = 'sentry';
  assert.deepEqual(selectAutoAimTarget(state, { hostileOnly: true }), { x: 1, y: 0 }, 'A stationary sentry does not deal body-contact damage');
  enemy.type = 'slime'; enemy.x = -27;
  assert.deepEqual(selectAutoAimTarget(state, { hostileOnly: true }), { x: 1, y: 0 }, 'The contact radius retains the engine strict boundary');
  enemy.x = -26.999;
  assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), enemy);
  state.enemies = [];
  state.boss = { state: 'charging', hp: 240, r: 18, x: -32, y: 0 };
  assert.equal(selectAutoAimTarget(state, { hostileOnly: true }), state.boss, 'An actual charging warden contact is immediate');
  state.boss.state = 'windup';
  assert.deepEqual(selectAutoAimTarget(state, { hostileOnly: true }), { x: 1, y: 0 }, 'A queued area slam is not a parryable body contact');
  const fallback = parryScene();
  fallback.enemies[0].x = -25;
  const curled = { type: 'shellback', state: 'curled', hp: 60, r: 15, x: -10, y: 0 };
  fallback.enemies.push(curled);
  assert.equal(selectAutoAimTarget(fallback, { hostileOnly: true }), curled, 'Without an imminent bolt, the exact existing nearest-hostile fallback is retained');
  fallback.projectiles = [bolt({ vx: 200 })];
  assert.equal(selectAutoAimTarget(fallback, { hostileOnly: true }), curled, 'A rejected trajectory cannot activate the new contact-priority policy');
});

test('real defensive auto-aim parries the imminent frontal bolt instead of turning toward a rear enemy', () => {
  for (const weapon of ['sword', 'hammer', 'bow', 'staff']) for (const defensive of [false, true]) {
    const game = createGame(29); game.startRun();
    const state = game.state, player = state.player;
    state.map.tiles.fill(0); state.destructibles = [];
    const rear = state.enemies.find((enemy) => enemy.type === 'slime');
    Object.assign(player, { x: 200, y: 200, facing: 0, invulnerable: 0 });
    Object.assign(rear, { x: 160, y: 200, state: 'chase', attackTimer: 100 });
    state.enemies = [rear];
    state.projectiles = [{ ...bolt({ x: 214, y: 200 }), id: 99000, damage: 20 }];
    game.switchWeapon(weapon);
    const target = selectAutoAimTarget(state, { hostileOnly: defensive });
    player.facing = Math.atan2(target.y - player.y, target.x - player.x);
    assert.equal(game.parry(), true);
    game.update(.001);
    assert.equal(player.stamina, 88);
    if (defensive) {
      assert.equal(player.hp, 100);
      assert.equal(player.parryAction, null);
      assert.equal(player.focusTime, 2.5);
      assert.ok(state.effects.some((effect) => effect.type === 'parry'));
    } else {
      assert.equal(target, rear, 'The previous nearest-hostile behavior aims behind the incoming bolt');
      assert.equal(player.hp, 80);
      assert.ok(player.parryAction);
      assert.equal(player.focusTime, 0);
    }
  }
});

test('a zero-time incoming bolt wins simultaneous rear melee contact, including an inward-moving contact frontier', () => {
  for (const weapon of ['sword', 'hammer', 'bow', 'staff']) for (const offset of [14, 18]) {
    const game = createGame(30); game.startRun();
    const state = game.state, player = state.player;
    state.map.tiles.fill(0); state.destructibles = [];
    const rear = state.enemies.find((enemy) => enemy.type === 'slime');
    Object.assign(player, { x: 200, y: 200, facing: Math.PI, invulnerable: 0 });
    Object.assign(rear, { x: 175, y: 200, state: 'chase', attackTimer: 100 });
    state.enemies = [rear];
    state.projectiles = [{ ...bolt({ x: 200 + offset, y: 200 }), id: 99001, damage: 20 }];
    game.switchWeapon(weapon);
    const target = selectAutoAimTarget(state, { hostileOnly: true });
    assert.deepEqual(target, { x: 201, y: 200 }, 'Projectile-before-melee order takes priority for an immediate incoming hit');
    assert.equal(selectAutoAimTarget(state), rear, 'Ordinary Attack targeting remains unchanged');
    player.facing = Math.atan2(target.y - player.y, target.x - player.x);
    assert.equal(game.parry(), true);
    game.update(.001);
    assert.equal(player.hp, 100, `${weapon}, offset ${offset}: the frontal parry and resulting immunity protect both impacts`);
    assert.equal(player.parryAction, null);
    assert.equal(player.focusTime, 2.5);
    assert.equal(state.projectiles.length, 0);
    assert.ok(player.invulnerable > 0);
    assert.equal(rear.state, 'chase', 'The later rear contact is protected by immunity without a remote stagger');
  }
});

test('touch-origin canvas menus cannot attack or spend skill stamina, including with joystick and Attack held', (t) => {
  const game = createGame(31); game.startRun();
  let h;
  h = controlHarness({ onAction(action) {
    if (action === 'ability') game.special();
    if (action === 'attack') dispatchAttack(game, h.controls.sample(), () => ({ x: game.state.player.x + 60, y: game.state.player.y }));
  } });
  t.after(() => h.dispose());
  h.fire(h.canvas, 'pointerdown', { pointerId: 51, pointerType: 'touch' });
  const menu = h.fire(h.canvas, 'contextmenu', { pointerId: 51, pointerType: 'touch', button: 2 });
  assert.equal(menu.defaultPrevented, true, 'Native menu remains suppressed');
  assert.deepEqual(h.actions, []);
  assert.equal(game.state.player.stamina, 100);
  assert.equal(game.state.player.specialCooldown, 0);
  assert.equal(game.state.player.attackAction, null);
  h.fire(h.joystick, 'pointerdown', { pointerId: 52, clientX: 100, clientY: 60 });
  h.fire(h.attack, 'pointerdown', { pointerId: 53 });
  const held = h.controls.sample(), actionId = game.state.player.attackAction.id;
  assert.ok(held.moveX > 0); assert.equal(held.attack, true);
  const stamina = game.state.player.stamina, gestures = h.calls.gestures;
  assert.equal(h.fire(h.canvas, 'contextmenu', { pointerId: 54, pointerType: 'touch' }).defaultPrevented, true);
  assert.deepEqual(h.controls.sample(), held, 'Suppressing a menu cannot release unrelated fingers');
  assert.deepEqual(h.actions, ['attack']);
  assert.equal(game.state.player.attackAction.id, actionId);
  assert.equal(game.state.player.stamina, stamina);
  assert.equal(game.state.player.specialCooldown, 0);
  assert.equal(h.calls.gestures, gestures);
  h.fire(h.joystick, 'pointerup', { pointerId: 52 });
  assert.equal(h.controls.sample().attack, true);
  h.fire(h.attack, 'pointerup', { pointerId: 53 });
  assert.equal(h.controls.sample().attack, false);
});

test('mouse right-click, pen and keyboard or legacy context-menu activation still dispatch exactly one skill', (t) => {
  const h = controlHarness(); t.after(() => h.dispose());
  h.fire(h.window, 'keydown', { key: 'd' });
  const held = h.controls.sample();
  for (const origin of [{ pointerType: 'mouse', button: 2 }, { pointerType: 'pen', button: 2 }, { pointerType: '' }, {}]) {
    const before = h.actions.length;
    assert.equal(h.fire(h.canvas, 'contextmenu', { pointerType: 'touch' }).defaultPrevented, true);
    assert.equal(h.actions.length, before);
    const menu = h.fire(h.canvas, 'contextmenu', origin);
    assert.equal(menu.defaultPrevented, true);
    assert.deepEqual(h.actions.slice(before), ['ability']);
    assert.deepEqual(h.controls.sample(), held, 'No recent-touch heuristic blocks the next legitimate command or clears movement');
  }
});

test('a touch Skill button commits once and touch-origin menus or normal release do not duplicate its skill', (t) => {
  const game = createGame(32); game.startRun();
  const h = controlHarness({ onAction(action) { if (action === 'ability') assert.equal(game.special(), true); } });
  t.after(() => h.dispose());
  h.fire(h.joystick, 'pointerdown', { pointerId: 61, clientX: 60, clientY: 20 });
  const movement = h.controls.sample();
  h.fire(h.ability, 'pointerdown', { pointerId: 62 });
  assert.deepEqual(h.actions, ['ability']);
  assert.equal(game.state.player.stamina, 70);
  assert.equal(game.state.player.specialCooldown, 7);
  h.fire(h.ability, 'contextmenu', { pointerId: 62, pointerType: 'touch' });
  assert.equal(h.fire(h.canvas, 'contextmenu', { pointerId: 63, pointerType: 'touch' }).defaultPrevented, true);
  h.fire(h.ability, 'pointerup', { pointerId: 62 });
  assert.deepEqual(h.actions, ['ability']);
  assert.equal(game.state.player.stamina, 70);
  assert.deepEqual(h.controls.sample(), movement, 'The independent joystick remains held through Skill and context-menu cleanup');
  h.fire(h.joystick, 'pointercancel', { pointerId: 61 });
  assert.equal(h.controls.sample().moveY, 0);
});

test('legacy menus marked touch-derived cannot spend skill stamina, while false or absent capabilities preserve activation', () => {
  for (const firesTouchEvents of [true, false, undefined]) {
    const game = createGame(33); game.startRun();
    const h = controlHarness({ onAction(action) { if (action === 'ability') assert.equal(game.special(), true); } });
    try {
      h.fire(h.joystick, 'pointerdown', { pointerId: 71, clientX: 100, clientY: 60 });
      const held = h.controls.sample();
      const origin = firesTouchEvents === undefined ? {} : { sourceCapabilities: { firesTouchEvents } };
      const menu = h.fire(h.canvas, 'contextmenu', origin);
      assert.equal(menu.defaultPrevented, true);
      assert.deepEqual(h.actions, firesTouchEvents ? [] : ['ability']);
      assert.equal(game.state.player.stamina, firesTouchEvents ? 100 : 70);
      assert.equal(game.state.player.specialCooldown, firesTouchEvents ? 0 : 7);
      assert.equal(game.state.player.attackAction, null);
      assert.deepEqual(h.controls.sample(), held, 'The context menu cannot alter the held joystick');
    } finally { h.dispose(); }
  }
});
