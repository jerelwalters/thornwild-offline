import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Renderer } from '../dist/renderer.js';
import { createGame, TIERS } from '../dist/engine.js';
import { HeroAnimator } from '../dist/animation.js';
import { COMBAT_ART } from '../dist/combat-art.js';
import { VERTICAL_WALK_ART } from '../dist/walk-art.js';

const near = (actual, expected, message, tolerance = 1e-8) => {
  assert.ok(Math.abs(actual - expected) < tolerance, `${message}: expected ${expected}, received ${actual}`);
};

function cameraFor(state, angle, width = 960, height = 640) {
  // Geometry methods do not need a canvas or browser. Use the actual camera transform.
  const renderer = Object.create(Renderer.prototype);
  Object.assign(renderer, { angle, targetAngle: 0, width, height, introOffset: 0 });
  renderer.transform(state);
  return renderer;
}

function clearArena(game) {
  game.state.map.tiles.fill(0);
  game.state.enemies = [];
  game.state.destructibles = [];
  game.state.pickups = [];
}

for (const [name, angle] of [['top-down', 0], ['camera transition', 0.5], ['angled', 1]]) {
  test(`${name} projection and pointer unprojection round-trip across the arena`, () => {
    const game = createGame(811);
    game.startRun();
    for (const [width, height] of [[960, 640], [370, 480]]) {
      const renderer = cameraFor(game.state, angle, width, height);
      const center = renderer.project(renderer.centerX, renderer.centerY);
      near(center.x, width / 2, 'Camera center projects to horizontal viewport center');
      near(center.y, renderer.originY, 'Camera center projects to the usable viewport anchor');
      for (const point of [{ x: 40, y: 40 }, { x: 580, y: 420 }, { x: 980, y: 140 }, { x: 1080, y: 760 }]) {
        const screen = renderer.project(point.x, point.y);
        const restored = renderer.unproject(screen.x, screen.y);
        near(restored.x, point.x, 'Pointer recovers original world x');
        near(restored.y, point.y, 'Pointer recovers original world y');
      }
    }
  });

  test(`${name} keyboard directions survive camera conversion and engine normalization`, () => {
    const game = createGame(155);
    game.startRun();
    clearArena(game);
    const renderer = cameraFor(game.state, angle);
    const origin = { x: game.state.player.x, y: game.state.player.y };
    const screenOrigin = renderer.project(origin.x, origin.y);
    const directions = [
      ['up', 0, -1], ['down', 0, 1], ['left', -1, 0], ['right', 1, 0],
      ['up-right', 1, -1], ['up-left', -1, -1], ['down-right', 1, 1], ['down-left', -1, 1],
    ];
    for (const [direction, x, y] of directions) {
      Object.assign(game.state.player, origin);
      const movement = renderer.movement(x, y);
      game.update(0.1, { moveX: movement.x, moveY: movement.y });
      const player = game.state.player;
      const screen = renderer.project(player.x, player.y);
      const screenDx = screen.x - screenOrigin.x;
      const screenDy = screen.y - screenOrigin.y;
      const screenDistance = Math.hypot(screenDx, screenDy);
      const inputLength = Math.hypot(x, y);
      near(screenDx / screenDistance, x / inputLength, `${direction} retains horizontal screen direction`);
      near(screenDy / screenDistance, y / inputLength, `${direction} retains vertical screen direction`);
      near(Math.hypot(player.x - origin.x, player.y - origin.y), 15.5, `${direction} keeps normal movement speed`);
    }
    const stationary = renderer.movement(0, 0);
    game.update(0.1, { moveX: stationary.x, moveY: stationary.y });
    assert.ok(Number.isFinite(game.state.player.x) && Number.isFinite(game.state.player.y), 'Released movement never produces invalid coordinates');
    assert.deepEqual(stationary, { x: 0, y: 0 });
  });
}

test('camera toggle selects angled view and returns to top-down without changing the current transition', () => {
  const renderer = Object.create(Renderer.prototype);
  Object.assign(renderer, { angle: 0.4, targetAngle: 0 });
  assert.equal(renderer.toggleCamera(), true);
  assert.equal(renderer.targetAngle, 1);
  assert.equal(renderer.angle, 0.4, 'Toggle changes the target, leaving interpolation to rendering');
  assert.equal(renderer.toggleCamera(), false);
  assert.equal(renderer.targetAngle, 0);
  assert.equal(renderer.angle, 0.4);
});

for (const angle of [0, .5, 1]) {
  test(`analog stick strength survives camera ${angle} and simulation clamping`, () => {
    for (const strength of [.15, .4, .75, 1]) {
      const game = createGame(731);
      game.startRun();
      clearArena(game);
      const renderer = cameraFor(game.state, angle);
      const origin = { x: game.state.player.x, y: game.state.player.y };
      const movement = renderer.movement(strength * .6, strength * .8);
      near(Math.hypot(movement.x, movement.y), strength, 'World input retains stick strength');
      game.update(.1, { moveX: movement.x, moveY: movement.y });
      const player = game.state.player;
      near(Math.hypot(player.x - origin.x, player.y - origin.y), 15.5 * strength, 'Partial stick gives proportional travel');
      const start = renderer.project(origin.x, origin.y), end = renderer.project(player.x, player.y);
      const distance = Math.hypot(end.x - start.x, end.y - start.y);
      near((end.x - start.x) / distance, .6, 'Stick direction remains aligned on screen');
      near((end.y - start.y) / distance, .8, 'Stick direction remains aligned on screen');
    }
  });
}

test('portrait and landscape keep the hero above the touch-control area in either camera', () => {
  const game = createGame(941);
  game.startRun();
  for (const [width, height] of [[390, 750], [844, 330]]) for (const angle of [0, 1]) {
    const renderer = cameraFor(game.state, angle, width, height);
    const point = renderer.project(game.state.player.x, game.state.player.y);
    near(point.x, width / 2, 'Hero stays centered horizontally');
    near(point.y, height * .43, 'Hero uses mobile camera anchor');
    assert.ok(point.y < height - 140, 'Hero clears the joystick and action buttons');
    assert.ok(84 * renderer.scale >= 56, 'Hero remains legible at mobile zoom');
  }
});

test('expanded scene renders every new entity with finite geometry and stable depth order', () => {
  const game = createGame(417);
  game.startRun();
  const s = game.state;
  s.structures = [{ id: 201, type: 'campfire', x: 480, y: 430 }, { id: 202, type: 'forge', x: 650, y: 420 }];
  s.pickups.push(...['wood', 'food', 'stone', 'ore'].map((type, i) => ({ id: 210 + i, type, x: 450 + i * 30, y: 480 })));
  s.telegraphs = [{ id: 220, type: 'circle', x: 520, y: 360, r: 90, ttl: .4, maxTtl: 1 }, { id: 221, type: 'line', x: 680, y: 330, r: 160, angle: 2, ttl: .6, maxTtl: 1 }];
  s.boss.state = 'windup'; s.boss.phase = 3;
  s.projectiles = [{ x: 530, y: 410, vx: 120, vy: 80, owner: 'enemy', kind: 'fire' }, { x: 530, y: 420, vx: -150, vy: 0, owner: 'player', kind: 'arrow' }];
  s.effects = ['slash', 'combo', 'ability', 'focus', 'heal'].map((type, i) => ({ id: i, type, x: 560, y: 420, angle: .5, ttl: .3, maxTtl: .5, r: 70, tier: 3 }));
  const calls = [];
  const ctx = new Proxy({}, { get: (target, property) => {
    if (property === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (property === 'drawImage') return (...args) => {
      assert.ok(args.slice(1).every(Number.isFinite), 'Every image uses finite source and destination geometry');
      calls.push(args);
    };
    return target[property] ?? (() => {});
  } });
  const renderer = cameraFor(s, 1, 390, 750);
  Object.assign(renderer, { canvas: { dataset: {} }, ctx, dpr: 1, time: 0, reducedMotion: false, animator: new HeroAnimator(), drawList: [], drawPool: [] });
  for (const property of ['atlas', 'ground', 'heroes', 'expansion', 'terrains', 'animationSheet', 'weapons']) renderer[property] = { width: 1024, height: 1024 };
  renderer.render(s, .016);
  assert.ok(calls.length > 30, 'The populated world draws');
  assert.ok(renderer.drawList.some((value) => value.kind === 'boss'));
  assert.ok(renderer.drawList.some((value) => value.kind === 'structure'));
  assert.ok(renderer.drawList.every((value, i, list) => i === 0 || list[i - 1].depth <= value.depth));
  assert.equal(renderer.canvas.dataset.animationState, 'idle');
  assert.equal(renderer.canvas.dataset.animationFrame, String(renderer.animationState().frame));
});


test('rolling shellback body spins in place while its shadow stays at the physics anchor', () => {
  const game = createGame(933);
  game.startRun();
  const renderer = cameraFor(game.state, 1);
  const entity = { id: 17, type: 'shellback', state: 'rolling', x: 540, y: 420, vx: 0, vy: 0, flash: 0, hp: 60, maxHp: 60 };
  let matrix = [1, 0, 0, 1, 0, 0];
  const stack = [], centers = [], shadows = [], rotations = [];
  const point = (x, y) => ({ x: matrix[0] * x + matrix[2] * y + matrix[4], y: matrix[1] * x + matrix[3] * y + matrix[5] });
  const ctx = {
    save() { stack.push([...matrix]); }, restore() { matrix = stack.pop(); },
    translate(x, y) { matrix[4] += matrix[0] * x + matrix[2] * y; matrix[5] += matrix[1] * x + matrix[3] * y; },
    rotate(angle) {
      rotations.push(angle);
      const [a, b, c, d] = matrix, cos = Math.cos(angle), sin = Math.sin(angle);
      matrix[0] = a * cos + c * sin; matrix[1] = b * cos + d * sin;
      matrix[2] = -a * sin + c * cos; matrix[3] = -b * sin + d * cos;
    },
    scale(x, y) { matrix[0] *= x; matrix[1] *= x; matrix[2] *= y; matrix[3] *= y; },
    beginPath() {}, fill() {},
    ellipse(x, y) { shadows.push(point(x, y)); },
    drawImage(_sheet, _sx, _sy, _sw, _sh, x, y, width, height) { centers.push(point(x + width / 2, y + height / 2)); },
  };
  Object.assign(renderer, { ctx, atlas: { width: 1024, height: 1024 }, reducedMotion: false });
  for (const time of [0, .08, .15, .3, 1]) {
    game.state.time = time;
    renderer.time = 900 + time;
    renderer.drawObject({ kind: 'enemy', value: entity }, game.state, { state: 'idle' });
  }
  assert.ok(rotations.some((angle) => angle > 1), 'The test includes actual spinning');
  const anchor = renderer.project(entity.x, entity.y);
  for (const center of centers) {
    near(center.x, anchor.x, 'Body stays above its actual collision position throughout the spin');
    near(center.y, anchor.y - 80 * renderer.scale * .36, 'Body rotates around its center instead of orbiting its feet');
  }
  for (const shadow of shadows) {
    near(shadow.x, anchor.x, 'Shadow stays horizontally grounded');
    near(shadow.y, anchor.y - 2, 'Shadow stays vertically grounded');
  }
});

test('sideways locomotion draws eight distinct artwork cells and mirrors the same stride for left movement', () => {
  const game = createGame(719);
  const renderer = cameraFor(game.state, 0);
  const images = [], flips = [];
  const ctx = new Proxy({}, { get: (target, key) => {
    if (key === 'drawImage') return (...args) => images.push(args);
    if (key === 'scale') return (x, y) => flips.push([x, y]);
    return target[key] ?? (() => {});
  } });
  Object.assign(renderer, { ctx, canvas: { dataset: {} }, reducedMotion: false,
    animationSheet: { width: 1278, height: 1230 }, sideWalkSheet: { width: 1774, height: 887 },
    sideIdle: { width: 1280, height: 1280 } });
  for (const facing of [0, Math.PI]) {
    for (let frame = 0; frame < 8; frame++) renderer.drawHero(game.state.player, {
      state: 'walk', frame: 8, sideWalkFrame: frame, facing, moveFacing: facing,
      flip: facing === Math.PI, progress: 0, gaitPhase: frame / 8 * Math.PI * 2,
    });
  }
  const bodies = images.filter(([sheet, , , width, height]) => sheet === renderer.sideWalkSheet && width === sheet.width / 4 && height === sheet.height / 2);
  assert.equal(bodies.length, 16, 'Both directions use the actual new leg artwork');
  assert.equal(new Set(bodies.slice(0, 8).map(([, x, y]) => `${x},${y}`)).size, 8);
  assert.deepEqual(bodies.slice(0, 8).map((args) => args.slice(1, 5)), bodies.slice(8).map((args) => args.slice(1, 5)), 'Left uses the same phase sequence');
  assert.equal(flips.filter(([x]) => x === -1).length, 8, 'Left body frames mirror horizontally');
  assert.equal(renderer.canvas.dataset.bodySource, 'side-walk');
  renderer.drawHero(game.state.player, { state: 'idle', frame: 8, facing: 0, moveFacing: 0, progress: 0 });
  assert.equal(images.at(-1)[0], renderer.sideIdle, 'Stopping uses the planted-foot idle, not a frozen passing leg');
  assert.equal(renderer.canvas.dataset.bodySource, 'side-idle');
});

// Independent annotations from visual inspection of the source artwork. Do not
// import the renderer's attachment metadata: these fixtures must detect its drift.
// The artwork annotations are approximate; equality below proves the transforms
// preserve those annotated palm/grip points, not that a painted joint is exact.
const ART_PALMS = {
  body: [
    [.770, .680], [.760, .640], [.665, .680], [.650, .680],
    [.300, .540], [.320, .640], [.280, .595], [.260, .635],
    [.785, .537], [.735, .537], [.720, .556], [.700, .565],
    [.260, .205], [.920, .338], [.757, .537], [.365, .537],
  ],
  sideWalk: [
    [.866, .647], [.785, .640], [.672, .620], [.654, .622],
    [.848, .550], [.776, .557], [.640, .548], [.654, .566],
  ],
  sideIdle: [.635, .618],
};
const ART_GRIPS = {
  sword: [.515, .795], hammer: [.498, .780], bow: [.588, .478], staff: [.505, .680],
};

// Independently inspected points in the intact 1254px weapon atlas. Bow points
// are approximate silhouette landmarks, not a claim of exact pixel semantics.
// Keeping both the tips and the string/riser sides detects a 180-degree spin
// that a correct grip-point test alone cannot distinguish from reflection.
const CARRY_SILHOUETTES = {
  bow: Object.fromEntries(Object.entries({
    top: [282, 646], bottom: [282, 1214], string: [290, 925], riser: [397, 1025],
  }).map(([key, [x, y]]) => [key, [x / 627, (y - 627) / 627]])),
  hammer: {
    head: [(938 - 627) / 627, 127.5 / 627],
    corners: [[797, 45], [1079, 45], [1079, 210], [797, 210]]
      .map(([x, y]) => [(x - 627) / 627, y / 627]),
  },
};

// Frozen from the accepted artwork measurement receipt, not imported production
// attachment metadata. Palm/crop annotations have about +/-3 source-pixel visual
// precision. The chosen hand is occluded in back frames13/15: those two points
// are estimates under the cape and must remain behind the complete body image.
// Geometry equality proves preservation of these anchors, not semantic detection.
const VERTICAL_WALK_FIXTURE = {
  width: 1278, height: 1230, medianBodyHeight: { front: 311, back: 255 },
  frames: [
    [[33, 31, 288, 326], [169.5, 351], [243, 239]],
    [[350, 31, 272, 326], [478, 351], [554, 240]],
    [[652, 30, 281, 316], [784.5, 340], [864, 239]],
    [[968, 31, 278, 328], [1107.5, 353], [1177, 240]],
    [[37, 358, 279, 325], [172.5, 677], [247, 562]],
    [[353, 359, 270, 324], [484.5, 677], [558, 562]],
    [[661, 359, 273, 318], [794.5, 671], [870, 562]],
    [[971, 359, 281, 324], [1105.5, 677], [1184, 563]],
    [[40, 682, 279, 278], [169, 954], [94, 867]],
    [[347, 684, 274, 272], [486.5, 950], [418, 865]],
    [[660, 682, 274, 282], [795.5, 958], [722, 866]],
    [[973, 682, 278, 278], [1119.5, 954], [1048, 869]],
    [[38, 954, 267, 265], [175, 1213], [96, 1123]],
    [[357, 955, 259, 261], [486.5, 1210], [415, 1125]],
    [[663, 958, 271, 258], [794.5, 1210], [721, 1125]],
    [[984, 956, 259, 263], [1115, 1213], [1041, 1126]],
  ].map(([rect, origin, hand]) => ({ rect, origin, hand, gloveHalf: [19, 18] })),
};

// Independent sword-only annotations from the carry-hand receipt. Visible fists
// are approximate +/-3px; cape-hidden walk8/10/14 and body4/6 are +/-12px
// anatomical estimates, rendered behind the body without a glove repaint.
const SWORD_CARRY_FIXTURE = {
  walk: [[94, 237], [400, 238], [708, 239], [1027, 239], [89, 560], [413, 562], [713, 560], [1030, 560],
    [253, 865], [560, 863], [874, 864], [1186, 863], [246, 1121], [561, 1123], [874, 1124], [1196, 1123]],
  body: [[.34741784, .637398374], [.342723005, .650406504], [.241001565, .630894309], [.230046948, .637398374],
    [.832550861, .551219512], [.771517997, .56097561], [.751173709, .593495935], [.705790297, .564227642]],
  bodyGlove: [[.056338028, .058536585], [.059467919, .058536585]],
};

function verticalCarryFixture(index, weapon) {
  const pose = VERTICAL_WALK_FIXTURE.frames[index];
  return weapon === 'sword' ? { ...pose, hand: SWORD_CARRY_FIXTURE.walk[index], gloveHalf: [19, 18] } : pose;
}

function transformPoint(matrix, x, y) {
  return { x: matrix[0] * x + matrix[2] * y + matrix[4], y: matrix[1] * x + matrix[3] * y + matrix[5] };
}

/** Records the real Canvas transform at every texture draw, including save/restore. */
function attachmentRecorder() {
  let matrix, initial;
  const calls = [], paints = [], stack = [];
  let path = [];
  const defaults = { filter: 'none', globalCompositeOperation: 'source-over', globalAlpha: 1,
    fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, lineCap: 'butt' };
  const styleKeys = Object.keys(defaults);
  const ctx = {
    save() { stack.push({ matrix: [...matrix], styles: Object.fromEntries(styleKeys.map((key) => [key, this[key]])) }); },
    restore() {
      assert.ok(stack.length > 0, 'Canvas restore has a matching save');
      const saved = stack.pop(); matrix = saved.matrix; Object.assign(this, saved.styles);
    },
    translate(x, y) {
      matrix[4] += matrix[0] * x + matrix[2] * y;
      matrix[5] += matrix[1] * x + matrix[3] * y;
    },
    rotate(angle) {
      const [a, b, c, d] = matrix, cos = Math.cos(angle), sin = Math.sin(angle);
      matrix[0] = a * cos + c * sin; matrix[1] = b * cos + d * sin;
      matrix[2] = -a * sin + c * cos; matrix[3] = -b * sin + d * cos;
    },
    scale(x, y) { matrix[0] *= x; matrix[1] *= x; matrix[2] *= y; matrix[3] *= y; },
    transform(a, b, c, d, e, f) {
      const [aa, bb, cc, dd, ee, ff] = matrix;
      matrix = [aa * a + cc * b, bb * a + dd * b, aa * c + cc * d, bb * c + dd * d,
        aa * e + cc * f + ee, bb * e + dd * f + ff];
    },
    beginPath() { path = []; }, ellipse() {},
    moveTo(x, y) { path.push({ type: 'move', ...transformPoint(matrix, x, y) }); },
    lineTo(x, y) { path.push({ type: 'line', ...transformPoint(matrix, x, y) }); },
    arc(x, y, radius, start, end) { path.push({ type: 'arc', ...transformPoint(matrix, x, y), radius, start, end }); },
    fill() { paints.push({ type: 'fill', filter: this.filter, composite: this.globalCompositeOperation,
      color: this.fillStyle, alpha: this.globalAlpha, path: [...path], matrix: [...matrix] }); },
    stroke() { paints.push({ type: 'stroke', filter: this.filter, composite: this.globalCompositeOperation,
      color: this.strokeStyle, alpha: this.globalAlpha, lineWidth: this.lineWidth, path: [...path], matrix: [...matrix] }); },
    fillRect() { paints.push({ type: 'fillRect', filter: this.filter, composite: this.globalCompositeOperation }); },
    drawImage(sheet, sx, sy, sw, sh, dx, dy, dw, dh) {
      assert.ok([sx, sy, sw, sh, dx, dy, dw, dh, ...matrix].every(Number.isFinite), 'Texture and transform geometry is finite');
      calls.push({ sheet, sx, sy, sw, sh, dx, dy, dw, dh, matrix: [...matrix],
        filter: this.filter, composite: this.globalCompositeOperation, alpha: this.globalAlpha });
    },
  };
  return {
    ctx, calls, paints,
    reset(dpr = 1) {
      initial = [dpr, 0, 0, dpr, 0, 0]; matrix = [...initial]; stack.length = 0; calls.length = 0; paints.length = 0; path = [];
      Object.assign(ctx, defaults);
    },
    assertBalanced() {
      assert.equal(stack.length, 0, 'Drawing restores every saved transform');
      for (let i = 0; i < matrix.length; i++) near(matrix[i], initial[i], 'Drawing preserves the caller transform');
      for (const key of styleKeys) assert.equal(ctx[key], defaults[key], 'Drawing restores caller ' + key);
    },
  };
}

function pointInTexture(draw, u, v) {
  return transformPoint(draw.matrix, draw.dx + draw.dw * u, draw.dy + draw.dh * v);
}

function annotatedBody(renderer, animation, weapon) {
  const horizontal = Math.abs(Math.cos(animation.facing)) > .55;
  if (horizontal && animation.state === 'walk' && renderer.sideWalkSheet) {
    return { sheet: renderer.sideWalkSheet, columns: 4, rows: 2, frame: animation.sideWalkFrame,
      palm: ART_PALMS.sideWalk[animation.sideWalkFrame], size: 84, anchor: .95 };
  }
  if (horizontal && animation.state === 'idle' && renderer.sideIdle) {
    return { sheet: renderer.sideIdle, columns: 1, rows: 1, frame: 0,
      palm: ART_PALMS.sideIdle, size: 84 * 1.22, anchor: .83 };
  }
  const sword = weapon === 'sword' && !horizontal && ['idle', 'walk'].includes(animation.state) && animation.frame < 8;
  return { sheet: renderer.animationSheet, columns: 4, rows: 4, frame: animation.frame,
    palm: sword ? SWORD_CARRY_FIXTURE.body[animation.frame] : ART_PALMS.body[animation.frame],
    gloveHalf: sword ? SWORD_CARRY_FIXTURE.bodyGlove[animation.frame < 4 ? 0 : 1] : null,
    size: 84, anchor: .86 };
}

function assertGripOnDrawnHand(renderer, recorder, player, animation, label) {
  const fixture = annotatedBody(renderer, animation, player.weapon), records = recorder.calls;
  const cw = fixture.sheet.width / fixture.columns, ch = fixture.sheet.height / fixture.rows;
  const fullBody = records.filter((call) => call.sheet === fixture.sheet && call.sw === cw && call.sh === ch);
  const weapons = records.filter((call) => call.sheet === renderer.weapons);
  assert.equal(fullBody.length, 1, label + ': exactly one full body is drawn');
  assert.equal(weapons.length, 1, label + ': exactly one equipped weapon is drawn');
  const body = fullBody[0], weapon = weapons[0];
  near(body.sx, fixture.frame % fixture.columns * cw, label + ': correct body source column');
  near(body.sy, Math.floor(fixture.frame / fixture.columns) * ch, label + ': correct body source row');
  near(body.dw, fixture.size * renderer.scale, label + ': correct body size');
  near(body.dh, body.dw, label + ': square body draw');
  near(body.dx, -body.dw / 2, label + ': body centered on its foot anchor');
  near(body.dy, -body.dh * fixture.anchor, label + ': pose baseline retained');
  const determinant = body.matrix[0] * body.matrix[3] - body.matrix[1] * body.matrix[2];
  assert.equal(determinant < 0, !!animation.flip, label + ': left body is actually mirrored');

  const weaponIndex = ['sword', 'hammer', 'bow', 'staff'].indexOf(player.weapon);
  near(weapon.sx, weaponIndex % 2 * renderer.weapons.width / 2, label + ': correct weapon source column');
  near(weapon.sy, Math.floor(weaponIndex / 2) * renderer.weapons.height / 2, label + ': correct weapon source row');
  near(weapon.sw, renderer.weapons.width / 2, label + ': complete weapon cell width');
  near(weapon.sh, renderer.weapons.height / 2, label + ': complete weapon cell height');
  const handPoint = pointInTexture(body, ...fixture.palm);
  const gripPoint = pointInTexture(weapon, ...ART_GRIPS[player.weapon]);
  near(gripPoint.x, handPoint.x, label + ': actual drawn grip touches actual drawn palm x', 1e-7);
  near(gripPoint.y, handPoint.y, label + ': actual drawn grip touches actual drawn palm y', 1e-7);

  const behind = !['attack', 'dodge'].includes(animation.state) && Math.sin(animation.facing) < -.55;
  const gloves = records.filter((call) => call.sheet === fixture.sheet && call !== body);
  if (behind) {
    assert.equal(records.length, 2, label + ': back-facing draw has no foreground glove patch');
    assert.equal(gloves.length, 0, label + ': back-facing body itself occludes the grip');
    assert.ok(records.indexOf(weapon) < records.indexOf(body), label + ': back-facing weapon is drawn beneath body');
  } else {
    assert.equal(records.length, 3, label + ': foreground draws body, weapon and source glove');
    assert.equal(gloves.length, 1, label + ': exactly one original glove patch closes the hand over the handle');
    const glove = gloves[0];
    if (fixture.gloveHalf) {
      near(glove.sw, fixture.gloveHalf[0] * 2 * cw, label + ': sword-specific glove width');
      near(glove.sh, fixture.gloveHalf[1] * 2 * ch, label + ': sword-specific glove height');
    }
    assert.ok(records.indexOf(body) < records.indexOf(weapon) && records.indexOf(weapon) < records.indexOf(glove), label + ': fingers are painted over the handle');
    const sourceHandX = body.sx + fixture.palm[0] * body.sw;
    const sourceHandY = body.sy + fixture.palm[1] * body.sh;
    near(glove.sx + glove.sw / 2, sourceHandX, label + ': glove crop is centered on the source palm x', 1e-7);
    near(glove.sy + glove.sh / 2, sourceHandY, label + ': glove crop is centered on the source palm y', 1e-7);
    assert.ok(glove.sw > 0 && glove.sw < body.sw * .2 && glove.sh > 0 && glove.sh < body.sh * .2, label + ': only a small hand region is repainted');
    assert.ok(glove.sx >= body.sx && glove.sy >= body.sy && glove.sx + glove.sw <= body.sx + body.sw + 1e-7 && glove.sy + glove.sh <= body.sy + body.sh + 1e-7, label + ': glove crop stays in its body cell');
    const glovePoint = pointInTexture(glove, (sourceHandX - glove.sx) / glove.sw, (sourceHandY - glove.sy) / glove.sh);
    near(glovePoint.x, handPoint.x, label + ': repainted glove stays on the original body x', 1e-7);
    near(glovePoint.y, handPoint.y, label + ': repainted glove stays on the original body y', 1e-7);
  }
  recorder.assertBalanced();
}

function attachmentPoses(renderer, reducedMotion) {
  const cases = [];
  const add = (state, facing, frame, extra = {}) => {
    const horizontal = Math.abs(Math.cos(facing)) > .55;
    cases.push({
      state, facing, moveFacing: facing, attackFacing: facing, frame, sideWalkFrame: 0,
      progress: 0, stride: .7, gaitPhase: .7, combo: 2, swingDirection: -1,
      flip: (state === 'attack' || state === 'dodge' || horizontal) && Math.cos(facing) < 0,
      bodyOffset: reducedMotion ? { x: 0, y: 0 } : { x: 1.3, y: -.8 },
      lean: reducedMotion ? 0 : .035, ...extra,
    });
  };
  for (const worldFacing of [0, Math.PI / 4, Math.PI / 2, Math.PI * .75, Math.PI, -Math.PI * .75, -Math.PI / 2, -Math.PI / 4]) {
    const facing = renderer.screenAngle(worldFacing), horizontal = Math.abs(Math.cos(facing)) > .55;
    const base = horizontal ? 8 : Math.sin(facing) < 0 ? 4 : 0;
    add('idle', facing, base);
    for (let frame = 0; frame < (horizontal ? 8 : 4); frame++) {
      add('walk', facing, base + frame % 4, { sideWalkFrame: frame, gaitPhase: frame / 8 * Math.PI * 2 });
    }
    for (const progress of [0, .19, .379, .38, .55, .9, .999]) {
      add('attack', facing, progress < .38 ? 13 : 14, { progress, moveFacing: facing + Math.PI / 2,
        combo: progress > .5 ? 3 : 2, swingDirection: progress > .5 ? 1 : -1 });
    }
    for (const progress of [0, .25, .5, .75, .99]) add('dodge', facing, 15, { progress });
  }
  return cases;
}

for (const weapon of Object.keys(ART_GRIPS)) {
  test(weapon + ' separate-sprite grip and glove stay on the drawn hand, including missing-combat-sheet fallback', (t) => {
    const game = createGame(636), player = game.state.player, recorder = attachmentRecorder();
    player.weapon = weapon; player.focusTime = 0;
    let count = 0;
    const sourceFrames = new Set(), cameraValues = new Set(), dprValues = new Set(), mirrored = new Set(), visibility = new Set();
    for (const camera of [0, .5, 1]) for (const reducedMotion of [false, true]) {
      const renderer = cameraFor(game.state, camera, camera === .5 ? 390 : 1200, camera === .5 ? 750 : 900);
      Object.assign(renderer, { ctx: recorder.ctx, canvas: { dataset: {} }, reducedMotion,
        animationSheet: { width: 1278, height: 1230 }, sideWalkSheet: { width: 1774, height: 887 },
        sideIdle: { width: 1280, height: 1280 }, weapons: { width: 1254, height: 1254 } });
      const regular = attachmentPoses(renderer, reducedMotion);
      // Cover all 16 original cells, including the retained side-body fallback and
      // unused anticipation artwork, without relying on the production hand map.
      const originals = Array.from({ length: 16 }, (_, frame) => {
        const facing = frame < 4 ? Math.PI / 2 : frame < 8 ? -Math.PI / 2 : frame % 2 ? Math.PI : 0;
        const state = frame < 12 ? 'walk' : frame === 15 ? 'dodge' : 'attack';
        return { state, frame, facing, moveFacing: facing, attackFacing: facing, progress: frame === 14 ? .6 : .2,
          sideWalkFrame: 0, flip: frame >= 8 && Math.cos(facing) < 0, combo: 1, swingDirection: 1,
          gaitPhase: .7, bodyOffset: { x: 1.1, y: -.4 }, lean: .025, original: true };
      });
      const sideWalk = renderer.sideWalkSheet, sideIdle = renderer.sideIdle;
      for (const dpr of [1, 2]) for (const animation of [...regular, ...originals]) {
        renderer.sideWalkSheet = animation.original ? null : sideWalk;
        renderer.sideIdle = animation.original ? null : sideIdle;
        const label = [weapon, 'camera=' + camera, 'dpr=' + dpr, 'reduced=' + reducedMotion,
          animation.state, 'frame=' + animation.frame, 'side=' + animation.sideWalkFrame, 'progress=' + animation.progress,
          'facing=' + animation.facing.toFixed(3), animation.original ? 'original' : 'current'].join(' ');
        recorder.reset(dpr); renderer.drawHero(player, animation);
        assertGripOnDrawnHand(renderer, recorder, player, animation, label);
        const fixture = annotatedBody(renderer, animation, player.weapon);
        sourceFrames.add((fixture.sheet === renderer.animationSheet ? 'body:' : fixture.columns === 1 ? 'idle:' : 'walk:') + fixture.frame);
        cameraValues.add(camera); dprValues.add(dpr); mirrored.add(animation.flip);
        visibility.add(recorder.calls.length === 2 ? 'behind' : 'foreground');
        count++;
      }
    }
    assert.equal(sourceFrames.size, 25, 'All 16 original body cells, eight walk cells and planted idle are exercised');
    assert.equal(cameraValues.size, 3); assert.equal(dprValues.size, 2);
    assert.deepEqual([...mirrored].sort(), [false, true]);
    assert.equal(visibility.size, 2, 'Both body occlusion and foreground glove paths are exercised');
    t.diagnostic(count + ' real drawHero poses checked against independent palm and grip annotations');
  });
}

function verticalWalkRenderer(state, camera, recorder, reducedMotion = false) {
  const renderer = directionalCombatRenderer(state, camera, recorder);
  Object.assign(renderer, { reducedMotion,
    verticalWalkSheet: { width: VERTICAL_WALK_FIXTURE.width, height: VERTICAL_WALK_FIXTURE.height },
    sideWalkSheet: { width: 1774, height: 887 }, sideIdle: { width: 1280, height: 1280 } });
  return renderer;
}

function carryDraws(renderer, recorder) {
  const weapons = recorder.calls.filter((draw) => draw.sheet === renderer.weapons);
  assert.equal(weapons.length, 1, 'A separate carry draws exactly one equipped weapon');
  const body = recorder.calls.filter((draw) => draw.sheet !== renderer.weapons)
    .sort((a, b) => b.sw * b.sh - a.sw * a.sh)[0];
  assert.ok(body, 'A complete body draw accompanies the carried weapon');
  return { weapon: weapons[0], body };
}

function expectedBowReflection(animation) {
  if (animation.state === 'dodge') return !!animation.flip;
  const cosine = Math.cos(animation.facing);
  return cosine < -.55 || Math.abs(cosine) <= .55 && Math.sin(animation.facing) < 0;
}

function assertBowSilhouette(renderer, recorder, animation, label) {
  const { weapon } = carryDraws(renderer, recorder), grip = pointInTexture(weapon, ...ART_GRIPS.bow);
  const points = Object.fromEntries(Object.entries(CARRY_SILHOUETTES.bow)
    .map(([key, uv]) => [key, pointInTexture(weapon, ...uv)]));
  const reflected = expectedBowReflection(animation), stringSide = reflected ? 1 : -1;
  assert.ok(points.top.y < grip.y, label + ': the actual upper limb stays above the grip');
  assert.ok(points.bottom.y > grip.y, label + ': the actual lower limb stays below the grip');
  assert.ok((points.string.x - grip.x) * stringSide > 0, label + ': the string changes sides through reflection');
  assert.ok((points.riser.x - grip.x) * stringSide < 0, label + ': the wooden riser remains opposite its string');
  const determinant = weapon.matrix[0] * weapon.matrix[3] - weapon.matrix[1] * weapon.matrix[2];
  assert.equal(determinant < 0, reflected, label + ': the weapon texture is reflected rather than rotated upside down');
  recorder.assertBalanced();
}

function assertHammerSilhouette(renderer, recorder, animation, label) {
  const { weapon, body } = carryDraws(renderer, recorder), grip = pointInTexture(weapon, ...ART_GRIPS.hammer);
  const head = pointInTexture(weapon, ...CARRY_SILHOUETTES.hammer.head);
  const dx = head.x - grip.x, dy = head.y - grip.y;
  // Compare to the shared body's horizontal axis, so real lean, dodge rotation,
  // camera projection and DPR cannot create a false ground-angle regression.
  const axisLength = Math.hypot(body.matrix[0], body.matrix[1]);
  const across = (dx * body.matrix[0] + dy * body.matrix[1]) / axisLength;
  const down = (dy * body.matrix[0] - dx * body.matrix[1]) / axisLength;
  assert.ok(Math.abs(down) < Math.abs(across) * .01, label + ': the real hammer head stays horizontal from its grip');
  const left = animation.state === 'dodge' ? !!animation.flip : Math.cos(animation.facing) < -.55;
  assert.ok(dx * (left ? -1 : 1) > 0, label + ': the head points toward the selected carry side');
  const ground = transformPoint(body.matrix, 0, 4 * renderer.scale);
  for (const uv of CARRY_SILHOUETTES.hammer.corners) {
    const corner = pointInTexture(weapon, ...uv);
    assert.ok(corner.y < ground.y, label + ': the measured head bounds stay above the shared boot ground');
  }
  recorder.assertBalanced();
}

for (const weapon of ['bow', 'hammer']) {
  test(weapon + ' carry preserves its inspected silhouette through facing, camera, DPR and dodge transforms', (t) => {
    const game = createGame(643), player = game.state.player, recorder = attachmentRecorder();
    player.weapon = weapon; player.focusTime = 0; player.invulnerable = 0;
    let count = 0;
    const directions = new Set(), states = new Set();
    for (const camera of [0, .5, 1]) for (const dpr of [1, 2]) for (const reduced of [false, true]) {
      const renderer = verticalWalkRenderer(game.state, camera, recorder, reduced);
      const poses = attachmentPoses(renderer, reduced);
      // Dodge direction belongs to the actual pose flip, including callers whose
      // facing and flip disagree; it must not inherit the idle sector rule.
      for (const facing of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) for (const flip of [false, true]) {
        poses.push({ state: 'dodge', frame: 15, progress: .5, facing, flip,
          bodyOffset: { x: .4, y: -.2 }, lean: reduced ? 0 : .025 });
      }
      for (const facing of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        poses.push({ state: 'guard', frame: 14, progress: 1, facing, flip: Math.cos(facing) < -.55,
          bodyOffset: { x: 0, y: 0 }, lean: 0 });
      }
      for (const animation of poses) {
        recorder.reset(dpr); renderer.drawHero(player, animation);
        const label = `${weapon} state=${animation.state} facing=${animation.facing} camera=${camera} dpr=${dpr} reduced=${reduced} flip=${animation.flip}`;
        if (weapon === 'bow') assertBowSilhouette(renderer, recorder, animation, label);
        else assertHammerSilhouette(renderer, recorder, animation, label);
        const cosine = Math.cos(animation.facing);
        directions.add(Math.abs(cosine) > .55 ? cosine < 0 ? 'left' : 'right' : Math.sin(animation.facing) < 0 ? 'back' : 'front');
        states.add(animation.state); count++;
      }
    }
    assert.deepEqual([...directions].sort(), ['back', 'front', 'left', 'right']);
    assert.deepEqual([...states].sort(), ['attack', 'dodge', 'guard', 'idle', 'walk']);
    t.diagnostic(count + ' actual carry silhouettes checked; grip/glove coverage remains in the independent attachment matrices');
  });
}

test('vertical walking registrations, palms and glove crops stay inside the real sixteen-pose PNG', () => {
  const png = readFileSync(new URL('../dist/assets/hero-vertical-walk.png', import.meta.url));
  assert.ok(png.length >= 24, 'The delivered source contains a PNG header');
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  assert.equal(width, VERTICAL_WALK_ART.width, 'Metadata matches the actual image width');
  assert.equal(height, VERTICAL_WALK_ART.height, 'Metadata matches the actual image height');
  assert.equal(width, VERTICAL_WALK_FIXTURE.width); assert.equal(height, VERTICAL_WALK_FIXTURE.height);
  assert.equal(VERTICAL_WALK_ART.frames.length, 16);
  assert.deepEqual(Object.keys(VERTICAL_WALK_ART.pixelScale).sort(), ['back', 'front']);
  for (const direction of ['front', 'back']) {
    const scale = VERTICAL_WALK_ART.pixelScale[direction];
    assert.ok(Number.isFinite(scale) && scale > 0, direction + ': source pixels have a positive uniform view scale');
    near(scale * VERTICAL_WALK_FIXTURE.medianBodyHeight[direction], 77,
      direction + ': independently measured body height renders at the target size', 1e-6);
  }
  const regions = new Set();
  for (const [index, pose] of VERTICAL_WALK_ART.frames.entries()) {
    const label = `vertical pose=${index}`, { rect, origin, hand, gloveHalf } = pose;
    assert.equal(rect.length, 4); assert.ok(rect.every(Number.isInteger));
    const [x, y, w, h] = rect;
    assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height,
      label + ': complete positive source region stays in the delivered PNG');
    for (const [name, point] of [['boot', origin], ['palm', hand]]) {
      assert.equal(point.length, 2); assert.ok(point.every(Number.isFinite));
      assert.ok(point[0] >= x && point[0] <= x + w && point[1] >= y && point[1] <= y + h,
        label + ': absolute ' + name + ' registration is inside its body region');
    }
    assert.equal(gloveHalf.length, 2); assert.ok(gloveHalf.every((value) => Number.isFinite(value) && value > 0));
    assert.ok(hand[0] - gloveHalf[0] >= x && hand[1] - gloveHalf[1] >= y &&
      hand[0] + gloveHalf[0] <= x + w && hand[1] + gloveHalf[1] <= y + h,
      label + ': glove crop cannot sample a neighboring sprite');
    const sword = verticalCarryFixture(index, 'sword');
    assert.deepEqual(pose.swordHand, sword.hand, label + ': sword selects its independently annotated right-hand anchor');
    assert.deepEqual(pose.swordGloveHalf, sword.gloveHalf);
    assert.ok(sword.hand[0] - sword.gloveHalf[0] >= x && sword.hand[1] - sword.gloveHalf[1] >= y &&
      sword.hand[0] + sword.gloveHalf[0] <= x + w && sword.hand[1] + sword.gloveHalf[1] <= y + h,
      label + ': sword glove crop stays inside the source body');
    assert.equal(sword.hand[0] < origin[0], index < 8, label + ': anatomical right is screen-left front and screen-right back');
    regions.add(rect.join(','));
  }
  assert.equal(regions.size, 16, 'Both views contain eight distinct source regions');
});

test('sword-only carry selection preserves all other weapon hands and leaves shared artwork metadata unchanged', () => {
  const game = createGame(717), recorder = attachmentRecorder(), renderer = verticalWalkRenderer(game.state, .5, recorder);
  const registered = structuredClone(VERTICAL_WALK_ART.frames);
  for (let index = 0; index < 16; index++) {
    const animation = { state: 'walk', frame: (index < 8 ? 0 : 4) + Math.floor(index % 8 / 2),
      walkFrame: index % 8, facing: index < 8 ? Math.PI / 2 : -Math.PI / 2, flip: false };
    for (const weapon of ['hammer', 'sword', 'bow', 'sword', 'staff']) {
      const descriptor = renderer.heroBody(animation, weapon), fixture = verticalCarryFixture(index, weapon);
      assert.deepEqual(descriptor.art.hand, fixture.hand, weapon + ' selects its own walk palm at frame=' + index);
      assert.deepEqual(descriptor.art.gloveHalf, fixture.gloveHalf);
    }
  }
  for (let frame = 0; frame < 8; frame++) for (const weapon of Object.keys(ART_GRIPS)) {
    const animation = { state: frame === 0 || frame === 4 ? 'idle' : 'walk', frame,
      facing: frame < 4 ? Math.PI / 2 : -Math.PI / 2, flip: false };
    const vertical = renderer.verticalWalkSheet; renderer.verticalWalkSheet = null;
    const descriptor = renderer.heroBody(animation, weapon); renderer.verticalWalkSheet = vertical;
    assert.deepEqual(descriptor.hand, weapon === 'sword' ? SWORD_CARRY_FIXTURE.body[frame] : ART_PALMS.body[frame],
      weapon + ' selects its own original idle/fallback palm at frame=' + frame);
    if (weapon === 'sword') assert.deepEqual(descriptor.gloveHalf, SWORD_CARRY_FIXTURE.bodyGlove[frame < 4 ? 0 : 1]);
  }
  assert.deepEqual(VERTICAL_WALK_ART.frames, registered, 'Selecting a sword must not mutate shared palm/crop data');
});

for (const weapon of Object.keys(ART_GRIPS)) {
  test(weapon + ' stays in the drawn palm through every registered front/back walking pose', (t) => {
    const game = createGame(705), player = game.state.player, recorder = attachmentRecorder();
    player.weapon = weapon; player.focusTime = 0; player.invulnerable = 0;
    const sources = new Set(), phases = new Set(); let count = 0;
    for (const camera of [0, .5, 1]) for (const dpr of [1, 2]) for (const reduced of [false, true]) {
      const renderer = verticalWalkRenderer(game.state, camera, recorder, reduced);
      for (const back of [false, true]) for (const leftOfVertical of [false, true]) for (let phase = 0; phase < 8; phase++) {
        const index = phase + (back ? 8 : 0), fixture = verticalCarryFixture(index, weapon);
        const facing = (back ? -1 : 1) * (leftOfVertical ? Math.PI * 2 / 3 : Math.PI / 3);
        const animation = { state: 'walk', frame: (back ? 4 : 0) + Math.floor(phase / 2),
          walkFrame: phase, sideWalkFrame: (phase + 3) % 8, facing, moveFacing: facing,
          // Force an old caller's left flip to verify that body, weapon AND
          // foreground glove obey the unmirrored registered-view descriptor.
          flip: leftOfVertical, progress: 0, gaitPhase: phase / 8 * Math.PI * 2,
          bodyOffset: reduced ? { x: 0, y: 0 } : { x: 1.3, y: -.8 }, lean: reduced ? 0 : .035 };
        const label = `${weapon} ${back ? 'back' : 'front'} phase=${phase} camera=${camera} dpr=${dpr} reduced=${reduced} oldFlip=${animation.flip}`;
        recorder.reset(dpr); renderer.drawHero(player, animation);
        const [x, y, w, h] = fixture.rect, [ox, oy] = fixture.origin, [hx, hy] = fixture.hand;
        const bodies = recorder.calls.filter((call) => call.sheet === renderer.verticalWalkSheet &&
          call.sx === x && call.sy === y && call.sw === w && call.sh === h);
        assert.equal(bodies.length, 1, label + ': one complete independently measured body region');
        const body = bodies[0], weapons = recorder.calls.filter((call) => call.sheet === renderer.weapons);
        assert.equal(weapons.length, 1, label + ': one separately equipped weapon');
        const drawnWeapon = weapons[0], unit = VERTICAL_WALK_ART.pixelScale[back ? 'back' : 'front'] * renderer.scale;
        near(body.dx, (x - ox) * unit, label + ': trim x retains measured boots');
        near(body.dy, (y - oy) * unit + 4 * renderer.scale, label + ': trim y retains ground offset exactly once');
        near(body.dw, w * unit, label + ': image width uses uniform pixel scale');
        near(body.dh, h * unit, label + ': image height is not stretched to a square');
        const p = renderer.project(player.x, player.y), lean = animation.lean;
        const expected = [dpr * Math.cos(lean), dpr * Math.sin(lean), -dpr * Math.sin(lean), dpr * Math.cos(lean),
          dpr * (p.x + animation.bodyOffset.x * renderer.scale), dpr * (p.y + animation.bodyOffset.y * renderer.scale)];
        for (let i = 0; i < expected.length; i++) near(body.matrix[i], expected[i], label + ': registered anatomy stays unmirrored');
        const ground = transformPoint(expected, 0, 4 * renderer.scale), feet = pointInTexture(body, (ox - x) / w, (oy - y) / h);
        near(feet.x, ground.x, label + ': drawn boots keep ground x'); near(feet.y, ground.y, label + ': drawn boots keep ground y');
        const palm = pointInTexture(body, (hx - x) / w, (hy - y) / h), grip = pointInTexture(drawnWeapon, ...ART_GRIPS[weapon]);
        near(grip.x, palm.x, label + ': actual weapon grip remains at annotated palm x', 1e-7);
        near(grip.y, palm.y, label + ': actual weapon grip remains at annotated palm y', 1e-7);
        const overlays = recorder.calls.filter((call) => call.sheet === renderer.verticalWalkSheet && call !== body);
        if (back) {
          assert.equal(recorder.calls.length, 2); assert.equal(overlays.length, 0, label + ': back body supplies hand occlusion');
          assert.ok(recorder.calls.indexOf(drawnWeapon) < recorder.calls.indexOf(body), label + ': weapon draws behind back-facing body');
        } else {
          assert.equal(recorder.calls.length, 3); assert.equal(overlays.length, 1, label + ': original source glove closes over the handle');
          const glove = overlays[0], [halfW, halfH] = fixture.gloveHalf;
          assert.deepEqual([glove.sx, glove.sy, glove.sw, glove.sh], [hx - halfW, hy - halfH, halfW * 2, halfH * 2],
            label + ': glove uses the independently annotated source hand');
          assert.ok(recorder.calls.indexOf(body) < recorder.calls.indexOf(drawnWeapon) && recorder.calls.indexOf(drawnWeapon) < recorder.calls.indexOf(glove), label + ': body/weapon/glove order retained');
          const glovePalm = pointInTexture(glove, .5, .5);
          near(glovePalm.x, palm.x, label + ': glove remains on unmirrored body palm x', 1e-7);
          near(glovePalm.y, palm.y, label + ': glove remains on unmirrored body palm y', 1e-7);
          assert.ok(glove.sx >= x && glove.sy >= y && glove.sx + glove.sw <= x + w && glove.sy + glove.sh <= y + h,
            label + ': hand repaint stays inside its own body');
        }
        assert.equal(renderer.canvas.dataset.bodySource, back ? 'walk-back' : 'walk-front');
        assert.equal(renderer.canvas.dataset.walkFrame, String(phase), label + ': generic walk phase wins over the old side alias');
        recorder.assertBalanced(); sources.add(renderer.canvas.dataset.bodySource); phases.add(index); count++;
      }
    }
    assert.deepEqual([...sources].sort(), ['walk-back', 'walk-front']); assert.equal(phases.size, 16);
    t.diagnostic(count + ' registered walking poses checked against independent approximate artwork annotations');
  });
}

test('vertical walking preserves legacy fallback and gives idle, side walking, dodge and combat their existing priority', () => {
  const game = createGame(860), player = game.state.player, recorder = attachmentRecorder();
  player.focusTime = 0; player.invulnerable = 0;
  const renderer = verticalWalkRenderer(game.state, .5, recorder);
  for (const back of [false, true]) for (let phase = 0; phase < 8; phase++) {
    const animation = { state: 'walk', frame: (back ? 4 : 0) + Math.floor(phase / 2), walkFrame: phase,
      sideWalkFrame: phase, facing: back ? -Math.PI / 2 : Math.PI / 2, flip: false, bodyOffset: { x: .3, y: -.2 }, lean: .02 };
    const vertical = renderer.verticalWalkSheet; renderer.verticalWalkSheet = null;
    recorder.reset(); renderer.drawHero(player, animation);
    assertGripOnDrawnHand(renderer, recorder, player, animation, `missing vertical ${back ? 'back' : 'front'} phase=${phase}`);
    assert.equal(renderer.canvas.dataset.bodySource, 'body'); renderer.verticalWalkSheet = vertical;
  }
  for (const animation of [
    { state: 'idle', frame: 0, facing: Math.PI / 2, flip: false },
    { state: 'idle', frame: 4, facing: -Math.PI / 2, flip: false },
    { state: 'walk', frame: 8, sideWalkFrame: 5, walkFrame: 5, facing: 0, flip: false },
    { state: 'dodge', frame: 15, progress: .5, facing: Math.PI, flip: true },
  ]) {
    recorder.reset(); renderer.drawHero(player, animation);
    assertGripOnDrawnHand(renderer, recorder, player, animation, animation.state + ' bypasses vertical atlas');
    assert.ok(recorder.calls.every((call) => call.sheet !== renderer.verticalWalkSheet));
  }
  for (const weapon of Object.keys(ART_GRIPS)) for (const state of ['attack', 'guard']) {
    const animation = { state, frame: 0, combatWeapon: weapon, combatDirection: 'front', combatTier: 2,
      combatFrame: state === 'attack' ? 4 : 15, walkFrame: 6, sideWalkFrame: 6,
      facing: Math.PI / 2, flip: false, phase: state === 'attack' ? 'active' : 'guard', actionId: 928 };
    assertDirectionalFrame(renderer, recorder, player, animation, weapon + '-front', false, 1, weapon + ' combat outranks walking');
    assert.ok(recorder.calls.every((call) => call.sheet !== renderer.verticalWalkSheet));
  }
});

// Baked combat artwork contains both the adventurer and equipped weapon. Its
// contract differs from the separate-sprite fallback above: one complete region,
// no second weapon/glove image, and no material tint across the character.
test('trimmed combat metadata keeps sixteen complete regions and boot registrations inside every declared sheet', () => {
  assert.deepEqual(Object.keys(COMBAT_ART).sort(), Object.keys(ART_GRIPS).flatMap(weapon => [weapon, weapon + '-front', weapon + '-back']).sort());
  for (const [weapon, art] of Object.entries(COMBAT_ART)) {
    assert.ok(Number.isInteger(art.width) && art.width > 0, weapon + ': declared sheet width is positive');
    assert.ok(Number.isInteger(art.height) && art.height > 0, weapon + ': declared sheet height is positive');
    assert.ok(Number.isFinite(art.pixelScale) && art.pixelScale > 0, weapon + ': source pixels have a positive uniform scale');
    assert.equal(art.frames.length, 16, weapon + ': all painted poses have metadata');
    const regions = new Set();
    for (const [frame, { rect, origin }] of art.frames.entries()) {
      const label = `${weapon} frame=${frame}`;
      assert.equal(rect.length, 4, label + ': rectangle has x/y/width/height');
      assert.ok(rect.every(Number.isInteger), label + ': source bounds use complete pixels');
      const [x, y, width, height] = rect;
      assert.ok(x >= 0 && y >= 0 && width > 0 && height > 0, label + ': region is positive');
      assert.ok(x + width <= art.width && y + height <= art.height, label + ': region stays inside the declared sheet');
      assert.equal(origin.length, 2); assert.ok(origin.every(Number.isFinite), label + ': registration is finite');
      assert.ok(origin[0] >= x && origin[0] <= x + width && origin[1] >= y && origin[1] <= y + height,
        label + ': measured boot origin stays inside the complete sprite region');
      regions.add(rect.join(','));
    }
    assert.equal(regions.size, 16, weapon + ': every frame selects its own painted region');
  }
});

function directionalCombatRenderer(state, camera, recorder) {
  const renderer = cameraFor(state, camera);
  Object.assign(renderer, { ctx: recorder.ctx, canvas: { dataset: {} }, reducedMotion: false,
    combatSheets: Object.fromEntries(Object.entries(COMBAT_ART).map(([name, art]) => [name, {
      name, width: art.width, height: art.height,
    }])), animationSheet: { width: 1278, height: 1230 }, weapons: { width: 1254, height: 1254 } });
  return renderer;
}

function assertDirectionalFrame(renderer, recorder, player, animation, key, flip, dpr, label) {
  recorder.reset(dpr); renderer.drawHero(player, animation);
  assert.equal(recorder.calls.length, 1, label + ': one whole composite without a second weapon or glove');
  const draw = recorder.calls[0], art = COMBAT_ART[key];
  assert.equal(draw.sheet, renderer.combatSheets[key], label + ': correct directional source sheet');
  const { rect: [x, y, width, height], origin: [ox, oy] } = art.frames[animation.combatFrame];
  assert.deepEqual([draw.sx, draw.sy, draw.sw, draw.sh], [x, y, width, height], label + ': complete measured source region');
  const pixelScale = art.pixelScale * renderer.scale;
  near(draw.dx, (x - ox) * pixelScale, label + ': horizontal registration');
  near(draw.dy, (y - oy) * pixelScale + 4 * renderer.scale, label + ': vertical registration');
  near(draw.dw, width * pixelScale, label + ': native aspect width');
  near(draw.dh, height * pixelScale, label + ': native aspect height');
  const determinant = draw.matrix[0] * draw.matrix[3] - draw.matrix[1] * draw.matrix[2];
  assert.equal(determinant < 0, flip, label + ': frontal anatomy stays unmirrored while side anatomy follows its flip');
  const p = renderer.project(player.x, player.y), lean = animation.lean || 0, mirror = flip ? -1 : 1;
  const expected = [dpr * Math.cos(lean) * mirror, dpr * Math.sin(lean) * mirror,
    -dpr * Math.sin(lean), dpr * Math.cos(lean),
    dpr * (p.x + (animation.bodyOffset?.x || 0) * renderer.scale),
    dpr * (p.y + (animation.bodyOffset?.y || 0) * renderer.scale)];
  for (let i = 0; i < expected.length; i++) near(draw.matrix[i], expected[i], label + ': only shared pose transforms affect the full artwork');
  const feet = pointInTexture(draw, (ox - x) / width, (oy - y) / height), ground = transformPoint(expected, 0, 4 * renderer.scale);
  near(feet.x, ground.x, label + ': boots retain ground x'); near(feet.y, ground.y, label + ': boots retain ground y');
  assert.equal(draw.filter, 'none'); assert.equal(draw.composite, 'source-over');
  assert.equal(recorder.paints.length, animation.state === 'parry' ? (animation.parryReady ? 4 : 3) : 1,
    label + ': composite has its ground shadow and only parry adds a guard cue');
  assert.equal(renderer.canvas.dataset.bodySource, 'combat-' + key);
  assert.equal(renderer.canvas.dataset.combatFrame, String(animation.combatFrame));
  assert.equal(renderer.canvas.dataset.combatWeapon, animation.combatWeapon);
  assert.equal(renderer.canvas.dataset.comboStage, String(animation.comboStage || 0));
  assert.equal(renderer.canvas.dataset.finisher, String(!!animation.finisher));
  recorder.assertBalanced();
}

for (const [weaponIndex, weapon] of Object.keys(ART_GRIPS).entries()) {
  test(weapon + ' committed combat atlas draws all sixteen intact trimmed frames and retained guard without a duplicate weapon', (t) => {
    const game = createGame(918), player = game.state.player, recorder = attachmentRecorder();
    const weapons = Object.keys(ART_GRIPS);
    const combatSheets = Object.fromEntries(weapons.map((name) => [name, {
      name, width: COMBAT_ART[name].width, height: COMBAT_ART[name].height,
    }]));
    player.weapon = weapons[(weaponIndex + 1) % weapons.length];
    player.focusTime = 0; player.invulnerable = 0;
    const seenFrames = new Set(), seenPhases = new Set(), seenMaterials = new Set();
    let count = 0;
    for (const camera of [0, .5, 1]) for (const dpr of [1, 2]) for (const flip of [false, true]) for (const reducedMotion of [false, true]) {
      const renderer = cameraFor(game.state, camera, camera === .5 ? 390 : 1200, camera === .5 ? 750 : 900);
      Object.assign(renderer, { ctx: recorder.ctx, canvas: { dataset: {} }, reducedMotion, combatSheets,
        animationSheet: { width: 1278, height: 1230 }, sideWalkSheet: { width: 1774, height: 887 },
        sideIdle: { width: 1280, height: 1280 }, weapons: { width: 1254, height: 1254 } });
      for (const [state, frames] of [['attack', Array.from({ length: 16 }, (_, frame) => frame)], ['guard', [15]]]) {
        for (const frame of frames) {
          const tier = frame % 5 + 1;
          player.weaponTier = tier % 5 + 1;
          const phase = state === 'guard' ? 'guard' : frame < 4 ? 'windup' : frame < 8 ? 'active' : 'recovery';
          // Include up/down-facing guard and recovery so the ordinary behind-body
          // weapon depth path cannot accidentally repaint a baked weapon.
          const worldFacing = (flip ? Math.PI : 0) + (frame % 4 === 1 ? Math.PI / 2 : frame % 4 === 3 ? -Math.PI / 2 : 0);
          const facing = renderer.screenAngle(worldFacing);
          const animation = { state, frame: 13, combatFrame: frame, combatWeapon: weapon, combatTier: tier,
            phase, actionId: 172, facing, attackFacing: facing, attackWorldFacing: worldFacing,
            moveFacing: facing + Math.PI / 2, flip, progress: frame / 16, phaseProgress: .4,
            contactProgress: phase === 'windup' ? 0 : phase === 'active' ? .4 : 1,
            bodyOffset: reducedMotion ? { x: 0, y: 0 } : { x: 2.3, y: -1.7 }, lean: reducedMotion ? 0 : .075,
            combo: 3, swingDirection: -1 };
          const label = `${weapon} ${state} cell=${frame} camera=${camera} dpr=${dpr} flip=${flip} tier=${tier} reduced=${reducedMotion}`;
          recorder.reset(dpr); renderer.drawHero(player, animation);
          assert.equal(recorder.calls.length, 1, label + ': one composite draw, without an external weapon or glove patch');
          const body = recorder.calls[0], sheet = combatSheets[weapon], art = COMBAT_ART[weapon];
          assert.equal(body.sheet, sheet, label + ': committed weapon selects the atlas despite a different equipped weapon');
          const { rect: [x, y, width, height], origin: [ox, oy] } = art.frames[frame];
          near(body.sx, x, label + ': source uses the measured region x');
          near(body.sy, y, label + ': source uses the measured region y');
          near(body.sw, width, label + ': full painted region width');
          near(body.sh, height, label + ': full painted region height');
          assert.ok(body.sx >= 0 && body.sy >= 0 && body.sx + body.sw <= sheet.width && body.sy + body.sh <= sheet.height,
            label + ': source rectangle never bleeds into an adjacent pose');
          const pixelScale = art.pixelScale * renderer.scale;
          near(body.dw, width * pixelScale, label + ': source width uses the uniform artwork scale');
          near(body.dh, height * pixelScale, label + ': source height uses the same scale without distortion');
          near(body.dx, (x - ox) * pixelScale, label + ': trimmed region retains measured horizontal boot registration');
          near(body.dy, (y - oy) * pixelScale + 4 * renderer.scale, label + ': trimmed region retains measured ground registration');
          const projected = renderer.project(player.x, player.y), angle = animation.lean, mirror = flip ? -1 : 1;
          const expected = [dpr * Math.cos(angle) * mirror, dpr * Math.sin(angle) * mirror,
            -dpr * Math.sin(angle), dpr * Math.cos(angle),
            dpr * (projected.x + animation.bodyOffset.x * renderer.scale),
            dpr * (projected.y + animation.bodyOffset.y * renderer.scale)];
          for (let i = 0; i < expected.length; i++) near(body.matrix[i], expected[i], label + ': only the shared body transform is applied');
          const feet = pointInTexture(body, (ox - x) / width, (oy - y) / height);
          const ground = transformPoint(expected, 0, 4 * renderer.scale);
          near(feet.x, ground.x, label + ': mirroring and lean preserve the measured grounded foot x');
          near(feet.y, ground.y, label + ': mirroring and lean preserve the measured grounded foot y');
          assert.equal(body.filter, 'none', label + ': material upgrades do not filter the whole painted character');
          assert.equal(body.composite, 'source-over', label + ': artwork retains normal compositing');
          assert.equal(body.alpha, 1, label + ': ordinary combat remains fully visible');
          assert.equal(recorder.paints.length, 1, label + ': only the grounded shadow is painted; no material overlay');
          assert.ok(recorder.paints.every((paint) => paint.filter === 'none' && paint.composite === 'source-over'), label + ': no tint pass changes the baked weapon or body');
          assert.equal(renderer.canvas.dataset.bodySource, 'combat-' + weapon, label + ': source telemetry identifies the actual composite');
          assert.equal(renderer.canvas.dataset.combatFrame, String(frame), label + ': frame telemetry matches the drawn cell');
          assert.equal(renderer.canvas.dataset.combatWeapon, weapon, label + ': telemetry reports committed gear');
          assert.equal(renderer.canvas.dataset.combatPhase, phase, label + ': phase telemetry matches the action');
          recorder.assertBalanced();
          seenFrames.add(frame); seenPhases.add(phase); seenMaterials.add(tier); count++;
        }
      }
    }
    assert.equal(seenFrames.size, 16); assert.equal(seenMaterials.size, 5);
    assert.deepEqual([...seenPhases].sort(), ['active', 'guard', 'recovery', 'windup']);
    t.diagnostic(count + ' committed composite poses checked; fallback attachment coverage remains separate');
  });
}

for (const [weaponIndex, weapon] of Object.keys(ART_GRIPS).entries()) {
test(`${weapon} front and back retain sixteen complete poses without mirroring across the vertical sector`, (t) => {
  const game = createGame(716), player = game.state.player, recorder = attachmentRecorder();
  player.weapon = Object.keys(ART_GRIPS)[(weaponIndex + 1) % 4]; player.weaponTier = 5; player.focusTime = 0; player.invulnerable = 0;
  const directions = [
    { facing: 0, direction: 'side', key: weapon },
    { facing: Math.PI, direction: 'side', key: weapon },
    { facing: Math.PI / 3, direction: 'front', key: weapon + '-front' },
    { facing: Math.PI * 2 / 3, direction: 'front', key: weapon + '-front' },
    { facing: -Math.PI / 3, direction: 'back', key: weapon + '-back' },
    { facing: -Math.PI * 2 / 3, direction: 'back', key: weapon + '-back' },
  ];
  let count = 0;
  for (const camera of [0, .5, 1]) for (const dpr of [1, 2]) {
    const renderer = directionalCombatRenderer(game.state, camera, recorder);
    for (const { facing, direction, key } of directions) {
      for (const [state, frames] of [['attack', Array.from({ length: 16 }, (_, frame) => frame)], ['guard', [15]]]) {
        for (const combatFrame of frames) {
          // Odd frames use the real animator field; even frames exercise the
          // renderer's orientation fallback for legacy callers.
          const animation = { state, frame: 13, combatFrame, combatWeapon: weapon, combatTier: 2,
            ...(combatFrame % 2 ? { combatDirection: direction } : {}),
            facing, attackFacing: facing, attackWorldFacing: 0, flip: Math.cos(facing) < 0,
            phase: state === 'guard' ? 'guard' : combatFrame < 4 ? 'windup' : combatFrame < 8 ? 'active' : 'recovery',
            actionId: 313, bodyOffset: { x: 1.1, y: -.7 }, lean: .05 };
          assertDirectionalFrame(renderer, recorder, player, animation, key,
            direction === 'side' && animation.flip, dpr, `${key} ${state} frame=${combatFrame} camera=${camera} facing=${facing}`);
          count++;
        }
      }
    }
  }
  t.diagnostic(count + ' side/front/back poses preserve registration, complete source art and handedness');
});

}

test('missing directional views fall back to each weapon side sheet and preserve its supplied flip', () => {
  const game = createGame(885), player = game.state.player, recorder = attachmentRecorder();
  player.focusTime = 0; player.invulnerable = 0;
  for (const direction of ['front', 'back']) for (const weapon of ['sword', 'hammer', 'bow', 'staff']) {
    const renderer = directionalCombatRenderer(game.state, 1, recorder);
    delete renderer.combatSheets[weapon + '-' + direction];
    for (const state of ['attack', 'guard']) {
      const animation = { state, frame: 13, combatFrame: state === 'attack' ? 4 : 15,
        combatWeapon: weapon, combatTier: 3, combatDirection: direction,
        facing: (direction === 'front' ? 1 : -1) * Math.PI * 2 / 3, flip: true,
        phase: state === 'attack' ? 'active' : 'guard', actionId: 424,
        bodyOffset: { x: -.8, y: .4 }, lean: -.025 };
      assertDirectionalFrame(renderer, recorder, player, animation, weapon, true, 2,
        `${weapon} ${state} missing=${direction}`);
    }
  }
});

for (const [weaponIndex, weapon] of Object.keys(ART_GRIPS).entries()) {
test(`${weapon} committed world aim selects projected views through camera changes and new movement/pointer aim`, () => {
  const rays = [
    { world: 0, expected: ['sword', 'sword', 'sword'], flips: [false, false, false] },
    { world: Math.PI, expected: ['sword', 'sword', 'sword'], flips: [true, true, true] },
    { world: Math.PI / 2, expected: ['sword-front', 'sword-front', 'sword-front'], flips: [false, false, false] },
    { world: -Math.PI / 2, expected: ['sword-back', 'sword-back', 'sword-back'], flips: [false, false, false] },
    // These diagonals cross an art sector only when the camera becomes angled.
    { world: Math.PI / 4, expected: ['sword', 'sword', 'sword-front'], flips: [false, false, false] },
    { world: -Math.PI * 3 / 4, expected: ['sword', 'sword', 'sword-back'], flips: [true, true, false] },
  ];
  for (const ray of rays) {
    const game = createGame(920), recorder = attachmentRecorder(), animator = new HeroAnimator();
    game.startRun(); clearArena(game);
    const player = game.state.player; player.weapon = weapon; player.facing = ray.world;
    assert.equal(game.attack(), true, 'A real engine action is committed');
    const action = player.attackAction, id = action.id, start = { x: player.x, y: player.y };
    animator.update(player, .016);
    game.switchWeapon(Object.keys(ART_GRIPS)[(weaponIndex + 1) % 4]);
    const activeEnd = action.contactTime + action.activeTime;
    const samples = [
      { elapsed: action.contactTime * .5, frame: 2, phase: 'windup' },
      { elapsed: action.contactTime, frame: 4, phase: 'active' },
      { elapsed: action.contactTime + action.activeTime * .6, frame: 6, phase: 'active' },
      { elapsed: activeEnd + (action.duration - activeEnd) * .95, frame: 15, phase: 'recovery' },
    ];
    for (const sample of samples) {
      // Long hammer recovery crosses the engine's bounded update size.
      while (sample.elapsed - action.elapsed > 1e-9) {
        game.update(Math.min(.1, sample.elapsed - action.elapsed), { moveX: -.6, moveY: .8,
          aimX: player.x - Math.cos(ray.world) * 500, aimY: player.y - Math.sin(ray.world) * 500 });
      }
      assert.equal(player.attackAction, action, 'Movement and pointer input retain the accepted action');
      near(action.angle, ray.world, 'World aim remains committed');
      assert.ok(Math.abs(Math.atan2(Math.sin(player.facing - ray.world), Math.cos(player.facing - ray.world))) > 3,
        'The new pointer input actually faces away from the committed strike');
      for (const [index, camera] of [0, .5, 1].entries()) {
        const renderer = directionalCombatRenderer(game.state, camera, recorder);
        const animation = animator.update(player, .016, { projectFacing: (angle) => renderer.screenAngle(angle) });
        assert.equal(animation.actionId, id, 'Camera projection preserves action identity');
        near(animation.attackWorldFacing, ray.world, 'Animator retains the committed world ray');
        near(animation.facing, renderer.screenAngle(ray.world), 'Body faces the projected committed ray');
        assert.equal(animation.combatFrame, sample.frame, 'Camera changes do not advance the engine pose');
        assert.equal(animation.phase, sample.phase);
        assertDirectionalFrame(renderer, recorder, player, animation, ray.expected[index].replace('sword', weapon), ray.flips[index], 1,
          `world=${ray.world} phase=${sample.phase} camera=${camera}`);
      }
    }
    assert.ok(Math.hypot(player.x - start.x, player.y - start.y) > 1, 'The strike is tested during real movement');
  }
});

}

test('completed stationary guards reproject through camera changes for every weapon without restarting their action', () => {
  for (const weapon of Object.keys(ART_GRIPS)) {
    const game = createGame(502), recorder = attachmentRecorder(), animator = new HeroAnimator();
    game.startRun(); clearArena(game);
    const player = game.state.player, worldFacing = .9;
    player.weapon = weapon; player.facing = worldFacing;
    const renderer = directionalCombatRenderer(game.state, 0, recorder);
    const projectFacing = (angle) => renderer.screenAngle(angle);
    assert.equal(game.attack(), true, weapon + ': a real engine action starts');
    const action = player.attackAction, id = action.id;
    animator.update(player, .016, { projectFacing });
    // Observe the real engine action near completion, including slow hammer
    // recovery, without relying on an update larger than the engine permits.
    let remaining = action.duration - .005;
    while (remaining > 1e-9) {
      const dt = Math.min(.1, remaining);
      game.update(dt); animator.update(player, dt, { projectFacing }); remaining -= dt;
    }
    assert.equal(player.attackAction, action, weapon + ': near-completion recovery remains active');
    assert.equal(animator.current.phase, 'recovery');
    game.update(.01);
    assert.equal(player.attackAction, null, weapon + ': the engine actually completes the strike');
    near(action.elapsed, action.duration, weapon + ': completion reaches the original duration');
    player.facing = worldFacing - Math.PI;
    const finishedTiming = { id: action.id, elapsed: action.elapsed, duration: action.duration };
    let previousGuardTime = Infinity;
    for (const [index, camera] of [0, 1, 0].entries()) {
      renderer.angle = camera; renderer.transform(game.state);
      const animation = animator.update(player, index === 0 ? .01 : .016, { projectFacing });
      assert.equal(animation.state, 'guard', weapon + ': completion settles into retained guard');
      assert.equal(animation.phase, 'guard'); assert.equal(animation.combatFrame, 15);
      assert.equal(animation.actionId, id, weapon + ': camera changes retain the completed action identity');
      assert.equal(animation.combatWeapon, weapon);
      near(animation.attackWorldFacing, worldFacing, weapon + ': later player facing does not redirect guard');
      near(animation.facing, renderer.screenAngle(worldFacing), weapon + ': guard uses the current camera projection');
      assert.equal(animation.progress, 1, weapon + ': the pose remains complete instead of restarting windup');
      assert.equal(animation.combatDirection, camera ? 'front' : 'side');
      assert.equal(player.attackAction, null, weapon + ': rendering cannot resurrect simulation combat');
      assert.deepEqual({ id: action.id, elapsed: action.elapsed, duration: action.duration }, finishedTiming,
        weapon + ': camera changes do not reset the completed engine timeline');
      assert.ok(animator.guardRemaining < previousGuardTime, weapon + ': changing view consumes rather than resets guard time');
      previousGuardTime = animator.guardRemaining;
      assertDirectionalFrame(renderer, recorder, player, animation, weapon + (camera ? '-front' : ''), false, 1,
        `${weapon} completed guard camera=${camera} observation=${index}`);
    }
  }
});

test('each selected weapon keeps its annotated carry before attack and after actual retained guard', (t) => {
  let count = 0;
  for (const weapon of Object.keys(ART_GRIPS)) for (const back of [false, true]) for (const camera of [0, .5, 1]) for (const dpr of [1, 2]) {
    const game = createGame(603), recorder = attachmentRecorder(), animator = new HeroAnimator();
    game.startRun(); clearArena(game);
    const player = game.state.player, facing = back ? -Math.PI / 2 : Math.PI / 2;
    player.weapon = weapon; player.facing = facing;
    const renderer = verticalWalkRenderer(game.state, camera, recorder), projectFacing = (angle) => renderer.screenAngle(angle);
    const checkCarry = (animation, expectedSource, label) => {
      label = `${weapon} ${back ? 'back' : 'front'} camera=${camera} dpr=${dpr} ${label}`;
      recorder.reset(dpr); renderer.drawHero(player, animation);
      assert.equal(renderer.canvas.dataset.bodySource, expectedSource, label + ': actual selected carry source');
      let sheet, rect, hand;
      if (animation.state === 'walk') {
        const fixture = verticalCarryFixture(animation.walkFrame + (back ? 8 : 0), weapon);
        sheet = renderer.verticalWalkSheet; rect = fixture.rect; hand = fixture.hand;
      } else {
        const cw = renderer.animationSheet.width / 4, ch = renderer.animationSheet.height / 4, frame = animation.frame;
        sheet = renderer.animationSheet; rect = [frame % 4 * cw, Math.floor(frame / 4) * ch, cw, ch];
        const palm = weapon === 'sword' ? SWORD_CARRY_FIXTURE.body[frame] : ART_PALMS.body[frame];
        hand = [rect[0] + palm[0] * cw, rect[1] + palm[1] * ch];
      }
      const body = recorder.calls.find((draw) => draw.sheet === sheet &&
        [draw.sx, draw.sy, draw.sw, draw.sh].every((value, index) => value === rect[index]));
      assert.ok(body, label + ': the full expected body region is drawn');
      const weapons = recorder.calls.filter((draw) => draw.sheet === renderer.weapons);
      assert.equal(weapons.length, 1, label + ': carry uses one selected weapon');
      const palm = pointInTexture(body, (hand[0] - rect[0]) / rect[2], (hand[1] - rect[1]) / rect[3]);
      const grip = pointInTexture(weapons[0], ...ART_GRIPS[weapon]);
      near(grip.x, palm.x, label + ': drawn handle follows the independent carry palm x', 1e-7);
      near(grip.y, palm.y, label + ': drawn handle follows the independent carry palm y', 1e-7);
      assert.equal(grip.x < body.matrix[4], (weapon === 'sword') !== back, label + ': carry retains its selected anatomical hand');
      if (back) {
        assert.equal(recorder.calls.length, 2, label + ': back cape occludes the estimated grip');
        assert.ok(recorder.calls.indexOf(weapons[0]) < recorder.calls.indexOf(body));
      } else {
        assert.equal(recorder.calls.length, 3, label + ': front fingers close over the handle');
        assert.ok(recorder.calls.indexOf(body) < recorder.calls.indexOf(weapons[0]));
        assert.equal(recorder.calls.at(-1).sheet, sheet);
      }
      if (weapon === 'bow') assertBowSilhouette(renderer, recorder, animation, label);
      if (weapon === 'hammer') assertHammerSilhouette(renderer, recorder, animation, label);
      recorder.assertBalanced();
    };
    animator.update(player, .016, { projectFacing });
    game.update(.05, { moveY: back ? -1 : 1 });
    checkCarry(animator.update(player, .05, { projectFacing }), back ? 'walk-back' : 'walk-front', 'before attack walking');
    game.update(.016);
    checkCarry(animator.update(player, .016, { projectFacing }), 'body', 'before attack stable idle');
    assert.equal(game.attack(), true);
    const action = player.attackAction;
    const windup = animator.update(player, .016, { projectFacing });
    assert.equal(windup.combatFrame, 0);
    assertDirectionalFrame(renderer, recorder, player, windup, weapon + (back ? '-back' : '-front'), false, dpr, 'actual ' + weapon + ' windup');
    let remaining = action.duration - .005;
    while (remaining > 1e-9) {
      const dt = Math.min(.1, remaining); game.update(dt); animator.update(player, dt, { projectFacing }); remaining -= dt;
    }
    game.update(.01);
    let pose = animator.update(player, .01, { projectFacing });
    assert.equal(pose.state, 'guard'); assert.equal(pose.combatFrame, 15); assert.equal(pose.actionId, action.id);
    assertDirectionalFrame(renderer, recorder, player, pose, weapon + (back ? '-back' : '-front'), false, dpr, 'actual ' + weapon + ' guard');
    player.facing = facing + Math.PI;
    for (let step = 0; step < 5 && pose.state === 'guard'; step++) {
      game.update(.1); pose = animator.update(player, .1, { projectFacing });
    }
    assert.equal(player.attackAction, null); assert.equal(pose.state, 'idle');
    checkCarry(pose, 'body', 'after retained guard stable idle');
    count++;
  }
  t.diagnostic(count + ' real engine carry-to-combat-to-carry transitions checked across four families');
});

test('carry and committed-combat rendering leave current RPG expedition saves unchanged and restorable', () => {
  const game = createGame(607), recorder = attachmentRecorder(); game.startRun();
  const player = game.state.player;
  for (const weapon of Object.keys(ART_GRIPS)) {
    game.switchWeapon(weapon);
    const animator = new HeroAnimator();
    animator.update(player, .016);
    game.update(.05, { moveY: -1 });
    for (const phase of ['walk', 'idle', 'attack']) {
      if (phase === 'idle') game.update(.016);
      if (phase === 'attack') assert.equal(game.attack(-Math.PI / 2), true);
      const record = JSON.parse(JSON.stringify(game.exportSave()));
      assert.equal(record.version, 2, 'Rendering uses the current RPG engine record without adding presentation state');
      for (const camera of [0, .5, 1]) for (const dpr of [1, 2]) {
        const renderer = verticalWalkRenderer(game.state, camera, recorder);
        const pose = animator.update(player, .016, { projectFacing: (angle) => renderer.screenAngle(angle) });
        recorder.reset(dpr); renderer.drawHero(player, pose); recorder.assertBalanced();
        assert.deepEqual(game.exportSave(), record, `${weapon} ${phase}: rendering cannot mutate saved engine state or private cursors`);
      }
      const restored = createGame(1);
      assert.equal(restored.restoreSave(record), true, 'The unchanged current record still restores');
      assert.deepEqual(restored.exportSave(), record);
    }
    // Finish each real strike before selecting another family; no fabricated
    // engine action or save fields are needed for this compatibility check.
    for (let step = 0; step < 30 && player.attackAction; step++) game.update(.1);
    assert.equal(player.attackAction, null);
  }
});

test('projectile trail and head share the committed release height and material in either camera', () => {
  const game = createGame(214), player = game.state.player, recorder = attachmentRecorder();
  player.weaponTier = 1;
  const releases = [
    { label: 'bow hand', kind: 'arrow', lift: 36, expectedLift: 36 },
    { label: 'staff hand', kind: 'orb', lift: 40, expectedLift: 40 },
    { label: 'legacy default', kind: 'orb', expectedLift: 12 },
    { label: 'invalid height default', kind: 'arrow', lift: NaN, expectedLift: 12 },
    { label: 'explicit ground height', kind: 'orb', lift: 0, expectedLift: 0 },
  ];
  for (const camera of [0, .5, 1]) for (const dpr of [1, 2]) for (const release of releases) {
    const renderer = cameraFor(game.state, camera);
    renderer.ctx = recorder.ctx;
    const projectile = { owner: 'player', x: 620, y: 465, vx: 310, vy: -175, tier: 4,
      kind: release.kind, ...(Object.hasOwn(release, 'lift') ? { lift: release.lift } : {}) };
    const label = `${release.label} camera=${camera} dpr=${dpr}`;
    const head = renderer.project(projectile.x, projectile.y);
    const tail = renderer.project(projectile.x - projectile.vx * .04, projectile.y - projectile.vy * .04);
    recorder.reset(dpr); renderer.drawProjectile(projectile, player);
    const [trail, ...headPaints] = recorder.paints;
    assert.equal(trail.type, 'stroke', label + ': trajectory is stroked first');
    assert.equal(trail.path.length, 2, label + ': trajectory has one tail and head');
    const [drawnTail, drawnHead] = trail.path;
    near(drawnTail.x, tail.x * dpr, label + ': tail uses projected flight position');
    near(drawnHead.x, head.x * dpr, label + ': head uses projected flight position');
    near(tail.y * dpr - drawnTail.y, release.expectedLift * renderer.scale * dpr, label + ': tail receives the release height');
    near(head.y * dpr - drawnHead.y, release.expectedLift * renderer.scale * dpr, label + ': head receives the same release height');
    assert.ok(headPaints.length > 0, label + ': projectile has a visible head');
    if (release.kind === 'arrow') {
      assert.equal(headPaints.length, 1, label + ': arrow has one head outline');
      near(headPaints[0].matrix[4], drawnHead.x, label + ': arrowhead pivots at the lifted trail head x');
      near(headPaints[0].matrix[5], drawnHead.y, label + ': arrowhead pivots at the lifted trail head y');
      const delta = { x: drawnHead.x - drawnTail.x, y: drawnHead.y - drawnTail.y };
      const magnitude = Math.hypot(delta.x, delta.y);
      near(headPaints[0].matrix[0] / dpr, delta.x / magnitude, label + ': arrowhead follows the actual projected flight direction x');
      near(headPaints[0].matrix[1] / dpr, delta.y / magnitude, label + ': arrowhead follows the actual projected flight direction y');
    } else {
      assert.equal(headPaints.length, 2, label + ': orb has a solid head and halo');
      for (const paint of headPaints) {
        assert.equal(paint.path.length, 1, label + ': head paint has one circular center');
        assert.equal(paint.path[0].type, 'arc');
        near(paint.path[0].x, drawnHead.x, label + ': orb and halo share the trail head x');
        near(paint.path[0].y, drawnHead.y, label + ': orb and halo share the trail head y');
      }
      near(headPaints[0].alpha, 1, label + ': orb is visible');
      near(headPaints[1].alpha, .2, label + ': halo stays translucent');
    }
    assert.ok(recorder.paints.every((paint) => paint.color === TIERS[3].color), label + ': projectile keeps its release material after equipped tier changes');
    assert.notEqual(TIERS[3].color, TIERS[player.weaponTier - 1].color, label + ': material fixture distinguishes released and current gear');
    assert.equal(recorder.calls.length, 0, label + ': projectile geometry does not repaint a hero atlas');
    recorder.assertBalanced();
  }
});

function assertParrySector(renderer, paint, player, worldFacing, radius, dpr, label) {
  const arc = paint.path[0], anchor = renderer.project(player.x, player.y);
  assert.equal(arc.type, 'arc'); near(arc.radius, radius, label + ': radius is measured in world units');
  near(arc.start, worldFacing - 1.15, label + ': first edge matches the independently specified combat cone');
  near(arc.end, worldFacing + 1.15, label + ': second edge matches the independently specified combat cone');
  near(arc.x, anchor.x * dpr, label + ': cue shares the player horizontal anchor');
  near(arc.y, (anchor.y - 26 * renderer.scale) * dpr, label + ': cue retains body height');
  for (const angle of [worldFacing - 1.15, worldFacing, worldFacing + 1.15]) {
    const actual = transformPoint(paint.matrix, Math.cos(angle) * radius, Math.sin(angle) * radius);
    const expected = renderer.project(player.x + Math.cos(angle) * radius, player.y + Math.sin(angle) * radius);
    near(actual.x, expected.x * dpr, label + ': arc point uses the actual world-camera projection x');
    near(actual.y, (expected.y - 26 * renderer.scale) * dpr, label + ': arc point uses the actual world-camera projection y');
  }
}

test('real parries draw one latched guard15 composite and projected ready/recovery cues across views and reduced motion', () => {
  for (const weapon of Object.keys(ART_GRIPS)) for (const worldFacing of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
    const game = createGame(811), animator = new HeroAnimator(), recorder = attachmentRecorder();
    game.startRun(); clearArena(game);
    const player = game.state.player;
    player.weapon = weapon; player.weaponTier = 3; player.facing = worldFacing;
    assert.equal(game.parry(), true);
    player.weapon = weapon === 'sword' ? 'staff' : 'sword'; player.weaponTier = 5; player.facing = worldFacing + Math.PI;
    for (const ready of [true, false]) {
      if (!ready) game.update(.201);
      for (const camera of [0, .5, 1]) for (const dpr of [1, 2]) for (const reducedMotion of [false, true]) {
        const renderer = directionalCombatRenderer(game.state, camera, recorder);
        renderer.reducedMotion = reducedMotion;
        const facing = renderer.screenAngle(worldFacing), horizontal = Math.abs(Math.cos(facing)) > .55;
        const direction = horizontal ? 'side' : Math.sin(facing) >= 0 ? 'front' : 'back';
        const key = weapon + (horizontal ? '' : '-' + direction), flip = horizontal && Math.cos(facing) < 0;
        const pose = animator.update(player, .016, { projectFacing: angle => renderer.screenAngle(angle), reducedMotion });
        assert.equal(pose.state, 'parry'); assert.equal(pose.combatTier, 3); assert.equal(pose.parryReady, ready);
        assertDirectionalFrame(renderer, recorder, player, pose, key, flip, dpr, `${weapon} parry ${direction} ready=${ready}`);
        assert.ok(recorder.calls.every(draw => draw.sheet !== renderer.weapons), 'No duplicate weapon or glove is composited');
        const cue = recorder.paints[2];
        assertParrySector(renderer, cue, player, worldFacing, 32, dpr, 'Primary guard cue');
        if (ready) assertParrySector(renderer, recorder.paints[3], player, worldFacing, 28, dpr, 'Ready inner cue');
        assert.equal(cue.color, ready ? '#b8f2e0' : '#889f9b');
        near(cue.lineWidth, ready ? 3 : 2, 'Ready stance carries stronger visual weight before camera scaling');
        assert.equal(renderer.canvas.dataset.parryReady, String(ready));
        recorder.assertBalanced();
      }
    }
  }
});

test('paused parry sectors retain their world boundaries through camera changes and agree with real inside/outside contacts', (t) => {
  let count = 0;
  for (const worldFacing of [0, .72, Math.PI / 2, -Math.PI / 2, Math.PI - .04, -Math.PI + .04]) {
    for (const side of [-1, 1]) for (const offset of [1.14, 1.16]) {
      const game = createGame(815), animator = new HeroAnimator(), recorder = attachmentRecorder();
      game.startRun(); clearArena(game);
      const player = game.state.player;
      Object.assign(player, { facing: worldFacing, invulnerable: 0 });
      assert.equal(game.parry(), true);
      const guard = player.parryAction, pose = animator.update(player, .016);
      player.facing = worldFacing + Math.PI; // New aim cannot redirect an accepted guard.
      const before = game.exportSave(), frozen = structuredClone(pose);
      for (const camera of [0, .5, 1]) for (const dpr of [1, 2]) for (const reducedMotion of [false, true]) {
        const renderer = cameraFor(game.state, camera);
        Object.assign(renderer, { ctx: recorder.ctx, reducedMotion });
        const paused = animator.update(player, 0, { projectFacing: angle => renderer.screenAngle(angle), reducedMotion });
        assert.deepEqual(paused, frozen, 'Pause keeps the accepted animation and timing unchanged');
        recorder.reset(dpr); renderer.drawParryGuard(player, paused);
        const cues = recorder.paints.filter(paint => paint.path.length === 1 && paint.path[0].type === 'arc'
          && paint.path[0].end - paint.path[0].start < Math.PI * 2 - 1e-8);
        assert.equal(cues.length, 2, 'Ready guard draws outer and inner arcs with the same true boundaries');
        assertParrySector(renderer, cues[0], player, worldFacing, 32, dpr, 'Paused primary cone');
        assertParrySector(renderer, cues[1], player, worldFacing, 28, dpr, 'Paused inner cone');
        assert.deepEqual(game.exportSave(), before, 'Projecting the guard cannot consume time or change the save');
        recorder.assertBalanced(); count++;
      }
      const incoming = worldFacing + side * offset;
      game.state.enemies = [{ id: 42000, type: 'slime', x: player.x + Math.cos(incoming) * 20,
        y: player.y + Math.sin(incoming) * 20, r: 12, hp: 1000, maxHp: 1000,
        state: 'chase', awakeAt: 0, vx: 0, vy: 0, flash: 0, curlTime: 0, rollTime: 0,
        attackTimer: 1, actionTimer: 0, angle: incoming, hitIds: [] }];
      game.update(.0005);
      const accepted = offset < 1.15;
      assert.equal(player.hp === before.state.player.hp, accepted, 'The painted edge separates actual inside/outside contacts');
      assert.equal(player.parryAction === null, accepted, 'Only an inside contact completes the accepted guard');
      assert.equal(player.focusTime > 0, accepted, 'Only a contact inside the painted sector earns Focus');
      if (!accepted) assert.equal(player.parryAction, guard);
    }
  }
  t.diagnostic(count + ' paused projected sectors checked against 24 real edge-contact outcomes');
});

test('ranged finishers draw a material ring and burst without a melee slash, while melee retains its accent arc', () => {
  const game = createGame(618), recorder = attachmentRecorder();
  for (const weapon of Object.keys(ART_GRIPS)) for (const camera of [0, 1]) for (const reducedMotion of [false, true]) {
    const renderer = cameraFor(game.state, camera);
    Object.assign(renderer, { ctx: recorder.ctx, reducedMotion });
    const effect = { id: 81, type: 'combo', weapon, comboStage: 3, x: 620, y: 460, angle: .6, tier: 4, r: 70, ttl: .3, maxTtl: .45 };
    recorder.reset(2); renderer.drawEffect(effect);
    const arcs = recorder.paints.flatMap(paint => paint.path || []).filter(path => path.type === 'arc');
    const slashes = arcs.filter(arc => arc.end - arc.start < Math.PI * 2 - 1e-8);
    assert.equal(arcs.filter(arc => Math.abs(arc.end - arc.start - Math.PI * 2) < 1e-8).length, 1, 'Finisher retains its floor ring');
    const ranged = weapon === 'bow' || weapon === 'staff';
    assert.equal(slashes.length, ranged ? 0 : 2, 'Only melee weapons paint curved slash accents');
    assert.equal(recorder.paints.some(paint => paint.type === 'fillRect'), ranged, 'Ranged finishers use burst particles');
    assert.ok(recorder.paints.filter(paint => paint.type === 'stroke').every(paint => paint.color === TIERS[3].color));
    assert.equal(recorder.calls.length, 0, 'Effects never repaint or transform a weapon sprite');
    recorder.assertBalanced();
  }
});

test('stage2 and stage3 strengthen the authored melee trace without changing its direction or painted weapon', () => {
  const game = createGame(819), recorder = attachmentRecorder(), renderer = cameraFor(game.state, 1);
  Object.assign(renderer, { ctx: recorder.ctx, reducedMotion: false });
  const weights = [], paths = [];
  for (const comboStage of [1, 2, 3]) {
    recorder.reset();
    renderer.drawEffect({ type: 'slash', weapon: 'sword', comboStage, x: 580, y: 440, angle: .4, tier: 2, r: 85, ttl: .1, maxTtl: .2 });
    weights.push(recorder.paints[0].lineWidth); paths.push(recorder.paints[0].path);
    assert.equal(recorder.calls.length, 0); recorder.assertBalanced();
  }
  assert.ok(weights[0] < weights[1] && weights[1] < weights[2]);
  assert.deepEqual(paths[0], paths[1]); assert.deepEqual(paths[1], paths[2], 'Stage weight never fakes a reversed swing');
});

test('successful parry effects render a distinct projected spark fan and ring with balanced finite geometry', () => {
  const game = createGame(391), recorder = attachmentRecorder();
  for (const camera of [0, 1]) for (const reducedMotion of [false, true]) {
    const renderer = cameraFor(game.state, camera);
    Object.assign(renderer, { ctx: recorder.ctx, reducedMotion });
    const radii = [];
    for (const ttl of [.3, .1]) {
      recorder.reset(2);
      renderer.drawEffect({ type: 'parry', x: 550, y: 460, angle: -.6, r: 45, ttl, maxTtl: .35 });
      assert.equal(recorder.paints.length, 2, 'A success has one floor ring and one spark fan');
      const [ring, fan] = recorder.paints;
      assert.equal(ring.path[0].type, 'arc'); radii.push(ring.path[0].radius);
      assert.equal(fan.path.length, 10, 'Five paired lines form a directional deflection fan');
      assert.ok(fan.path.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)));
      near(fan.matrix[0] / 2, Math.cos(renderer.screenAngle(-.6)), 'Spark fan keeps projected latched direction x');
      near(fan.matrix[1] / 2, Math.sin(renderer.screenAngle(-.6)), 'Spark fan keeps projected latched direction y');
      assert.equal(ring.color, '#b9fff2'); assert.equal(fan.color, '#b9fff2');
      assert.equal(recorder.calls.length, 0); recorder.assertBalanced();
    }
    if (reducedMotion) near(radii[0], radii[1], 'Reduced motion preserves a static success ring');
    else assert.ok(radii[1] > radii[0], 'Ordinary success ring expands as it fades');
  }
});

test('static cyan stagger dots follow the real counter-opening lifecycle and never mark chase, rolling shells or wardens', () => {
  const game = createGame(912), recorder = attachmentRecorder(); game.startRun(); clearArena(game);
  const state = game.state, player = state.player;
  player.facing = 0; player.invulnerable = 0;
  const creature = { id: 41000, type: 'slime', x: player.x + 20, y: player.y, r: 12, hp: 100, maxHp: 100,
    state: 'chase', vx: 0, vy: 0, flash: 0, awakeAt: 0, curlTime: 0, rollTime: 0, hitIds: [] };
  state.enemies = [creature];
  assert.equal(game.parry(), true); game.update(.0005);
  assert.equal(creature.state, 'staggered');
  const draw = (kind, value, camera, width, height, reducedMotion, dpr, time) => {
    const renderer = cameraFor(state, camera, width, height);
    Object.assign(renderer, { ctx: recorder.ctx, atlas: { width: 1024, height: 1024 }, reducedMotion, time });
    recorder.reset(dpr); renderer.drawObject({ kind, value }, state, { state: 'idle' });
    const dots = recorder.paints.filter(paint => paint.type === 'fill' && paint.color === '#b9fff2');
    for (const dot of dots) {
      assert.equal(dot.path.length, 1); const circle = dot.path[0];
      assert.equal(circle.type, 'arc');
      assert.ok([circle.x, circle.y, circle.radius, ...dot.matrix].every(Number.isFinite));
      assert.ok(circle.radius >= 1.87, 'Dots retain a readable minimum radius at mobile zoom');
      assert.ok(circle.y < renderer.project(value.x, value.y).y * dpr, 'The opening cue stays above the creature');
    }
    recorder.assertBalanced();
    return dots.map(dot => dot.path);
  };
  for (const dt of [0, .2, .2, .24]) {
    game.update(dt); assert.equal(creature.state, 'staggered');
    for (const camera of [0, 1]) for (const [width, height] of [[960, 640], [390, 750], [844, 330]]) for (const dpr of [1, 2]) {
      const normal = draw('enemy', creature, camera, width, height, false, dpr, 0);
      const quiet = draw('enemy', creature, camera, width, height, true, dpr, 99);
      assert.equal(normal.length, 3); assert.deepEqual(quiet, normal, 'Motion preferences and elapsed render time cannot spin or jitter the cue');
      assert.ok(normal[0][0].x < normal[1][0].x && normal[1][0].x < normal[2][0].x);
    }
  }
  game.update(.02); assert.equal(creature.state, 'chase');
  assert.equal(draw('enemy', creature, 1, 390, 750, false, 1, 1).length, 0, 'Cue clears when the actual counter opening ends');
  assert.equal(draw('enemy', { ...creature, type: 'shellback', state: 'rolling' }, 1, 390, 750, false, 1, 1).length, 0);
  assert.equal(draw('boss', { ...creature, type: 'forestwarden', state: 'staggered', phase: 1 }, 1, 390, 750, true, 1, 1).length, 0,
    'Creature counter cues do not alter warden visuals');
});
