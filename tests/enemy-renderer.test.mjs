import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Renderer } from '../dist/renderer.js';
import { HeroAnimator } from '../dist/animation.js';
import { EnemyAnimator } from '../dist/enemy-animation.js';
import { ENEMY_ART } from '../dist/enemy-art.js';
import { createGame } from '../dist/engine.js';

const CREATURE_ART = Object.fromEntries(Object.entries(ENEMY_ART).filter(([type]) => !type.endsWith('warden')));

const near = (a, b, label) => assert.ok(Math.abs(a - b) < 1e-7, `${label}: ${a} vs ${b}`);
const point = (m, x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
function recorder() {
  let m = [1, 0, 0, 1, 0, 0], stack = [], path = [];
  const images = [], paints = [], keys = ['filter', 'globalAlpha', 'fillStyle', 'strokeStyle', 'lineWidth'];
  const base = {
    filter: 'none', globalAlpha: 1,
    save() { stack.push({ m: [...m], styles: Object.fromEntries(keys.map(k => [k, this[k]])) }); },
    restore() { assert.ok(stack.length); const saved = stack.pop(); m = saved.m; Object.assign(this, saved.styles); },
    transform(a, b, c, d, e, f) {
      const [aa, bb, cc, dd, ee, ff] = m;
      m = [aa*a+cc*b, bb*a+dd*b, aa*c+cc*d, bb*c+dd*d, aa*e+cc*f+ee, bb*e+dd*f+ff];
    },
    setTransform(...args) { m = args; },
    translate(x, y) { this.transform(1, 0, 0, 1, x, y); },
    scale(x, y) { this.transform(x, 0, 0, y, 0, 0); },
    rotate(a) { this.transform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0); },
    beginPath() { path = []; },
    ellipse(x, y, rx, ry) { path.push({ kind: 'ellipse', x, y, rx, ry }); },
    arc(x, y, radius, start, end) { path.push({ kind: 'arc', x, y, radius, start, end }); },
    fill() { paints.push({ kind: 'fill', path: [...path], m: [...m], color: this.fillStyle }); },
    stroke() { paints.push({ kind: 'stroke', path: [...path], m: [...m], color: this.strokeStyle }); },
    fillRect(x, y, w, h) { paints.push({ kind: 'rect', x, y, w, h, m: [...m], color: this.fillStyle }); },
    createLinearGradient() { return { addColorStop() {} }; },
    drawImage(sheet, ...args) {
      const [sx, sy, sw, sh, dx, dy, dw, dh] = args.length === 8 ? args
        : [0, 0, sheet.width, sheet.height, args[0], args[1], args[2] ?? sheet.width, args[3] ?? sheet.height];
      assert.ok([sx, sy, sw, sh, dx, dy, dw, dh, ...m].every(Number.isFinite));
      images.push({ sheet, sx, sy, sw, sh, dx, dy, dw, dh, m: [...m], filter: this.filter });
    },
  };
  const ctx = new Proxy(base, { get: (target, key) => key in target ? target[key] : () => {} });
  return { ctx, images, paints,
    reset(dpr = 1) { m = [dpr, 0, 0, dpr, 0, 0]; stack = []; path = []; images.length = 0; paints.length = 0; base.filter = 'none'; },
    balanced(dpr = 1) { assert.equal(stack.length, 0); [dpr, 0, 0, dpr, 0, 0].forEach((v, i) => near(m[i], v, 'Caller transform restored')); },
  };
}
function rendererFor(state, rec, camera = 0, dpr = 1, reducedMotion = false) {
  const renderer = Object.create(Renderer.prototype);
  Object.assign(renderer, { ctx: rec.ctx, canvas: { dataset: {} }, width: 1200, height: 900,
    angle: camera, targetAngle: camera, dpr, reducedMotion, introOffset: 0, time: 0,
    animator: new HeroAnimator(), enemyAnimator: new EnemyAnimator(), enemyTelemetry: [], drawList: [], drawPool: [],
    atlas: { width: 1024, height: 1024 }, expansion: { width: 1024, height: 1024 },
    enemySheets: Object.fromEntries(Object.entries(ENEMY_ART).map(([type, art]) => [type, { type, width: art.width, height: art.height }])) });
  renderer.transform(state); renderer.enemyAnimator.beginFrame(state); return renderer;
}
function foot(draw, art) {
  return point(draw.m, draw.dx + draw.dw * (art.origin[0] - art.rect[0]) / art.rect[2],
    draw.dy + draw.dh * (art.origin[1] - art.rect[1]) / art.rect[3]);
}
function arena(type = 'slime', x = 250) {
  const game = createGame(837); game.startRun(); const s = game.state;
  s.map.tiles = s.map.tiles.map((_, i) => {
    const x = i % s.map.cols, y = Math.floor(i / s.map.cols);
    return x === 0 || y === 0 || x === s.map.cols-1 || y === s.map.rows-1 ? 1 : 0;
  });
  const target = s.enemies[0];
  Object.assign(target, { type, x, y: 200, r: 12, hp: 1000, maxHp: 1000, state: 'chase',
    vx: 0, vy: 0, angle: Math.PI, actionTimer: 0, attackTimer: 100, flash: 0 });
  s.enemies = [target]; s.destructibles = []; s.pickups = []; s.projectiles = []; s.telegraphs = [];
  Object.assign(s.player, { x: 200, y: 200, facing: x > 200 ? 0 : Math.PI, invulnerable: 999 });
  return { game, s, target };
}
function advance(game, seconds, renderer) {
  for (let remaining = seconds; remaining > 1e-9;) {
    const dt = Math.min(.02, remaining); game.update(dt); renderer?.enemyAnimator.beginFrame(game.state); remaining -= dt;
  }
}

test('four eight-pose enemy registrations match actual PNG dimensions and preserve valid airborne ground origins', () => {
  assert.deepEqual(Object.keys(CREATURE_ART).sort(), ['sentry', 'shellback', 'slime', 'stalker']);
  for (const [type, art] of Object.entries(CREATURE_ART)) {
    const png = readFileSync(new URL(`../dist/assets/enemy-${type}.png`, import.meta.url));
    assert.equal(png.toString('ascii', 12, 16), 'IHDR');
    assert.equal(png.readUInt32BE(16), art.width); assert.equal(png.readUInt32BE(20), art.height);
    assert.equal(art.frames.length, 8);
    near(art.pixelScale, { slime:52/267, stalker:72/235, shellback:65/345, sentry:52/396 }[type], 'Independent body-height scale');
    const regions = new Set();
    for (const { rect: [x, y, w, h], origin } of art.frames) {
      assert.ok([x, y, w, h].every(Number.isInteger));
      assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && x+w <= art.width && y+h <= art.height);
      assert.ok(origin.every(Number.isFinite));
      assert.ok(origin[0] >= 0 && origin[0] <= art.width && origin[1] >= 0 && origin[1] <= art.height);
      if (type === 'shellback') assert.ok(origin[0] >= x && origin[0] <= x+w && origin[1] >= y && origin[1] <= y+h,
        'Shellback support origins are grounded inside their crops; stalker pounce and hovering Sentry use an inferred ground');
      regions.add([x,y,w,h].join(','));
    }
    assert.equal(regions.size, 8);
  }
  // Independently documented airborne registration: ground can lie below the
  // padded source crop. Requiring every origin inside its crop would flatten it.
  assert.deepEqual(ENEMY_ART.stalker.frames[3].origin, [1538, 413]);
  const pounce = ENEMY_ART.stalker.frames[3];
  assert.ok(pounce.origin[1] > pounce.rect[1] + pounce.rect[3]);
  for (const [frame, art] of ENEMY_ART.sentry.frames.entries()) {
    assert.equal(art.origin[1], frame < 4 ? 444 : 862, 'The floating stone uses a stable inferred ground plane per source row');
    assert.ok(art.origin[1] > art.rect[1] + art.rect[3], 'The hovering base remains below the full sampled body');
  }
});

test('all registered complete poses retain their ground origin while recoil moves only the body', (t) => {
  const game = createGame(838), rec = recorder(); let count = 0;
  for (const [type, art] of Object.entries(CREATURE_ART)) for (let frame = 0; frame < 8; frame++) {
    for (const camera of [0,.5,1]) for (const dpr of [1,2]) for (const flip of [false,true]) for (const quiet of [false,true]) {
      const renderer = rendererFor(game.state, rec, camera, dpr, quiet), value = { x: 580, y: 420 };
      const recoil = quiet ? [0,0] : [3,-2], bob = quiet ? 0 : 1.5;
      rec.reset(dpr); renderer.sprite(type, value.x, value.y, type === 'slime' ? 68 : 80, {
        grounded: true, flip, recoilX: recoil[0], recoilY: recoil[1], bob,
        rotation: quiet ? 0 : .07, sx: quiet ? 1 : 1.1, sy: quiet ? 1 : .9,
        art: art.frames[frame], sheet: renderer.enemySheets[type], pixelScale: art.pixelScale,
      });
      assert.equal(rec.images.length, 1); const draw = rec.images[0], registration = art.frames[frame];
      assert.deepEqual([draw.sx,draw.sy,draw.sw,draw.sh], registration.rect);
      near(draw.dw, registration.rect[2]*art.pixelScale*renderer.scale, 'Uniform source width');
      near(draw.dh, registration.rect[3]*art.pixelScale*renderer.scale, 'Uniform source height');
      const expected = renderer.project(value.x+recoil[0], value.y+recoil[1]), actual = foot(draw, registration);
      near(actual.x, expected.x*dpr, 'Registered ground follows only projected world recoil x');
      near(actual.y, (expected.y-bob*renderer.scale)*dpr, 'Registered ground follows only projected world recoil/bob y');
      assert.equal(draw.m[0]*draw.m[3]-draw.m[1]*draw.m[2] < 0, flip);
      const shadow = rec.paints.find(p => p.path?.[0]?.kind === 'ellipse'), anchor = renderer.project(value.x,value.y);
      const center = point(shadow.m, shadow.path[0].x, shadow.path[0].y);
      near(center.x,anchor.x*dpr,'Shadow stays at physics x'); near(center.y,(anchor.y-2)*dpr,'Shadow stays at physics y');
      rec.balanced(dpr); count++;
    }
  }
  t.diagnostic(count + ' source/ground/recoil/shadow poses checked');
});

test('actual damage metadata projects a flinch away from impact while shadow and health remain anchored', () => {
  for (const type of ['slime','stalker','sentry']) for (const x of [150,250]) {
    const { game, s, target } = arena(type,x); game.attack(s.player.facing); advance(game,.159);
    assert.equal(target.hitKind,'damage'); assert.equal(target.hp,978);
    for (const camera of [0,.5,1]) for (const dpr of [1,2]) for (const quiet of [false,true]) {
      const rec = recorder(), renderer = rendererFor(s,rec,camera,dpr,quiet), pose = renderer.enemyAnimator.sample(target,{reducedMotion:quiet});
      const before = game.exportSave(); rec.reset(dpr); renderer.drawObject({kind:'enemy',value:target},s,{});
      const draw = rec.images.find(i=>i.sheet===renderer.enemySheets[type]); assert.ok(draw);
      const actual = foot(draw,ENEMY_ART[type].frames[pose.bodyFrame]);
      const expected = renderer.project(target.x+pose.recoilX,target.y+pose.recoilY), anchor = renderer.project(target.x,target.y);
      near(actual.x,expected.x*dpr,'Real hit direction projects into body x'); near(actual.y,(expected.y-pose.bob*renderer.scale)*dpr,'Real hit direction projects into body y');
      if (quiet) { assert.equal(pose.recoilX,0); assert.equal(pose.recoilY,0); }
      else assert.ok(pose.recoilX*Math.cos(target.hitAngle)+pose.recoilY*Math.sin(target.hitAngle)>3.9);
      const shadow = rec.paints.find(p=>p.path?.[0]?.kind==='ellipse'), center = point(shadow.m,shadow.path[0].x,shadow.path[0].y);
      near(center.x,anchor.x*dpr,'Hit leaves shadow x anchored'); near(center.y,(anchor.y-2)*dpr,'Hit leaves shadow y anchored');
      const health = rec.paints.find(p=>p.kind==='rect'&&p.color==='#e4b578'); assert.ok(health);
      const size = type==='stalker'?80:68, width=Math.max(32,size*renderer.scale*.62), bar=point(health.m,health.x,health.y);
      near(bar.x,(anchor.x-width/2)*dpr,'HP bar stays at physics x'); near(bar.y,(anchor.y-size*renderer.scale*.8)*dpr,'HP bar stays at physics y');
      assert.deepEqual(game.exportSave(),before); rec.balanced(dpr);
    }
  }
});

test('the real stalker pipeline selects coil, pounce, landing and recovery source regions without another hit', () => {
  const { game,s,target }=arena('stalker',315),rec=recorder(),renderer=rendererFor(s,rec,1,2);
  target.attackTimer=0; const seen=new Set();
  const check=expected=>{
    rec.reset(2);renderer.drawObject({kind:'enemy',value:target},s,{});
    const draw=rec.images.find(i=>i.sheet===renderer.enemySheets.stalker);assert.ok(draw);
    assert.deepEqual([draw.sx,draw.sy,draw.sw,draw.sh],ENEMY_ART.stalker.frames[expected].rect);seen.add(expected);
    rec.balanced(2);
  };
  game.update(.001);renderer.enemyAnimator.beginFrame(s);check(1);
  advance(game,.4,renderer);check(2);
  advance(game,.211,renderer);check(3);
  advance(game,.34,renderer);check(4);
  advance(game,.12,renderer);check(4);
  advance(game,.11,renderer);check(5);
  assert.deepEqual([...seen],[1,2,3,4,5]);assert.equal(s.player.hp,100);
});

async function loadActualImages(renderer, wrongEnemy = null) {
  const previous=globalThis.Image, loaded=[];
  globalThis.Image=class {
    set src(path) {
      const png=readFileSync(new URL(path,new URL('../dist/',import.meta.url)));
      this.width=png.readUInt32BE(16);this.height=png.readUInt32BE(20);this.path=path;
      if(path===`./assets/enemy-${wrongEnemy}.png`)this.width++;
      loaded.push(path);queueMicrotask(()=>this.onload());
    }
  };
  try {await renderer.load();return loaded;} finally {if(previous===undefined)delete globalThis.Image;else globalThis.Image=previous;}
}

test('production asset loading uses all four actual enemy PNG headers and rejects incorrect registration dimensions', async () => {
  const renderer=Object.create(Renderer.prototype),loaded=await loadActualImages(renderer);
  for(const type of ['slime','stalker','shellback','sentry']){
    assert.ok(loaded.includes(`./assets/enemy-${type}.png`));
    assert.equal(renderer.enemySheets[type].width,ENEMY_ART[type].width);
    await assert.rejects(loadActualImages(Object.create(Renderer.prototype),type),new RegExp(`Enemy artwork registration mismatch: ${type}`));
  }
});

test('full rendering and different renderer clocks preserve exact save/restore and enemy reaction continuation', async () => {
  for (const type of ['slime','shellback','sentry']) {
  const {game,s,target}=arena(type);if(type==='shellback')target.r=15;game.attack(0);advance(game,.12);
  const record=JSON.parse(JSON.stringify(game.exportSave())),restored=createGame(1);assert.equal(restored.restoreSave(record),true);
  const aRec=recorder(),bRec=recorder(),a=rendererFor(s,aRec,1,2),b=rendererFor(restored.state,bRec,1,2);
  await loadActualImages(a);Object.assign(b,Object.fromEntries(['atlas','ground','heroes','expansion','terrains','animationSheet','weapons','sideWalkSheet','sideIdle','verticalWalkSheet','combatSheets','enemySheets'].map(k=>[k,a[k]])));
  a.time=500;b.time=0;
  for(let step=0;step<12;step++){
    const before=game.exportSave();aRec.reset(2);bRec.reset(2);a.render(s,0);b.render(restored.state,0);
    assert.deepEqual(game.exportSave(),before);assert.deepEqual(restored.exportSave(),before);
    const enemyCalls=(rec)=>rec.images.filter(i=>i.sheet===a.enemySheets[type]);
    assert.equal(enemyCalls(aRec).length,1,'The actual enemy atlas is drawn rather than comparing empty fallback lists');
    assert.deepEqual(enemyCalls(aRec),enemyCalls(bRec),'Enemy source, recoil and pose ignore unrelated renderer clocks');
    aRec.balanced(2);bRec.balanced(2);
    game.update(.02);restored.update(.02);assert.deepEqual(restored.exportSave(),game.exportSave());
  }
  assert.equal(target.flash,0);
  }
});

function drawSentry(game, renderer, rec, expectedFrame, expectedPhase) {
  const s = game.state, target = s.enemies[0], before = game.exportSave();
  const pose = renderer.enemyAnimator.sample(target, { reducedMotion: renderer.reducedMotion });
  assert.equal(pose.phase, expectedPhase); assert.equal(pose.bodyFrame, expectedFrame);
  rec.reset(renderer.dpr); renderer.drawObject({ kind: 'enemy', value: target }, s, {});
  const draws = rec.images.filter(draw => draw.sheet === renderer.enemySheets.sentry);
  assert.equal(draws.length, 1, 'The real Sentry sheet is drawn, rather than an empty fallback list');
  const art = ENEMY_ART.sentry.frames[expectedFrame], draw = draws[0];
  assert.deepEqual([draw.sx, draw.sy, draw.sw, draw.sh], art.rect);
  const ground = foot(draw, art), body = renderer.project(target.x + pose.recoilX, target.y + pose.recoilY);
  near(ground.x, body.x * renderer.dpr, 'Registered obelisk base follows projected recoil x');
  near(ground.y, (body.y - pose.bob * renderer.scale) * renderer.dpr, 'Registered obelisk base follows projected recoil/bob y');
  const shadow = rec.paints.find(p => p.path?.[0]?.kind === 'ellipse'); assert.ok(shadow);
  const center = point(shadow.m, shadow.path[0].x, shadow.path[0].y), anchor = renderer.project(target.x, target.y);
  near(center.x, anchor.x * renderer.dpr, 'Sentry shadow stays on physics x');
  near(center.y, (anchor.y - 2) * renderer.dpr, 'Sentry shadow stays on physics y');
  if (renderer.reducedMotion) {
    assert.equal(pose.bob, 0); assert.equal(pose.recoilX, 0); assert.equal(pose.recoilY, 0);
    assert.equal(pose.sx, 1); assert.equal(pose.sy, 1); assert.equal(pose.rotation, 0);
  }
  assert.deepEqual(game.exportSave(), before, 'Rendering never changes the world, RNG, IDs or attack timers');
  rec.balanced(renderer.dpr);
  return pose;
}

test('the real Sentry moves, charges for the full warning, fires once and settles on its registered base', (t) => {
  let cycles = 0;
  for (const camera of [0,.5,1]) for (const dpr of [1,2]) for (const quiet of [false,true]) {
    const { game, s, target } = arena('sentry', 510), rec = recorder(); target.r = 13;
    const renderer = rendererFor(s, rec, camera, dpr, quiet), walking = new Set();
    drawSentry(game, renderer, rec, 0, 'idle');
    for (let step = 0; step < 25 && walking.size < 2; step++) {
      advance(game, .04, renderer);
      const frame = renderer.enemyAnimator.sample(target).bodyFrame;
      assert.ok([1,2].includes(frame)); walking.add(frame); drawSentry(game, renderer, rec, frame, 'move');
    }
    assert.deepEqual([...walking].sort(), [1,2]);
    s.player.x = target.x - 180; target.attackTimer = 0;
    game.update(.001); renderer.enemyAnimator.beginFrame(s); drawSentry(game, renderer, rec, 3, 'windup');
    advance(game, .42, renderer); drawSentry(game, renderer, rec, 3, 'windup');
    advance(game, .429, renderer); drawSentry(game, renderer, rec, 4, 'windup');
    assert.equal(s.projectiles.length, 0, 'Charged artwork cannot release a bolt before the real .85s warning');
    advance(game, .002, renderer); drawSentry(game, renderer, rec, 5, 'release');
    assert.equal(s.projectiles.length, 1); const bolt = s.projectiles[0].id;
    const frozen = structuredClone(rec.images), before = game.exportSave();
    renderer.time += 500; renderer.enemyAnimator.beginFrame(s); drawSentry(game, renderer, rec, 5, 'release');
    assert.deepEqual(rec.images, frozen, 'Paused release ignores wall-clock render time');
    assert.deepEqual(game.exportSave(), before);
    advance(game, .11, renderer); drawSentry(game, renderer, rec, 7, 'release');
    advance(game, .11, renderer); drawSentry(game, renderer, rec, 0, 'idle');
    assert.deepEqual(s.projectiles.map(item => item.id), [bolt], 'Visual release and settle never add a second shot');
    assert.equal(s.player.hp, 100); cycles++;
  }
  t.diagnostic(cycles + ' real Sentry cycles cover projection, DPR, reduced motion and paused release');
});

test('real Sentry hit cancellation draws damage and settle without a false shot, while restored stagger outranks flinch', () => {
  for (const camera of [0,.5,1]) for (const dpr of [1,2]) for (const quiet of [false,true]) {
    const { game, s, target } = arena('sentry'), rec = recorder(); target.r = 13; target.attackTimer = 0;
    const renderer = rendererFor(s, rec, camera, dpr, quiet);
    game.update(.001); advance(game, .5, renderer); drawSentry(game, renderer, rec, 4, 'windup');
    assert.equal(game.attack(), true); advance(game, .081, renderer);
    assert.equal(target.hp, 978); assert.equal(target.state, 'chase'); drawSentry(game, renderer, rec, 6, 'hit');
    advance(game, .11, renderer); drawSentry(game, renderer, rec, 7, 'hit');
    advance(game, .06, renderer); drawSentry(game, renderer, rec, 0, 'idle');
    assert.equal(s.projectiles.length, 0, 'Damage interruption cannot masquerade as a completed Sentry warning');

    // Remote bolt parries do not stagger their Sentry. Use an explicit valid
    // saved stagger fixture to test render priority without inventing that mechanic.
    const record = JSON.parse(JSON.stringify(game.exportSave())), restored = createGame(839);
    Object.assign(record.state.enemies[0], { state: 'staggered', actionTimer: .65, vx: 0, vy: 0 });
    Object.assign(record.state.player, { attackAction: null, attackCooldown: 0 });
    assert.equal(restored.restoreSave(record), true);
    const loaded = rendererFor(restored.state, rec, camera, dpr, quiet);
    drawSentry(restored, loaded, rec, 7, 'staggered');
    const hp = restored.state.enemies[0].hp; assert.equal(restored.attack(), true);
    const damage = restored.state.player.attackAction.damage; advance(restored, .081, loaded);
    assert.equal(restored.state.enemies[0].hp, hp - damage);
    drawSentry(restored, loaded, rec, 7, 'staggered');
    const dots = rec.paints.filter(p => p.kind === 'fill' && p.color === '#b9fff2' && p.path[0]?.kind === 'arc');
    assert.equal(dots.length, 3, 'The real stagger cue remains visible over an additive hit');
    assert.equal(restored.state.projectiles.length, 0);
  }
});

test('paused and JSON-restored Sentry warnings continue to the same rendered release without changing saves', () => {
  for (const camera of [0,.5,1]) for (const dpr of [1,2]) for (const quiet of [false,true]) {
    const { game, s, target } = arena('sentry', 380); target.r = 13; target.attackTimer = 0;
    game.update(.001); advance(game, .42);
    const record = JSON.parse(JSON.stringify(game.exportSave())), restored = createGame(840);
    assert.equal(restored.restoreSave(record), true);
    const aRec = recorder(), bRec = recorder(), a = rendererFor(s,aRec,camera,dpr,quiet), b = rendererFor(restored.state,bRec,camera,dpr,quiet);
    a.time = 500; b.time = 0; const frames = new Set();
    for (const [dt, expected, phase] of [[0,3,'windup'],[.02,4,'windup'],[.4,4,'windup'],[.02,5,'release'],[.06,5,'release'],[.06,7,'release'],[.07,7,'release']]) {
      advance(game,dt,a); advance(restored,dt,b);
      drawSentry(game,a,aRec,expected,phase); drawSentry(restored,b,bRec,expected,phase); frames.add(expected);
      assert.deepEqual(bRec.images,aRec.images,'Restored attack sources and anchors ignore unrelated render clocks');
      assert.deepEqual(restored.exportSave(),game.exportSave());
      const frozen = structuredClone(aRec.images); a.time += 10; a.enemyAnimator.beginFrame(s);
      drawSentry(game,a,aRec,expected,phase); assert.deepEqual(aRec.images,frozen);
    }
    assert.deepEqual([...frames].sort(),[3,4,5,7]);
    assert.equal(s.projectiles.length,1); assert.equal(restored.state.projectiles.length,1);
  }
});

test('the real shellback cycle draws grounded poses, then preserves the original rolling sheet and center pivot', (t) => {
  let cycles = 0;
  for (const camera of [0,.5,1]) for (const dpr of [1,2]) for (const quiet of [false,true]) {
    const {game,s,target}=arena('shellback',315),rec=recorder();target.r=15;
    const renderer=rendererFor(s,rec,camera,dpr,quiet),seen=new Set();
    const check=expected=>{
      const before=game.exportSave();rec.reset(dpr);renderer.drawObject({kind:'enemy',value:target},s,{});
      const draws=rec.images.filter(i=>i.sheet===renderer.enemySheets.shellback);assert.equal(draws.length,1);
      assert.deepEqual([draws[0].sx,draws[0].sy,draws[0].sw,draws[0].sh],ENEMY_ART.shellback.frames[expected].rect);
      assert.deepEqual(game.exportSave(),before);rec.balanced(dpr);seen.add(expected);
      const first=structuredClone(rec.images);renderer.time+=100;
      rec.reset(dpr);renderer.enemyAnimator.beginFrame(s);renderer.drawObject({kind:'enemy',value:target},s,{});
      assert.deepEqual(rec.images,first,'Paused source/pose ignores the renderer clock');
    };
    check(0);
    for(let step=0;step<30&&![1,2].every(frame=>seen.has(frame));step++){
      advance(game,.04,renderer);
      const frame=renderer.enemyAnimator.sample(target,{reducedMotion:quiet}).bodyFrame;
      assert.ok([1,2].includes(frame));check(frame);
    }
    assert.ok(seen.has(1)&&seen.has(2));
    for(let step=0;step<400&&renderer.enemyAnimator.sample(target).phase!=='contact';step++)advance(game,.02,renderer);
    assert.equal(renderer.enemyAnimator.sample(target).phase,'contact');check(3);
    assert.equal(game.attack(0),true);advance(game,.081,renderer);assert.equal(target.hp,1000);check(4);
    assert.equal(rec.paints.some(p=>p.kind==='rect'&&p.color==='#e4b578'),false,'Deflection does not fabricate a health loss/bar');
    advance(game,.062,renderer);check(5);
    advance(game,target.curlTime+.002,renderer);check(6);
    advance(game,.21,renderer);check(3);
    game.attack(0);advance(game,.331,renderer);check(5);game.attack(0);advance(game,.081,renderer);
    assert.equal(target.state,'rolling');assert.equal(target.hp,1000);
    const before=game.exportSave(),sample=renderer.enemyAnimator.sample.bind(renderer.enemyAnimator);
    // A future erroneous frame selection must still not replace the rolling art.
    renderer.enemyAnimator.sample=(value,options)=>({...sample(value,options),bodyFrame:5});
    rec.reset(dpr);renderer.drawObject({kind:'enemy',value:target},s,{});
    assert.ok(rec.images.every(i=>i.sheet!==renderer.enemySheets.shellback));
    assert.equal(rec.images.length,1);const rolling=rec.images[0];assert.equal(rolling.sheet,renderer.atlas);
    near(rolling.sx,3*renderer.atlas.width/4,'Original curled cell column');near(rolling.sy,0,'Original curled cell row');
    const anchor=renderer.project(target.x,target.y),center=point(rolling.m,rolling.dx+rolling.dw/2,rolling.dy+rolling.dh/2);
    near(center.x,anchor.x*dpr,'Rolling art rotates about the anchored center x');
    near(center.y,(anchor.y-80*renderer.scale*.36)*dpr,'Rolling art rotates about its body center y');
    const shadow=rec.paints.find(p=>p.path?.[0]?.kind==='ellipse'),ground=point(shadow.m,shadow.path[0].x,shadow.path[0].y);
    near(ground.x,anchor.x*dpr,'Rolling shadow stays on physics x');near(ground.y,(anchor.y-2)*dpr,'Rolling shadow stays on physics y');
    assert.deepEqual(game.exportSave(),before);rec.balanced(dpr);
    assert.deepEqual([...seen].sort(),[0,1,2,3,4,5,6]);cycles++;
  }
  t.diagnostic(cycles+' real shell cycles include pause, timeout and defensively preserved rolling fallback');
});

test('actual shell collateral draws a damage brace/recoil while the first curl draws a harmless gold clang', () => {
  const {game,s,target}=arena('shellback',250),rec=recorder(),renderer=rendererFor(s,rec,1,2);target.r=15;
  const other={...target,id:target.id+1,x:335,hp:1000,maxHp:1000,flash:0,hitIds:[]};s.enemies.push(other);
  game.attack(0);advance(game,.081,renderer);assert.equal(target.hp,1000);assert.equal(target.hitKind,'shell');
  rec.reset(2);renderer.drawObject({kind:'enemy',value:target},s,{});
  assert.ok(rec.paints.some(p=>p.kind==='stroke'&&p.color==='#e9d18d'),'A real curl emits the shell/gold cue');
  assert.ok(!rec.paints.some(p=>p.color==='#fff0bc'));
  advance(game,.25,renderer);game.attack(0);advance(game,.081,renderer);
  for(let step=0;step<100&&other.hp===1000;step++)advance(game,.005,renderer);
  assert.equal(other.hp,890);assert.equal(other.hitKind,'damage');advance(game,.04,renderer);
  const before=game.exportSave(),pose=renderer.enemyAnimator.sample(other);
  assert.equal(pose.bodyFrame,7);assert.ok(pose.recoilX>0);
  rec.reset(2);renderer.drawObject({kind:'enemy',value:other},s,{});
  const draw=rec.images.find(i=>i.sheet===renderer.enemySheets.shellback);assert.ok(draw);
  assert.deepEqual([draw.sx,draw.sy,draw.sw,draw.sh],ENEMY_ART.shellback.frames[7].rect);
  const actual=foot(draw,ENEMY_ART.shellback.frames[7]),expected=renderer.project(other.x+pose.recoilX,other.y+pose.recoilY);
  near(actual.x,expected.x*2,'Shell-caused damage recoils along actual world source x');
  near(actual.y,(expected.y-pose.bob*renderer.scale)*2,'Shell-caused damage recoils along actual world source y');
  assert.ok(rec.paints.some(p=>p.kind==='stroke'&&p.color==='#fff0bc'),'Actual lost HP emits the warm damage cue');
  assert.ok(rec.paints.some(p=>p.kind==='rect'&&p.color==='#e4b578'));
  assert.deepEqual(game.exportSave(),before);rec.balanced(2);
});
