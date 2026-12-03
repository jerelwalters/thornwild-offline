import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../dist/engine.js';
import { EnemyAnimator, enemyPose } from '../dist/enemy-animation.js';

const actor = (type = 'stalker', extra = {}) => ({ id: 1, type, hp: 1000, maxHp: 1000, x: 315, y: 200, r: 12,
  state: 'chase', vx: 0, vy: 0, angle: Math.PI, actionTimer: 0, attackTimer: 0, flash: 0, ...extra });
function arena(type = 'stalker', x = 315) {
  const game = createGame(481); game.startRun(); const state = game.state;
  state.map.tiles = state.map.tiles.map((_, i) => {
    const x = i % state.map.cols, y = Math.floor(i / state.map.cols);
    return x === 0 || y === 0 || x === state.map.cols - 1 || y === state.map.rows - 1 ? 1 : 0;
  });
  const target = Object.assign(state.enemies[0], actor(type, { id: state.enemies[0].id, x }));
  state.enemies = [target]; state.destructibles = []; state.pickups = []; state.projectiles = []; state.telegraphs = [];
  Object.assign(state.player, { x: 200, y: 200, facing: 0, invulnerable: 999 });
  return { game, state, target };
}
function advance(game, seconds, animator) {
  for (let remaining = seconds; remaining > 1e-9;) {
    const dt = Math.min(remaining, .02); game.update(dt); animator?.beginFrame(game.state); remaining -= dt;
  }
}

test('painted attack frames follow authoritative windup and active clocks, including reduced motion', () => {
  for (const [timer, frame] of [[.6, 1], [.31, 1], [.29, 2], [.001, 2]]) {
    const value = actor('stalker', { state: 'windup', actionTimer: timer });
    const normal = enemyPose(value), quiet = enemyPose(value, { reducedMotion: true });
    assert.equal(normal.phase, 'windup'); assert.equal(normal.bodyFrame, frame);
    assert.equal(quiet.bodyFrame, frame); assert.equal(quiet.progress, normal.progress);
    assert.equal(quiet.sx, 1); assert.equal(quiet.sy, 1); assert.equal(quiet.bob, 0);
  }
  for (const [timer, frame] of [[.45, 3], [.2, 3], [.01, 4]]) {
    const value = actor('stalker', { state: 'lunging', actionTimer: timer, flash: .08, hitKind: 'damage', hitAngle: 0 });
    const pose = enemyPose(value);
    assert.equal(pose.phase, 'active'); assert.equal(pose.bodyFrame, frame, 'An additive hit cannot imply that a live lunge was interrupted');
    assert.ok(pose.recoilX > 0); assert.equal(pose.worldFacing, Math.PI);
  }
  const boss = enemyPose(actor('forestwarden', { state: 'charging', actionTimer: .4, flash: .08, hitAngle: 0 }), { boss: true });
  assert.equal(boss.phase, 'active'); assert.equal(boss.bodyFrame, 13); assert.ok(boss.hitStrength > 0);
});

test('real sentry release and stalker landing animate without moving their damage boundaries', () => {
  const sentry = arena('sentry'), animator = new EnemyAnimator();
  animator.beginFrame(sentry.state); sentry.game.update(.001); animator.beginFrame(sentry.state);
  assert.equal(animator.sample(sentry.target).phase, 'windup');
  advance(sentry.game, .84, animator); assert.equal(sentry.state.projectiles.length, 0);
  advance(sentry.game, .011, animator);
  assert.equal(sentry.state.projectiles.length, 1); assert.equal(animator.sample(sentry.target).phase, 'release');
  advance(sentry.game, .21, animator); assert.notEqual(animator.sample(sentry.target).phase, 'release');
  assert.equal(sentry.state.projectiles.length, 1, 'Visual release never creates another bolt');

  const wolf = arena(), motion = new EnemyAnimator();
  motion.beginFrame(wolf.state); wolf.game.update(.001); motion.beginFrame(wolf.state);
  advance(wolf.game, .59, motion); assert.equal(wolf.target.state, 'windup');
  advance(wolf.game, .011, motion); assert.equal(motion.sample(wolf.target).phase, 'active');
  advance(wolf.game, .46, motion); assert.equal(wolf.target.state, 'chase');
  assert.equal(motion.sample(wolf.target).phase, 'recovery');
  assert.ok([4, 5].includes(motion.sample(wolf.target).bodyFrame));
  advance(wolf.game, .21, motion); assert.notEqual(motion.sample(wolf.target).phase, 'recovery');
});

test('a real interrupted windup and restored chase never invent a release', () => {
  const { game, state, target } = arena('sentry', 250), animator = new EnemyAnimator();
  game.update(.001); animator.beginFrame(state); assert.equal(target.state, 'windup');
  assert.equal(game.attack(0), true); advance(game, .081, animator);
  assert.equal(target.state, 'chase'); assert.equal(state.projectiles.length, 0);
  assert.equal(animator.actors.get(target.id).release, null);
  assert.equal(animator.sample(target).phase, 'hit');
  const fresh = new EnemyAnimator(); target.flash = 0; target.attackTimer = 2.5;
  fresh.beginFrame(state); assert.notEqual(fresh.sample(target).phase, 'release');
  state.boss.state = 'chase'; state.boss.actionTimer = .01; state.boss.phase = 3;
  fresh.beginFrame(state); assert.notEqual(fresh.sample(state.boss, { boss: true }).phase, 'release');
});

test('only an observed boss windup completion supplies a short committed visual release', () => {
  for (const [type, x, kind] of [['forestwarden', 280, 'slam'], ['frostwarden', 400, 'volley']]) {
    const { game, state } = arena(), animator = new EnemyAnimator(); state.enemies = [];
    Object.assign(state.boss, { type, state: 'chase', x, y: 200, actionTimer: 0 });
    animator.beginFrame(state); game.update(.001); animator.beginFrame(state);
    assert.equal(state.boss.state, 'windup'); assert.equal(state.boss.attackType, kind);
    const facing = state.boss.angle;
    advance(game, 1.01, animator);
    assert.equal(animator.sample(state.boss, { boss: true }).phase, 'release');
    state.boss.angle = facing + 1;
    assert.equal(animator.sample(state.boss, { boss: true }).worldFacing, facing);
    const shots = state.projectiles.length;
    for (let i = 0; i < 10; i++) animator.sample(state.boss, { boss: true });
    assert.equal(state.projectiles.length, shots);
    advance(game, .21, animator); assert.notEqual(animator.sample(state.boss, { boss: true }).phase, 'release');
  }
});

test('a real damage hit supplies one directional recoil pulse, while old metadata and shell feedback stay safe', () => {
  const { game, state, target } = arena('slime', 250), animator = new EnemyAnimator();
  target.attackTimer = 100;
  assert.equal(game.attack(0), true); advance(game, .081, animator);
  assert.equal(target.hp, 978); assert.equal(target.hitKind, 'damage'); assert.equal(target.hitAngle, 0);
  const initial = enemyPose(target); assert.equal(initial.phase, 'hit'); assert.equal(initial.bodyFrame, 4);
  advance(game, .078, animator);
  const middle = animator.sample(target);
  assert.ok(middle.recoilX > 3.9); assert.equal(middle.recoilY, 0); assert.ok([5, 6].includes(middle.bodyFrame));
  const quiet = animator.sample(target, { reducedMotion: true });
  assert.equal(quiet.bodyFrame, middle.bodyFrame); assert.equal(quiet.recoilX, 0); assert.equal(quiet.sx, 1);
  const legacy = { ...target }; delete legacy.hitAngle; delete legacy.hitKind;
  const oldPose = enemyPose(legacy); assert.equal(oldPose.recoilX, 0); assert.equal(oldPose.recoilY, 0); assert.notEqual(oldPose.sx, 1);
  const shell = enemyPose({ ...target, hitKind: 'shell' }); assert.equal(shell.phase, 'shell-deflect'); assert.equal(shell.recoilX, 0);
  advance(game, .09, animator); assert.equal(target.flash, 0); assert.equal(animator.sample(target).hitStrength, 0);
  assert.equal(target.hp, 978, 'Sampling/settling cannot repeat a damage hit');
});

test('shell, stagger and immediate-contact priorities do not invent attack anticipation', () => {
  const player = { x: 200, y: 200, r: 10 };
  for (const state of ['idle', 'chase']) {
    const pose = enemyPose(actor('slime', { x: 220, state }), { player });
    assert.equal(pose.phase, 'contact'); assert.equal(pose.bodyFrame, 2);
  }
  assert.notEqual(enemyPose(actor('slime', { x: 220 })).phase, 'contact', 'No player means no inferred contact');
  for (const state of ['curled', 'rolling', 'staggered']) {
    const pose = enemyPose(actor('shellback', { x: 220, state, flash: .08, hitAngle: 0 }), { time: 3, player });
    assert.equal(pose.phase, state); assert.equal(pose.bodyFrame, state === 'rolling' ? null : state === 'curled' ? 5 : 0);
    assert.equal(pose.recoilX > 0, state === 'staggered', 'Stagger keeps its pose but still shows the counter impact');
  }
  assert.notEqual(enemyPose(actor('sentry', { x: 220 }), { player }).phase, 'contact');
  const stalker = enemyPose(actor('stalker', { x: 220 }), { player });
  assert.equal(stalker.phase, 'contact');
  assert.equal(stalker.bodyFrame, 0, 'A grounded contact stance must not hold the airborne pounce after recovery');
  const frames = [0, 1, 2, 3].map(i => enemyPose(actor('slime', { vx: 20 }), { time: i / 7 }).bodyFrame);
  assert.deepEqual(frames, [0, 1, 2, 3]);
  assert.notEqual(enemyPose(actor('slime', { id: 1, vx: 20 })).bodyFrame,
    enemyPose(actor('slime', { id: 2, vx: 20 })).bodyFrame, 'Nearby creatures do not crawl in synchronized lockstep');
});

test('a real approaching slime keeps facing the player when contact stops its velocity', () => {
  const { game, state, target } = arena('slime', 230), animator = new EnemyAnimator(); target.attackTimer = 100; target.angle = 0;
  game.update(.01); animator.beginFrame(state);
  assert.ok(target.vx < 0); assert.equal(animator.sample(target).worldFacing, Math.PI);
  advance(game, .25, animator);
  assert.equal(target.vx, 0); assert.equal(target.angle, 0, 'The engine aim field was not rewritten to repair presentation');
  const pose = animator.sample(target);
  assert.equal(pose.phase, 'contact'); assert.equal(pose.bodyFrame, 2); assert.equal(pose.worldFacing, Math.PI);
  const before = game.exportSave(); animator.sample(target); assert.deepEqual(game.exportSave(), before);
});

test('a real boss charge retains its active pose through parry and damage, then recovers only when charging ends', () => {
  const { game, state } = arena(), animator = new EnemyAnimator(); state.enemies = [];
  Object.assign(state.boss, { state: 'chase', x: 400, y: 200, actionTimer: 0 });
  animator.beginFrame(state); game.update(.001); animator.beginFrame(state);
  assert.equal(state.boss.attackType, 'charge');
  advance(game, .851, animator); assert.equal(state.boss.state, 'charging');
  advance(game, .64, animator); state.player.invulnerable = 0;
  assert.equal(game.parry(), true); advance(game, .045, animator);
  assert.ok(state.player.focusTime > 0); assert.equal(state.player.parryAction, null);
  assert.equal(state.boss.state, 'charging'); assert.equal(animator.sample(state.boss, { boss: true }).phase, 'active');
  const hp = state.boss.hp;
  assert.equal(game.special(), true); assert.ok(state.boss.hp < hp);
  game.update(.001); animator.beginFrame(state);
  const impact = animator.sample(state.boss, { boss: true });
  assert.equal(impact.phase, 'active'); assert.ok(impact.hitStrength > 0);
  advance(game, .06, animator); assert.equal(state.boss.state, 'chase');
  assert.equal(animator.sample(state.boss, { boss: true }).phase, 'recovery');
  advance(game, .21, animator); assert.notEqual(animator.sample(state.boss, { boss: true }).phase, 'recovery');
});

test('pause and JSON restore retain authoritative attack/hit phases independently of renderer clocks', () => {
  for (const hit of [false, true]) {
    const { game, state, target } = arena(hit ? 'slime' : 'stalker', hit ? 250 : 315);
    if (hit) { target.attackTimer = 100; game.attack(0); advance(game, .12); }
    else { game.update(.001); advance(game, .3); }
    const record = JSON.parse(JSON.stringify(game.exportSave())), restored = createGame(999);
    assert.equal(restored.restoreSave(record), true);
    const a = new EnemyAnimator(), b = new EnemyAnimator(); a.beginFrame(state); b.beginFrame(restored.state);
    const before = a.sample(target), copy = b.sample(restored.state.enemies[0]);
    assert.deepEqual(copy, before);
    for (let i = 0; i < 20; i++) { a.beginFrame(state); assert.deepEqual(a.sample(target), before); }
    assert.deepEqual(game.exportSave(), record, 'Paused sampling changes neither world, RNG, IDs nor optional hit metadata');
    for (let i = 0; i < 12; i++) {
      game.update(.02); restored.update(.02); a.beginFrame(state); b.beginFrame(restored.state);
      assert.deepEqual(restored.exportSave(), game.exportSave(), 'Animation sampling cannot alter the exact next engine continuation');
      assert.deepEqual(b.sample(restored.state.enemies[0]), a.sample(target));
    }
  }
});

test('visual caches expire, prune removed actors and reset across map changes or world rewind', () => {
  const value = actor('sentry', { state: 'windup', actionTimer: .01 });
  const state = { time: 5, seed: 1, map: {}, enemies: [value], boss: null, player: null }, animator = new EnemyAnimator();
  animator.beginFrame(state); Object.assign(value, { state: 'chase', attackTimer: 2.5 }); animator.beginFrame(state);
  assert.equal(animator.sample(value).phase, 'release');
  state.time += .201; animator.beginFrame(state); assert.notEqual(animator.sample(value).phase, 'release');
  value.state = 'windup'; animator.beginFrame(state); value.state = 'chase'; animator.beginFrame(state);
  state.map = {}; animator.beginFrame(state); assert.notEqual(animator.sample(value).phase, 'release');
  value.state = 'windup'; animator.beginFrame(state); value.state = 'chase'; animator.beginFrame(state);
  state.time = 0; animator.beginFrame(state); assert.notEqual(animator.sample(value).phase, 'release');
  state.enemies = []; animator.beginFrame(state); assert.equal(animator.actors.size, 0);
});

test('shellback locomotion and immediate contact use grounded family poses without delaying damage', () => {
  const player = { x: 200, y: 200, r: 12 };
  assert.equal(enemyPose(actor('shellback')).bodyFrame, 0);
  const walking = [0, 1/7].map(time => enemyPose(actor('shellback', { vx: -28 }), { time }).bodyFrame);
  assert.deepEqual(walking, [1,2]);
  const close = actor('shellback', { x: 225, r: 15 });
  for (const quiet of [false,true]) {
    const pose = enemyPose(close, { player, reducedMotion: quiet });
    assert.equal(pose.phase, 'contact'); assert.equal(pose.bodyFrame, 3); assert.equal(pose.worldFacing, Math.PI);
  }
  const { game, state, target } = arena('shellback', 225); target.r = 15; state.player.invulnerable = 0;
  const hp = state.player.hp; game.update(.001);
  assert.ok(state.player.hp < hp, 'The first real contact still damages immediately');
  assert.equal(enemyPose(target, { player: state.player }).bodyFrame, 3);
});

test('a real curl tucks briefly, remains fully curled, and only its observed timeout enables unfurl', () => {
  const { game, state, target } = arena('shellback',250), animator = new EnemyAnimator(); target.r = 15;
  animator.beginFrame(state); assert.equal(game.attack(0),true); advance(game,.081,animator);
  assert.equal(target.state,'curled'); assert.equal(target.hitKind,'shell'); assert.equal(target.hp,1000);
  assert.equal(animator.sample(target).bodyFrame,4);
  assert.equal(animator.sample(target,{reducedMotion:true}).bodyFrame,4);
  advance(game,.062,animator); assert.equal(animator.sample(target).bodyFrame,5);
  const snapshot=game.exportSave(), frozen=animator.sample(target);
  for(let i=0;i<10;i++){animator.beginFrame(state);assert.deepEqual(animator.sample(target),frozen);}
  assert.deepEqual(game.exportSave(),snapshot,'Paused pose sampling cannot consume the curl timer');
  advance(game,target.curlTime+.002,animator);
  assert.equal(target.state,'chase'); assert.equal(animator.sample(target).phase,'recovery');
  assert.equal(animator.sample(target).bodyFrame,6);
  const quiet=animator.sample(target,{reducedMotion:true}); assert.equal(quiet.bodyFrame,6); assert.equal(quiet.sx,1);
  const restored=createGame(1), record=JSON.parse(JSON.stringify(game.exportSave()));
  assert.equal(restored.restoreSave(record),true);
  const fresh=new EnemyAnimator();fresh.beginFrame(restored.state);
  assert.notEqual(fresh.sample(restored.state.enemies[0]).bodyFrame,6,'A first restored chase cannot invent an observed unfurl');
  advance(game,.21,animator);assert.notEqual(animator.sample(target).phase,'recovery');
  assert.ok([0,1,2,3].includes(animator.sample(target).bodyFrame));
});

test('a real second strike launches the shell without atlas replacement or duplicate damage', () => {
  const {game,state,target}=arena('shellback',250),animator=new EnemyAnimator();target.r=15;
  animator.beginFrame(state);game.attack(0);advance(game,.331,animator);
  assert.equal(target.state,'curled');assert.equal(animator.sample(target).bodyFrame,5);
  game.attack(0);advance(game,.081,animator);
  assert.equal(target.state,'rolling');assert.equal(target.hp,1000);assert.equal(target.hitKind,'shell');
  const pose=animator.sample(target),quiet=animator.sample(target,{reducedMotion:true});
  assert.equal(pose.bodyFrame,null);assert.equal(pose.phase,'rolling');assert.ok(pose.rotation>0);
  assert.equal(quiet.bodyFrame,null);assert.equal(quiet.rotation,0);
  assert.equal(state.player.weaponXP.sword,0,'Curl/launch are deflections rather than weapon damage');
});

test('real shell collateral damage braces then settles with directional recoil, unlike a shell-kind clang', () => {
  const {game,state,target}=arena('shellback',250),animator=new EnemyAnimator();target.r=15;
  const other={...actor('shellback',{id:target.id+1,x:335,r:15,attackTimer:100}),awakeAt:0,curlTime:0,rollTime:0,hitIds:[]};
  state.enemies.push(other);animator.beginFrame(state);
  game.attack(0);advance(game,.331,animator);game.attack(0);advance(game,.081,animator);
  for(let i=0;i<100&&other.hp===1000;i++)advance(game,.005,animator);
  assert.equal(other.hp,890);assert.equal(other.hitKind,'damage');assert.equal(other.state,'chase');
  advance(game,.04,animator);const hit=animator.sample(other);
  assert.equal(hit.bodyFrame,7);assert.equal(hit.phase,'hit');assert.ok(hit.recoilX>0);
  const quiet=animator.sample(other,{reducedMotion:true});assert.equal(quiet.bodyFrame,7);assert.equal(quiet.recoilX,0);
  const old={...other};delete old.hitAngle;delete old.hitKind;
  assert.equal(enemyPose(old).bodyFrame,7);assert.equal(enemyPose(old).recoilX,0);
  const clang=enemyPose({...other,hitKind:'shell'});assert.equal(clang.bodyFrame,7);assert.equal(clang.recoilX,0);
  advance(game,.075,animator);assert.equal(animator.sample(other).bodyFrame,0,'The brief brace settles before flash expires');
  assert.equal(other.hp,890);
});

test('curled old-format saves restore their exact clock without fake tuck, release or RNG changes', () => {
  const {game,state,target}=arena('shellback',250),a=new EnemyAnimator();target.r=15;
  game.attack(0);advance(game,.12,a);
  const record=JSON.parse(JSON.stringify(game.exportSave()));
  delete record.state.enemies[0].hitAngle;delete record.state.enemies[0].hitKind;
  const restored=createGame(9);assert.equal(restored.restoreSave(record),true);
  const b=new EnemyAnimator();b.beginFrame(restored.state);
  assert.equal(b.sample(restored.state.enemies[0]).bodyFrame,5,'Old missing hit metadata does not invent a fresh tuck');
  for(let i=0;i<12;i++){
    const before=restored.exportSave();b.beginFrame(restored.state);b.sample(restored.state.enemies[0]);
    assert.deepEqual(restored.exportSave(),before);restored.update(.02);
  }
  const curled=restored.state.enemies[0];assert.equal(curled.state,'curled');assert.ok(curled.curlTime>0);
  for(const mode of ['sleeping','dead']){
    const pose=enemyPose({...curled,state:mode,hp:mode==='dead'?0:1000});
    assert.equal(pose.phase,mode);assert.equal(pose.recoilX,0);
  }
});

test('sentry authored movement and charge frames keep resting aim visual and finite', () => {
  const value=actor('sentry'),player={x:200,y:200,r:12};
  assert.equal(enemyPose(value,{player}).bodyFrame,0);
  assert.equal(enemyPose({...value,angle:0},{player}).worldFacing,Math.PI,'A resting caster looks at the known player instead of its default spawn angle');
  const steps=[0,1/7].map(time=>enemyPose({...value,vx:24},{player,time}).bodyFrame);
  assert.deepEqual(steps,[1,2]);assert.equal(enemyPose({...value,vx:24},{player}).worldFacing,0);
  for(const [timer,frame] of [[.85,3],[.43,3],[.42,4],[.001,4]])for(const quiet of [false,true]){
    const pose=enemyPose({...value,state:'windup',actionTimer:timer,angle:1.2,flash:.08,hitAngle:0},{player,reducedMotion:quiet});
    assert.equal(pose.phase,'windup');assert.equal(pose.bodyFrame,frame);assert.equal(pose.worldFacing,1.2);
    if(quiet){assert.equal(pose.sx,1);assert.equal(pose.sy,1);assert.equal(pose.recoilX,0);}
  }
  for(const time of [-1,NaN,Infinity]){
    const pose=enemyPose({...value,vx:24},{time,player:{x:NaN,y:Infinity}});
    assert.ok([pose.worldFacing,pose.progress,pose.sx,pose.sy,pose.bob,pose.rotation,pose.recoilX,pose.recoilY].every(Number.isFinite));
    assert.ok([1,2].includes(pose.bodyFrame));
  }
  const stagger=enemyPose({...value,state:'staggered',actionTimer:.3,flash:.08,hitAngle:0},{player});
  assert.equal(stagger.phase,'staggered');assert.equal(stagger.bodyFrame,7);assert.ok(stagger.recoilX>0);
  assert.notEqual(enemyPose({...value,x:201},{player}).phase,'contact','Close range never invents Sentry contact damage or anticipation');
});

test('a real sentry charges for .85 seconds, releases one bolt, settles, and cannot retarget its fired pose', () => {
  const {game,state,target}=arena('sentry',250),animator=new EnemyAnimator();
  target.attackTimer=0;game.update(.001);animator.beginFrame(state);
  assert.equal(animator.sample(target).bodyFrame,3);const facing=target.angle;
  advance(game,.43,animator);assert.equal(animator.sample(target).bodyFrame,4);assert.equal(state.projectiles.length,0);
  advance(game,.419,animator);assert.equal(state.projectiles.length,0,'No visual charge frame fires early');
  advance(game,.002,animator);assert.equal(state.projectiles.length,1);assert.equal(animator.sample(target).bodyFrame,5);
  const bolt=state.projectiles[0];assert.ok(Math.abs(Math.atan2(bolt.vy,bolt.vx)-facing)<1e-8);
  target.angle=facing+1;state.player.y+=30;
  assert.equal(animator.sample(target).worldFacing,facing,'Observed release retains the committed firing angle');
  advance(game,.11,animator);assert.equal(animator.sample(target).bodyFrame,7);assert.equal(animator.sample(target).phase,'release');
  advance(game,.1,animator);assert.equal(animator.sample(target).bodyFrame,0);assert.equal(animator.sample(target).phase,'idle');
  assert.equal(state.projectiles.length,1,'Settle and neutral poses cannot emit an additional bolt');
});

test('real sentry windup cancellation flinches, while a parried bolt and post-release hit retain the genuine fire pose', () => {
  const aborted=arena('sentry',250),a=new EnemyAnimator();aborted.target.attackTimer=0;
  aborted.game.update(.001);a.beginFrame(aborted.state);
  aborted.game.attack(0);advance(aborted.game,.081,a);
  assert.equal(aborted.target.state,'chase');assert.equal(a.sample(aborted.target).bodyFrame,6);assert.equal(a.sample(aborted.target).phase,'hit');
  assert.equal(aborted.state.projectiles.length,0);assert.equal(a.actors.get(aborted.target.id).release,null);
  advance(aborted.game,.11,a);assert.equal(a.sample(aborted.target).bodyFrame,7);

  const fired=arena('sentry',250),b=new EnemyAnimator();fired.target.attackTimer=0;
  fired.game.update(.001);b.beginFrame(fired.state);advance(fired.game,.851,b);
  fired.state.player.invulnerable=0;assert.equal(fired.game.parry(),true);advance(fired.game,.055,b);
  assert.ok(fired.state.player.focusTime>0);assert.equal(fired.state.projectiles.length,0);
  assert.equal(fired.target.state,'chase','Parrying a projectile does not invent caster stagger');
  assert.equal(b.sample(fired.target).phase,'release');assert.equal(b.sample(fired.target).bodyFrame,5);
  assert.equal(fired.game.attack(0),true);advance(fired.game,.081,b);
  assert.ok(fired.target.hp<1000);const release=b.sample(fired.target);
  assert.equal(release.phase,'release');assert.equal(release.bodyFrame,7,'The real fired settle pose outranks its additive hit flinch');
  assert.ok(release.hitStrength>0);assert.ok(release.recoilX>0);
});

test('sentry windup/hit saves restore exact phases, pause without mutation, and restored chase never invents a firing tail', () => {
  for(const mode of ['windup','hit','chase']){
    const {game,state,target}=arena('sentry',250),a=new EnemyAnimator();target.attackTimer=0;
    game.update(.001);a.beginFrame(state);advance(game,.3,a);
    if(mode==='hit'){game.attack(0);advance(game,.12,a);}
    if(mode==='chase')advance(game,.552,a);
    const record=JSON.parse(JSON.stringify(game.exportSave())),restored=createGame(5);
    assert.equal(restored.restoreSave(record),true);const b=new EnemyAnimator();b.beginFrame(restored.state);
    const other=restored.state.enemies[0],pose=b.sample(other),frozen=structuredClone(pose);
    if(mode==='chase'){assert.equal(pose.phase,'idle');assert.equal(pose.bodyFrame,0);assert.equal(b.actors.get(other.id).release,null);}
    else assert.deepEqual(pose,a.sample(target));
    for(let i=0;i<10;i++){
      b.beginFrame(restored.state);assert.deepEqual(b.sample(other),frozen);
      const quiet=b.sample(other,{reducedMotion:true});assert.equal(quiet.bodyFrame,pose.bodyFrame);assert.equal(quiet.progress,pose.progress);
      assert.equal(quiet.recoilX,0);assert.equal(quiet.recoilY,0);assert.equal(quiet.rotation,0);assert.equal(quiet.bob,0);
    }
    assert.deepEqual(restored.exportSave(),record);
    for(let step=0;step<12;step++){
      game.update(.02);restored.update(.02);a.beginFrame(state);b.beginFrame(restored.state);
      assert.deepEqual(restored.exportSave(),game.exportSave(),'Visual sampling changes neither damage, world clock, RNG, IDs nor saved state');
      if(mode!=='chase')assert.deepEqual(b.sample(other),a.sample(target));
    }
  }
});
