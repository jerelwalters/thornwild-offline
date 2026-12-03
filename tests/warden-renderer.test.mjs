import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Renderer } from '../dist/renderer.js';
import { HeroAnimator } from '../dist/animation.js';
import { EnemyAnimator } from '../dist/enemy-animation.js';
import { createGame, BIOMES } from '../dist/engine.js';
import { WARDEN_ART } from '../dist/warden-art.js';
import { ENEMY_ART } from '../dist/enemy-art.js';

const TYPES=BIOMES.map(b=>b.bossType);
// Independent alpha>100 neutral-body heights supplied by the accepted artwork
// measurements, rather than derived back from production pixelScale.
const NEUTRAL_HEIGHTS={forestwarden:242,frostwarden:255,emberwarden:208,drownedwarden:268,astralwarden:299};
const near=(a,b,label)=>assert.ok(Math.abs(a-b)<1e-7,`${label}: ${a} vs ${b}`);
const point=(m,x,y)=>({x:m[0]*x+m[2]*y+m[4],y:m[1]*x+m[3]*y+m[5]});
function recorder(){
  let m=[1,0,0,1,0,0],stack=[],path=[];const images=[],paints=[];
  const ctx=new Proxy({filter:'none',globalAlpha:1,
    save(){stack.push({m:[...m],filter:this.filter,alpha:this.globalAlpha,fill:this.fillStyle,stroke:this.strokeStyle});},
    restore(){assert.ok(stack.length);const s=stack.pop();m=s.m;this.filter=s.filter;this.globalAlpha=s.alpha;this.fillStyle=s.fill;this.strokeStyle=s.stroke;},
    transform(a,b,c,d,e,f){const[A,B,C,D,E,F]=m;m=[A*a+C*b,B*a+D*b,A*c+C*d,B*c+D*d,A*e+C*f+E,B*e+D*f+F];},
    setTransform(...v){m=v;},translate(x,y){this.transform(1,0,0,1,x,y);},scale(x,y){this.transform(x,0,0,y,0,0);},
    rotate(a){this.transform(Math.cos(a),Math.sin(a),-Math.sin(a),Math.cos(a),0,0);},
    beginPath(){path=[];},ellipse(x,y,rx,ry){path.push({kind:'ellipse',x,y,rx,ry});},arc(x,y,r,start,end){path.push({kind:'arc',x,y,r,start,end});},
    fill(){paints.push({kind:'fill',path:[...path],m:[...m],color:this.fillStyle});},stroke(){paints.push({kind:'stroke',path:[...path],m:[...m],color:this.strokeStyle});},
    fillRect(x,y,w,h){paints.push({kind:'rect',x,y,w,h,m:[...m],color:this.fillStyle});},createLinearGradient(){return{addColorStop(){}};},
    drawImage(sheet,...v){const[sx,sy,sw,sh,dx,dy,dw,dh]=v.length===8?v:[0,0,sheet.width,sheet.height,v[0],v[1],v[2]??sheet.width,v[3]??sheet.height];
      assert.ok([sx,sy,sw,sh,dx,dy,dw,dh,...m].every(Number.isFinite));images.push({sheet,sx,sy,sw,sh,dx,dy,dw,dh,m:[...m],filter:this.filter});},
  },{get:(target,key)=>key in target?target[key]:()=>{}});
  return{ctx,images,paints,reset(dpr=1){m=[dpr,0,0,dpr,0,0];stack=[];path=[];images.length=0;paints.length=0;ctx.filter='none';},
    balanced(dpr){assert.equal(stack.length,0);[dpr,0,0,dpr,0,0].forEach((v,i)=>near(m[i],v,'Caller transform restored'));}};
}
function rendererFor(s,rec,camera=0,dpr=1,quiet=false){
  const r=Object.create(Renderer.prototype);Object.assign(r,{ctx:rec.ctx,canvas:{dataset:{}},width:1200,height:900,
    angle:camera,targetAngle:camera,dpr,reducedMotion:quiet,introOffset:0,time:0,animator:new HeroAnimator(),enemyAnimator:new EnemyAnimator(),
    enemyTelemetry:[],drawList:[],drawPool:[],atlas:{width:1024,height:1024},expansion:{width:1024,height:1024},
    enemySheets:Object.fromEntries(Object.entries(ENEMY_ART).map(([type,a])=>[type,{type,width:a.width,height:a.height}]))});
  r.transform(s);r.enemyAnimator.beginFrame(s);return r;
}
function scene(type,kind='volley',phase=1){
  const game=createGame(951);game.startRun();const i=TYPES.indexOf(type);if(i)game.newLevel(i);const s=game.state,b=s.boss;
  s.map.tiles=s.map.tiles.map((_,i)=>{const x=i%s.map.cols,y=Math.floor(i/s.map.cols);return x===0||y===0||x===s.map.cols-1||y===s.map.rows-1?1:0;});
  s.enemies=[];s.destructibles=[];s.pickups=[];s.projectiles=[];s.telegraphs=[];s.kills=s.quota;
  Object.assign(s.player,{x:200,y:200,facing:0,invulnerable:999});
  Object.assign(b,{state:'chase',x:kind==='slam'?280:400,y:200,actionTimer:0,vx:0,vy:0,phase,
    hp:b.maxHp*(phase===1?1:phase===2?.5:.25),attackCount:kind==='slam'&&type==='astralwarden'?2:0});return{game,s,b};
}
function advance(e,seconds,r){for(let left=seconds;left>1e-9;){const dt=Math.min(left,.01);e.game.update(dt);r?.enemyAnimator.beginFrame(e.s);left-=dt;}}
function registeredFoot(draw,art){return point(draw.m,draw.dx+draw.dw*(art.origin[0]-art.rect[0])/art.rect[2],draw.dy+draw.dh*(art.origin[1]-art.rect[1])/art.rect[3]);}
const profiles=[['forestwarden','slam',1],['forestwarden','charge',1],['drownedwarden','slam',1],['drownedwarden','charge',1],
  ['frostwarden','volley',1],['emberwarden','volley',1],...[1,2,3].flatMap(p=>[['astralwarden','volley',p],['astralwarden','slam',p]])];

test('all five Warden atlases register sixteen complete real-PNG source regions and finite ground anchors',()=>{
  assert.deepEqual(Object.keys(WARDEN_ART).sort(),[...TYPES].sort());
  for(const[type,art]of Object.entries(WARDEN_ART)){
    assert.deepEqual(ENEMY_ART[type],art,'Production enemy registrations include the same Warden descriptor');
    const png=readFileSync(new URL(`../dist/assets/enemy-${type}.png`,import.meta.url));assert.equal(png.toString('ascii',12,16),'IHDR');
    assert.equal(png.readUInt32BE(16),art.width);assert.equal(png.readUInt32BE(20),art.height);assert.equal(art.frames.length,16);
    assert.ok(Number.isFinite(art.pixelScale)&&art.pixelScale>0);
    near(art.pixelScale*NEUTRAL_HEIGHTS[type],118,'Independent neutral-body height keeps the intended world scale');
    const regions=new Set();for(const{rect:[x,y,w,h],origin}of art.frames){
      assert.ok([x,y,w,h].every(Number.isInteger));assert.ok(x>=0&&y>=0&&w>0&&h>0&&x+w<=art.width&&y+h<=art.height);
      assert.equal(origin.length,2);assert.ok(origin.every(Number.isFinite));regions.add([x,y,w,h].join(','));
    }assert.equal(regions.size,16,'Every authored pose has its own complete source region');
  }
});

test('all eighty Warden poses preserve registration, shadows and world recoil across camera, DPR, flip and reduced motion',(t)=>{
  const game=createGame(952),rec=recorder();let count=0;
  for(const[type,art]of Object.entries(WARDEN_ART))for(const frame of art.frames)for(const camera of[0,.5,1])for(const dpr of[1,2])for(const flip of[false,true])for(const quiet of[false,true]){
    const r=rendererFor(game.state,rec,camera,dpr,quiet),x=580,y=420,dx=quiet?0:3,dy=quiet?0:-2,bob=quiet?0:1.5;
    rec.reset(dpr);r.sprite(type,x,y,148,{grounded:true,flip,recoilX:dx,recoilY:dy,bob,rotation:quiet?0:.08,sx:quiet?1:1.1,sy:quiet?1:.9,
      art:frame,sheet:r.enemySheets[type],pixelScale:art.pixelScale});
    assert.equal(rec.images.length,1);const body=rec.images[0];assert.deepEqual([body.sx,body.sy,body.sw,body.sh],frame.rect);
    near(body.dw,frame.rect[2]*art.pixelScale*r.scale,'Uniform source width');near(body.dh,frame.rect[3]*art.pixelScale*r.scale,'Uniform source height');
    const foot=registeredFoot(body,frame),expected=r.project(x+dx,y+dy);near(foot.x,expected.x*dpr,'Body ground follows projected world recoil x');near(foot.y,(expected.y-bob*r.scale)*dpr,'Body ground follows projected world recoil y');
    assert.equal(body.m[0]*body.m[3]-body.m[1]*body.m[2]<0,flip);
    const shadow=rec.paints.find(p=>p.path?.[0]?.kind==='ellipse'),anchor=r.project(x,y),p=point(shadow.m,shadow.path[0].x,shadow.path[0].y);
    near(p.x,anchor.x*dpr,'Shadow stays at collider x');near(p.y,(anchor.y-2)*dpr,'Shadow stays at collider y');rec.balanced(dpr);count++;
  }
  assert.equal(count,1920);t.diagnostic(count+' complete Warden poses retain source, ground, mirror and shadow transforms');
});

test('real Warden flinch and settle frames move the body while HP and shadow remain at their physics anchors',(t)=>{
  let count=0;for(const type of TYPES){
    const e=scene(type);e.b.x=250;e.b.actionTimer=100;e.game.attack(0);advance(e,.081);
    for(const[delay,frame]of[[0,15],[.11,3]]){
      advance(e,delay);assert.ok(e.b.hp<e.b.maxHp);assert.equal(e.b.hitKind,'damage');assert.equal(e.b.hitAngle,0);
      for(const camera of[0,.5,1])for(const dpr of[1,2])for(const quiet of[false,true]){
        const rec=recorder(),r=rendererFor(e.s,rec,camera,dpr,quiet),before=e.game.exportSave();
        const pose=r.enemyAnimator.sample(e.b,{boss:true,reducedMotion:quiet});assert.equal(pose.bodyFrame,frame);
        rec.reset(dpr);r.drawObject({kind:'boss',value:e.b},e.s,{});const body=rec.images.find(i=>i.sheet===r.enemySheets[type]);assert.ok(body);
        assert.deepEqual([body.sx,body.sy,body.sw,body.sh],WARDEN_ART[type].frames[frame].rect);
        const foot=registeredFoot(body,WARDEN_ART[type].frames[frame]),expected=r.project(e.b.x+pose.recoilX,e.b.y+pose.recoilY),anchor=r.project(e.b.x,e.b.y);
        near(foot.x,expected.x*dpr,'Real impact recoil x');near(foot.y,(expected.y-pose.bob*r.scale)*dpr,'Real impact recoil y');
        if(quiet)assert.equal(pose.recoilX,0);else assert.ok(pose.recoilX>0);
        const shadow=rec.paints.find(p=>p.path?.[0]?.kind==='ellipse'),ground=point(shadow.m,shadow.path[0].x,shadow.path[0].y);
        near(ground.x,anchor.x*dpr,'Hit shadow anchored x');near(ground.y,(anchor.y-2)*dpr,'Hit shadow anchored y');
        const bar=rec.paints.find(p=>p.kind==='rect'&&p.color==='#e4b578');assert.ok(bar);const width=Math.max(32,148*r.scale*.62),p=point(bar.m,bar.x,bar.y);
        near(p.x,(anchor.x-width/2)*dpr,'HP bar anchored x');near(p.y,(anchor.y-148*r.scale*.8)*dpr,'HP bar anchored y');
        assert.deepEqual(e.game.exportSave(),before);rec.balanced(dpr);count++;
      }
    }
  }t.diagnostic(count+' actual Warden impact/settle source and anchor cases');
});

test('every naturally reachable Warden attack draws its committed authored windup, release or active/brake pipeline',()=>{
  for(const[type,kind,phase]of profiles){
    const e=scene(type,kind,phase),rec=recorder(),r=rendererFor(e.s,rec,1,2);
    const check=frame=>{const before=e.game.exportSave();rec.reset(2);r.drawObject({kind:'boss',value:e.b},e.s,{});
      const body=rec.images.find(i=>i.sheet===r.enemySheets[type]);assert.ok(body);assert.deepEqual([body.sx,body.sy,body.sw,body.sh],WARDEN_ART[type].frames[frame].rect);
      assert.deepEqual(e.game.exportSave(),before);rec.balanced(2);};
    check(0);advance(e,.001,r);check(kind==='charge'?12:kind==='slam'?4:8);
    const duration=kind==='charge'?.85:1;advance(e,duration*.51,r);check(kind==='charge'?12:kind==='slam'?5:9);
    advance(e,duration*.49+.002,r);check(kind==='charge'?13:kind==='slam'?6:10);
    if(kind==='charge'){advance(e,.701,r);check(14);}else{advance(e,.11,r);check(kind==='slam'?7:11);}
    advance(e,.21,r);assert.ok([0,1,2].includes(r.enemyAnimator.sample(e.b,{boss:true}).bodyFrame));
  }
});

async function loadActualImages(renderer,wrong=null){
  const previous=globalThis.Image,loaded=[];globalThis.Image=class{set src(path){const png=readFileSync(new URL(path,new URL('../dist/',import.meta.url)));
    this.width=png.readUInt32BE(16);this.height=png.readUInt32BE(20);this.path=path;if(path===`./assets/enemy-${wrong}.png`)this.height++;
    loaded.push(path);queueMicrotask(()=>this.onload());}};
  try{await renderer.load();return loaded;}finally{if(previous===undefined)delete globalThis.Image;else globalThis.Image=previous;}
}

test('production loading reads each real Warden PNG and rejects registration dimension drift',async()=>{
  const r=Object.create(Renderer.prototype),loaded=await loadActualImages(r);
  for(const type of TYPES){assert.ok(loaded.includes(`./assets/enemy-${type}.png`));assert.equal(r.enemySheets[type].width,WARDEN_ART[type].width);
    await assert.rejects(loadActualImages(Object.create(Renderer.prototype),type),new RegExp(`Enemy artwork registration mismatch: ${type}`));}
});

test('full Warden renders preserve exact saves and replay independently of renderer clocks through real attack releases',async()=>{
  const assets=Object.create(Renderer.prototype);await loadActualImages(assets);
  for(const[type,kind,phase]of profiles){
    const e=scene(type,kind,phase);advance(e,.001);advance(e,.3);
    const record=JSON.parse(JSON.stringify(e.game.exportSave())),game=createGame(99);assert.equal(game.restoreSave(record),true);
    const aRec=recorder(),bRec=recorder(),a=rendererFor(e.s,aRec,1,2),b=rendererFor(game.state,bRec,1,2);
    for(const r of[a,b])for(const key of['atlas','ground','heroes','expansion','terrains','animationSheet','weapons','sideWalkSheet','sideIdle','verticalWalkSheet','combatSheets','enemySheets'])r[key]=assets[key];
    a.time=700;b.time=0;
    for(let step=0;step<40;step++){
      const before=e.game.exportSave();aRec.reset(2);bRec.reset(2);a.render(e.s,0);b.render(game.state,0);
      assert.deepEqual(e.game.exportSave(),before);assert.deepEqual(game.exportSave(),before);
      const body=rec=>rec.images.filter(i=>i.sheet===assets.enemySheets[type]);assert.equal(body(aRec).length,1);
      assert.deepEqual(body(aRec),body(bRec),'Saved world clocks drive the same painted pose despite unrelated render clocks');
      aRec.balanced(2);bRec.balanced(2);e.game.update(.025);game.update(.025);assert.deepEqual(game.exportSave(),e.game.exportSave());
    }
  }
});
