import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, BIOMES } from '../dist/engine.js';
import { EnemyAnimator, enemyPose } from '../dist/enemy-animation.js';

const TYPES=BIOMES.map(b=>b.bossType);
function scene(type,kind='volley',phase=1){
  const game=createGame(948);game.startRun();const index=TYPES.indexOf(type);if(index)game.newLevel(index);
  const s=game.state,b=s.boss;
  s.map.tiles=s.map.tiles.map((_,i)=>{const x=i%s.map.cols,y=Math.floor(i/s.map.cols);return x===0||y===0||x===s.map.cols-1||y===s.map.rows-1?1:0;});
  s.enemies=[];s.destructibles=[];s.pickups=[];s.projectiles=[];s.telegraphs=[];s.kills=s.quota;
  Object.assign(s.player,{x:200,y:200,facing:0,invulnerable:999});
  Object.assign(b,{state:'chase',x:kind==='slam'?280:400,y:200,actionTimer:0,attackCount:kind==='slam'&&type==='astralwarden'?2:0,
    hp:b.maxHp*(phase===1?1:phase===2?.5:.25),phase,vx:0,vy:0,level:1,difficulty:1});
  // Pin the old damage amount while testing its unchanged authoritative clock;
  // source-level and difficulty scaling have separate real RPG engine coverage.
  const animator=new EnemyAnimator();animator.beginFrame(s);
  return {game,s,b,animator};
}
function step(env,seconds){for(let r=seconds;r>1e-9;){const dt=Math.min(r,.01);env.game.update(dt);env.animator.beginFrame(env.s);r-=dt;}}
const pose=e=>e.animator.sample(e.b,{boss:true});
const profiles=[['forestwarden','slam',1],['forestwarden','charge',1],['drownedwarden','slam',1],['drownedwarden','charge',1],
  ['frostwarden','volley',1],['emberwarden','volley',1],...[1,2,3].flatMap(p=>[['astralwarden','volley',p],['astralwarden','slam',p]])];

test('all five Warden pose contracts select authored frames without replacing committed attacks with hit flinches',()=>{
  for(const type of TYPES){
    const b={type,id:1,hp:200,state:'chase',x:280,y:200,r:18,vx:0,vy:0,angle:0,flash:0};
    const player={x:200,y:200,r:12};
    assert.equal(enemyPose(b,{boss:true,player}).bodyFrame,0);assert.equal(enemyPose(b,{boss:true,player}).worldFacing,Math.PI);
    assert.deepEqual([0,1/7].map(time=>enemyPose({...b,vx:20},{boss:true,player,time}).bodyFrame),[1,2]);
    for(const [kind,timer,frame] of [['slam',.9,4],['slam',.4,5],['volley',.9,8],['volley',.4,9],['charge',.8,12]]){
      for(const quiet of [false,true]){
        const p=enemyPose({...b,state:'windup',attackType:kind,actionTimer:timer,angle:.7,flash:.08,hitAngle:0},{boss:true,player,reducedMotion:quiet});
        assert.equal(p.phase,'windup');assert.equal(p.bodyFrame,frame);assert.equal(p.worldFacing,.7);
        assert.equal(p.sx,1,'Authored Warden attacks retain rigid painted proportions under impact');assert.equal(p.sy,1);assert.equal(p.rotation,0);
        if(quiet){assert.equal(p.recoilX,0);assert.equal(p.sx,1);assert.equal(p.bob,0);}
      }
    }
    assert.equal(enemyPose({...b,state:'charging',actionTimer:.4,flash:.08,hitAngle:0},{boss:true}).bodyFrame,13);
    for(const [kind,early,late] of [['slam',6,7],['volley',10,11]])for(const [time,frame] of [[.02,early],[.12,late]]){
      const p=enemyPose({...b,flash:.08,hitAngle:0},{boss:true,time,release:{phase:'release',attackType:kind,angle:.7,startedAt:0}});
      assert.equal(p.bodyFrame,frame);assert.equal(p.phase,'release');assert.equal(p.worldFacing,.7);
    }
    assert.equal(enemyPose(b,{boss:true,time:.1,release:{phase:'recovery',attackType:'charge',angle:.7,startedAt:0}}).bodyFrame,14);
    assert.equal(enemyPose({...b,flash:.15,hitAngle:0},{boss:true}).bodyFrame,15);
    assert.equal(enemyPose({...b,flash:.04,hitAngle:0},{boss:true}).bodyFrame,3);
  }
});

test('forest and drowned slams keep their exact damage clock and authored contact/recovery despite an attempted parry',()=>{
  for(const type of ['forestwarden','drownedwarden']){
    const e=scene(type,'slam');e.s.player.invulnerable=0;step(e,.001);
    assert.equal(e.b.attackType,'slam');assert.equal(pose(e).bodyFrame,4);step(e,.51);assert.equal(pose(e).bodyFrame,5);
    step(e,.489);assert.equal(e.s.player.hp,100);assert.equal(e.game.parry(),true);step(e,.002);
    assert.equal(e.s.player.hp,100-(22+e.s.levelIndex*3));assert.equal(e.s.player.focusTime,0);
    assert.equal(pose(e).bodyFrame,6);assert.equal(pose(e).phase,'release');
    const hp=e.s.player.hp;step(e,.11);assert.equal(pose(e).bodyFrame,7);assert.equal(e.s.player.hp,hp);
    step(e,.11);assert.notEqual(pose(e).phase,'release');assert.equal(e.s.player.hp,hp);
  }
});

test('forest and drowned charges retain active art under parry and hit, then brake only at actual charge completion',()=>{
  for(const type of ['forestwarden','drownedwarden']){
    const e=scene(type,'charge');step(e,.001);assert.equal(pose(e).bodyFrame,12);
    step(e,.849);assert.equal(e.b.state,'windup');step(e,.002);assert.equal(e.b.state,'charging');assert.equal(pose(e).bodyFrame,13);
    step(e,.64);e.s.player.invulnerable=0;assert.equal(e.game.parry(),true);step(e,.045);
    assert.ok(e.s.player.focusTime>0);assert.equal(e.b.state,'charging');assert.equal(pose(e).bodyFrame,13);
    const hp=e.b.hp;assert.equal(e.game.special(),true);assert.ok(e.b.hp<hp);step(e,.001);
    assert.equal(pose(e).bodyFrame,13);assert.ok(pose(e).hitStrength>0);assert.notEqual(e.b.state,'staggered');
    step(e,.06);assert.equal(e.b.state,'chase');assert.equal(pose(e).bodyFrame,14);assert.equal(e.b.vx,0);assert.equal(e.b.vy,0);
    step(e,.21);assert.notEqual(pose(e).phase,'recovery');
  }
});

test('ranged Warden volleys release once with exact phase-specific counts and committed directions',()=>{
  for(const [type,phase,count] of [['frostwarden',1,3],['emberwarden',1,5],['astralwarden',1,5],['astralwarden',2,7],['astralwarden',3,17]]){
    const e=scene(type,'volley',phase);step(e,.001);assert.equal(e.b.attackType,'volley');assert.equal(pose(e).bodyFrame,8);
    const facing=e.b.angle;step(e,.51);assert.equal(pose(e).bodyFrame,9);step(e,.489);assert.equal(e.s.projectiles.length,0);
    step(e,.002);assert.equal(e.s.projectiles.length,count);assert.equal(pose(e).bodyFrame,10);
    const fan=e.s.projectiles.filter(p=>p.kind!=='star');
    assert.equal(fan.length,type==='astralwarden'?3+phase*2:count);
    for(let i=0;i<fan.length;i++){
      const expected=facing+(i-(fan.length-1)/2)*.16,actual=Math.atan2(fan[i].vy,fan[i].vx);
      assert.ok(Math.abs(Math.atan2(Math.sin(actual-expected),Math.cos(actual-expected)))<1e-8);
    }
    e.s.player.y+=30;assert.equal(pose(e).worldFacing,facing);
    step(e,.11);assert.equal(pose(e).bodyFrame,11);assert.equal(e.s.projectiles.length,count);
    step(e,.11);assert.notEqual(pose(e).phase,'release');assert.equal(e.s.projectiles.length,count);
  }
});

test('every third Astral attack is a real slam in all three health phases, without spawning a volley',()=>{
  for(const phase of [1,2,3]){
    const e=scene('astralwarden','slam',phase);e.s.player.invulnerable=0;step(e,.001);
    assert.equal(e.b.phase,phase);assert.equal(e.b.attackCount,3);assert.equal(e.b.attackType,'slam');assert.equal(pose(e).bodyFrame,4);
    step(e,.999);assert.equal(e.s.projectiles.length,0);assert.equal(e.s.player.hp,100);assert.equal(e.game.parry(),true);step(e,.002);
    assert.equal(pose(e).bodyFrame,6);assert.equal(e.s.projectiles.length,0);
    assert.equal(e.s.player.hp,66);assert.equal(e.s.player.focusTime,0,'Astral ground slams also ignore directional parry');
    step(e,.11);assert.equal(pose(e).bodyFrame,7);
  }
});

test('ranged Warden damage waits for projectile collision and a successful bolt parry never staggers the caster',()=>{
  for(const[type,phase]of[['frostwarden',1],['emberwarden',1],['astralwarden',3]])for(const defend of[false,true]){
    const e=scene(type,'volley',phase);e.s.player.invulnerable=0;step(e,.001);step(e,1.002);
    assert.equal(pose(e).bodyFrame,10);assert.equal(e.s.player.hp,100,'The authored release itself does not damage at range');
    const nearest=()=>Math.min(...e.s.projectiles.map(p=>Math.hypot(p.x-e.s.player.x,p.y-e.s.player.y)));
    for(let i=0;i<300&&nearest()>55;i++)step(e,.005);
    assert.equal(e.s.player.hp,100);if(defend)assert.equal(e.game.parry(),true);
    for(let i=0;i<100&&e.s.player.hp===100&&e.s.player.focusTime===0;i++)step(e,.005);
    assert.equal(e.s.player.hp,defend?100:100-(12+e.s.levelIndex*2));
    assert.equal(e.s.player.focusTime>0,defend);assert.notEqual(e.b.state,'staggered');
    assert.equal(e.b.hp,e.b.maxHp*(phase===3?.25:1));
  }
});

test('actual resting Warden damage flinches then settles, while an in-flight windup retains its attack pose',()=>{
  for(const type of TYPES)for(const committed of [false,true]){
    const kind=['forestwarden','drownedwarden'].includes(type)?'slam':'volley',e=scene(type,kind);
    e.b.x=250;e.b.actionTimer=committed?0:100;step(e,.001);
    const hp=e.b.hp;e.game.attack(0);step(e,.081);
    assert.equal(e.b.hp,hp-22);assert.equal(e.b.hitKind,'damage');assert.equal(e.b.hitAngle,0);
    assert.equal(pose(e).bodyFrame,committed?kind==='slam'?4:8:15);
    if(committed)assert.equal(pose(e).phase,'windup');else{step(e,.11);assert.equal(pose(e).bodyFrame,3);}
  }
});

test('all real Warden timelines pause and JSON-restore without HP, projectile, RNG or save-state drift',()=>{
  for(const [type,kind,phase] of profiles){
    const a=scene(type,kind,phase);step(a,.001);step(a,.3);
    const record=JSON.parse(JSON.stringify(a.game.exportSave())),game=createGame(77);assert.equal(game.restoreSave(record),true);
    const b={game,s:game.state,b:game.state.boss,animator:new EnemyAnimator()};b.animator.beginFrame(b.s);
    const frozen=pose(b);assert.deepEqual(frozen,pose(a));
    for(let i=0;i<6;i++){
      b.animator.beginFrame(b.s);assert.deepEqual(pose(b),frozen);
      const quiet=b.animator.sample(b.b,{boss:true,reducedMotion:true});assert.equal(quiet.bodyFrame,frozen.bodyFrame);
      assert.equal(quiet.worldFacing,frozen.worldFacing);assert.equal(quiet.recoilX,0);assert.equal(quiet.rotation,0);assert.equal(quiet.bob,0);
    }
    assert.deepEqual(b.game.exportSave(),record);
    for(let i=0;i<45;i++){
      step(a,.02);step(b,.02);assert.deepEqual(b.game.exportSave(),a.game.exportSave());assert.deepEqual(pose(b),pose(a));
    }
  }
});

test('a first restored chase does not invent a completed Warden attack from cooldown or phase',()=>{
  for(const [type,kind,phase] of profiles){
    const e=scene(type,kind,phase);step(e,.001);step(e,kind==='charge'?1.56:1.002);
    const record=JSON.parse(JSON.stringify(e.game.exportSave())),game=createGame(88);assert.equal(game.restoreSave(record),true);
    const fresh=new EnemyAnimator();fresh.beginFrame(game.state);const p=fresh.sample(game.state.boss,{boss:true});
    assert.ok([0,1,2].includes(p.bodyFrame));assert.notEqual(p.phase,'release');assert.notEqual(p.phase,'recovery');
  }
});
