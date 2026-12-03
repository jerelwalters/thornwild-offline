import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, WEAPONS } from '../dist/engine.js';
import { awardExperience, collectLoot, xpForLevel, MAX_XP, MAX_INVENTORY, validateProfile } from '../dist/progression.js';

const copy = value => structuredClone(value);
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-6,`${a} differs from ${b}`);
function advance(game,seconds,input={}) { for(let left=seconds;left>1e-9;){const dt=Math.min(.01,left);game.update(dt,input);left-=dt;} }
function arena(game=createGame(815)) {
  game.startRun();const s=game.state,p=s.player,originals=s.enemies;
  s.map.tiles=s.map.tiles.map((_,i)=>i%s.map.cols===0||i%s.map.cols===s.map.cols-1||i<s.map.cols||i>=s.map.cols*(s.map.rows-1)?1:0);
  s.enemies=[];s.destructibles=[];s.pickups=[];s.projectiles=[];s.effects=[];s.telegraphs=[];
  Object.assign(p,{x:200,y:200,facing:0,invulnerable:999});return {game,s,p,originals};
}
function target(scene,index=0,values={}) {
  const enemy=scene.originals[index];Object.assign(enemy,{type:'slime',x:260+index*50,y:200,r:12,hp:1000,maxHp:1000,state:'curled',curlTime:100,attackTimer:100,vx:0,vy:0,flash:0,...values});
  scene.s.enemies.push(enemy);return enemy;
}
function giveItems(game,items,copper=0) {
  const result=collectLoot(game.state.profile,{copper,items});assert.equal(result.ok,true);game.state.profile=result.profile;return result.itemIds;
}
const sword=(level=1,materialTier=1,sockets=1)=>({kind:'weapon',family:'sword',level,materialTier,rarity:'common',sockets:Array(sockets).fill(null)});
const armor=(level=1,sockets=1)=>({kind:'armor',level,materialTier:1,rarity:'common',sockets:Array(sockets).fill(null)});
const power=(powerId,level=1)=>({kind:'power',powerId,level});

test('ready profile commands save as v2 and persistent progress survives fresh expeditions while run supplies reset',()=>{
  const game=createGame(816);assert.equal(game.exportSave().version,2);assert.equal(game.state.status,'ready');
  const keen=game.buyDemo('keen-prism');assert.equal(keen.ok,true);assert.equal(game.socketPower('starter-sword',0,keen.itemId).ok,true);
  assert.equal(game.buyDemo('moss-thread').ok,true);assert.equal(game.equipCosmetic('moss-thread').ok,true);
  const scene=arena(game),enemy=target(scene,0,{x:245,hp:1,maxHp:1});
  const crate={...scene.originals[1],id:scene.originals[1].id,type:'crate',x:245,y:200,r:14,hp:1,maxHp:1,requiredTier:1,flash:0};
  scene.s.destructibles=[crate];assert.equal(game.attack(),true);advance(game,.09);
  assert.equal(enemy.hp,0);assert.equal(scene.s.profile.characterXP,10);assert.equal(scene.s.profile.gatheringXP,3);
  const profile=game.getProfile();scene.p.resources.wood=0;scene.p.relics=['heartwood'];scene.p.bonuses.maxHp=20;
  game.startRun({difficulty:3});assert.deepEqual(game.getProfile(),profile);assert.equal(game.state.kills,0);
  assert.deepEqual(game.state.player.resources,{wood:8,stone:6,ore:0,food:2});assert.deepEqual(game.state.player.relics,[]);
  assert.equal(game.state.profile.activeCosmetic,'moss-thread');assert.equal(game.state.player.gatheringXP,3);assert.equal(game.state.difficulty,3);
  const restored=createGame(1),record=JSON.parse(JSON.stringify(game.exportSave()));assert.equal(restored.restoreSave(record),true);assert.deepEqual(restored.exportSave(),record);
  const before=game.exportSave();assert.equal(game.startRun({difficulty:6}),false);assert.deepEqual(game.exportSave(),before);
});

test('spawn levels and difficulty are latched, new expeditions follow character level and every weapon caps at150',()=>{
  for(const weapon of Object.keys(WEAPONS)){
    const game=createGame(817);game.state.profile=awardExperience(game.state.profile,{characterXP:MAX_XP-1,weapon,weaponXP:MAX_XP-1}).profile;
    const scene=arena(game);game.switchWeapon(weapon);assert.equal(scene.s.expeditionLevel,149);
    const enemy=target(scene,0,{x:245,hp:1,maxHp:1});assert.equal(enemy.level,149);
    assert.equal(game.attack(),true);advance(game,.5);assert.equal(scene.s.profile.characterXP,MAX_XP);assert.equal(scene.s.profile.weaponXP[weapon],MAX_XP);
    assert.equal(scene.s.boss.level,149,'Level-up cannot rescale a living warden');
    game.startRun({difficulty:5});assert.equal(game.state.expeditionLevel,150);assert.ok(game.state.enemies.every(e=>e.level===150&&e.difficulty===5));
    game.newLevel(4);assert.equal(game.state.boss.level,150);assert.equal(game.state.profile.characterXP,MAX_XP);
  }
});

test('a level100 warden drops level100 gear and power plus coins, and the independent loot stream leaves world RNG intact',()=>{
  const game=createGame(818);game.state.profile=awardExperience(game.state.profile,{characterXP:xpForLevel(100)}).profile;
  const {s,p}=arena(game);s.kills=s.quota;Object.assign(s.boss,{state:'chase',x:280,y:200,hp:1,maxHp:1,actionTimer:100});
  const before=game.exportSave();assert.equal(s.boss.level,100);assert.equal(game.attack(),true);advance(game,.09);
  const drop=s.pickups.find(pickup=>pickup.type==='loot');assert.ok(drop);assert.equal(drop.loot.items.length,2);assert.ok(drop.loot.items.every(item=>item.level===100));
  assert.ok(drop.loot.items.some(item=>item.kind==='power'));assert.ok(drop.loot.copper>0);
  assert.equal(game.exportSave().rngState,before.rngState,'Boss gear generation never consumes the procedural-world RNG');
  near(s.profile.weaponXP.sword,2000);assert.equal(s.profile.characterXP,before.state.profile.characterXP+5000);
  const saved=JSON.parse(JSON.stringify(game.exportSave())),loaded=createGame(2);assert.equal(loaded.restoreSave(saved),true);assert.deepEqual(loaded.exportSave(),saved);
  const expected=copy(drop.loot);p.x=drop.x;p.y=drop.y;game.update(.01);
  assert.equal(s.profile.wallet.copper,expected.copper);assert.equal(s.profile.inventory.length,7);assert.ok(s.profile.inventory.slice(5).every(item=>item.level===100));
  const wallet=s.profile.wallet.copper;game.update(.01);assert.equal(s.profile.wallet.copper,wallet,'Repeated pickup updates cannot grant the same drop twice');
});

test('actual weapon damage earns proportional source-level practice without overkill, props or harmless shell training',()=>{
  for(const weapon of Object.keys(WEAPONS)){
    const scene=arena(),{game,s,p}=scene;game.switchWeapon(weapon);const enemy=target(scene,0,{level:100,hp:100,maxHp:100});
    game.attack();const action=p.attackAction,damage=action.damage;advance(game,.3);
    near(enemy.hp,100-damage);near(s.profile.weaponXP[weapon],10*100*damage/100);assert.equal(action.damage,damage,'Rank-up cannot increase the committed action');
    for(const other of Object.keys(WEAPONS).filter(type=>type!==weapon))assert.equal(s.profile.weaponXP[other],0);
  }
  const scene=arena(),shell=target(scene,0,{type:'shellback',state:'chase',x:250,r:15,level:100});
  scene.game.attack();advance(scene.game,.09);assert.equal(shell.state,'curled');assert.equal(scene.s.profile.weaponXP.sword,0);assert.equal(scene.s.profile.characterXP,0);
});

test('same-family gear changes clear waiting taps but preserve current damage, material, aim and already-released arrows',()=>{
  const scene=arena(),{game,s,p}=scene;game.switchWeapon('bow');const enemy=target(scene,0,{x:330});
  const [id]=giveItems(game,[{...sword(100,4),family:'bow'}]);game.attack();game.attack();game.attack();
  const committed=copy(p.attackAction);assert.equal(p.attackQueue.length,2);
  assert.equal(game.equipGear('starter-bow').ok,true);assert.equal(p.attackQueue.length,2,'Same-item reselection is a no-op for queued intent');
  assert.equal(game.equipGear(id).ok,true);assert.equal(p.attackQueue.length,0);assert.equal(p.weaponTier,4);assert.deepEqual(p.attackAction,committed);
  advance(game,committed.contactTime+.001);const arrow=s.projectiles.find(item=>item.owner==='player');assert.ok(arrow);
  assert.equal(arrow.damage,committed.damage);assert.equal(arrow.tier,1);near(Math.atan2(arrow.vy,arrow.vx),committed.angle);
  const frozen=copy(arrow);game.switchWeapon('sword');assert.deepEqual(arrow,frozen);advance(game,.3);
  assert.ok(enemy.hp<1000);assert.ok(s.profile.weaponXP.bow>0);assert.equal(s.profile.weaponXP.sword,0);
});

test('Heart Seed and armor swapping clamp HP without healing, while equipped Flow Knot really improves stamina regeneration',()=>{
  const game=createGame(819);game.startRun();const p=game.state.player;
  const heart=game.buyDemo('heart-seed');assert.equal(heart.ok,true);p.hp=50;
  for(let i=0;i<5;i++){
    assert.equal(game.socketPower('starter-armor',0,heart.itemId).ok,true);assert.equal(p.maxHp,108);assert.equal(p.hp,50);
    assert.equal(game.socketPower('starter-armor',0,null).ok,true);assert.equal(p.maxHp,100);assert.equal(p.hp,50);
  }
  const [id]=giveItems(game,[armor(100)]);game.equipGear(id);p.hp=p.maxHp;game.equipGear('starter-armor');assert.equal(p.hp,100);game.equipGear(id);assert.equal(p.hp,100);
  const a=arena().game,b=arena().game;giveItems(b,[],200);const flow=b.buyDemo('flow-knot');assert.equal(flow.ok,true);b.socketPower('starter-sword',0,flow.itemId);
  for(const g of [a,b]){g.state.player.stamina=50;g.state.player.staminaRegenDelay=0;}
  advance(a,.5);advance(b,.5);near(b.state.player.stamina-a.state.player.stamina,.5);
});

test('Ward Shell changes real incoming contact damage, not only displayed resistance',()=>{
  const scene=arena(),{game,p}=scene;const [armorId,wardId]=giveItems(game,[armor(100),power('ward-shell',100)]);
  game.equipGear(armorId);game.socketPower(armorId,0,wardId);const enemy=target(scene,0,{type:'shellback',state:'chase',x:220,r:15,level:100});
  p.hp=p.maxHp;p.invulnerable=0;const initial=p.hp;game.update(.001);const guarded=initial-p.hp;
  game.socketPower(armorId,0,null);p.hp=p.maxHp;p.invulnerable=0;const next=p.hp;game.update(.001);const unguarded=next-p.hp;
  assert.ok(guarded<unguarded);assert.equal(enemy.state,'chase');assert.ok(p.hp>0);
});

test('selected original spells create and land their real projectiles with costs, cooldowns and latched effects',()=>{
  const scene=arena(),{game,s,p}=scene;const first=target(scene,0),second=target(scene,1);
  game.grantDemoGems(100);game.buyDemo('socket-expansion');const cinder=game.buyDemo('cinder-sigil'),storm=game.buyDemo('storm-prism');
  game.socketPower('starter-sword',0,cinder.itemId);game.socketPower('starter-sword',1,storm.itemId);game.selectPower(cinder.itemId);
  assert.equal(game.special(),true);assert.equal(p.stamina,82);assert.equal(p.specialCooldown,5);const orb=s.projectiles[0];
  assert.equal(orb.spellId,'cinder-bolt');assert.equal(orb.kind,'orb');const damage=orb.damage;
  const stamina=p.stamina;assert.equal(game.special(),false);assert.equal(p.stamina,stamina);assert.equal(s.projectiles.length,1);
  game.selectPower(storm.itemId);assert.equal(orb.damage,damage);assert.equal(orb.spellId,'cinder-bolt');advance(game,.2);near(first.hp,1000-damage);
  advance(game,5);assert.equal(game.special(),true);assert.equal(p.specialCooldown,6);const wave=s.projectiles.find(item=>item.spellId==='storm-lance');assert.ok(wave);assert.equal(wave.pierce,2);
  const a=first.hp,b=second.hp;advance(game,.3);assert.ok(first.hp<a&&second.hp<b,'The selected piercing spell can hit both actual creatures');
  assert.ok(s.profile.weaponXP.sword>0);
});

test('full inventory preserves uncollected level-matched loot and its currency until space exists',()=>{
  const game=createGame(820);giveItems(game,Array.from({length:MAX_INVENTORY-5},()=>power('flow-knot')));
  const {s,p}=arena(game);s.kills=s.quota;Object.assign(s.boss,{state:'chase',x:245,y:200,hp:1,maxHp:1,actionTimer:100});
  game.attack();advance(game,.09);const drop=s.pickups.find(item=>item.type==='loot');assert.ok(drop);assert.equal(drop.blocked,true);
  assert.equal(s.profile.inventory.length,MAX_INVENTORY);assert.equal(s.profile.wallet.copper,0);const bundle=copy(drop.loot);
  advance(game,.2);assert.deepEqual(drop.loot,bundle);assert.equal(s.profile.wallet.copper,0);
  const first=s.profile.inventory.at(-1).id,second=s.profile.inventory.at(-2).id,cursor=s.profile.nextItemId;
  assert.equal(game.salvageItem(first).ok,true);assert.equal(game.salvageItem(second).ok,true);
  assert.equal(s.profile.nextItemId,cursor);assert.equal(s.profile.wallet.copper,10);
  game.update(.01);assert.equal(s.profile.inventory.length,MAX_INVENTORY);assert.equal(s.profile.wallet.copper,bundle.copper+10);assert.ok(!s.pickups.includes(drop));
});

test('v2 rejects corrupt profile, source levels and optional spell metadata atomically and resumes exact world/profile state',()=>{
  const scene=arena(),{game,s}=scene;game.buyDemo('cinder-sigil');game.socketPower('starter-sword',0,'item-1');game.selectPower('item-1');game.special();
  const valid=JSON.parse(JSON.stringify(game.exportSave())),loaded=createGame(821);assert.equal(loaded.restoreSave(valid),true);assert.deepEqual(loaded.exportSave(),valid);
  for(const edit of [r=>r.state.profile.wallet.gems=-1,r=>r.state.boss.level=151,r=>r.state.profile.equipped.armor='missing',r=>r.state.player.weaponTier=2,r=>r.state.player.armorTier=2,r=>r.state.projectiles[0].spellId='unknown',r=>r.state.projectiles[0].color='rgba(bad)']){
    const bad=copy(valid);edit(bad);const before=loaded.exportSave();assert.equal(loaded.restoreSave(bad),false);assert.deepEqual(loaded.exportSave(),before);
  }
  for(let i=0;i<20;i++){game.update(.017,{moveX:.3});loaded.update(.017,{moveX:.3});assert.deepEqual(loaded.exportSave(),game.exportSave());}
  valid.state.profile.wallet.gems=999;assert.notEqual(loaded.state.profile.wallet.gems,999);const detached=loaded.getProfile();detached.wallet.gems=888;assert.notEqual(loaded.state.profile.wallet.gems,888);
});

test('individual gear level-up requires a forge during play, leaves a committed attack unchanged and cannot heal by armor swaps',()=>{
  const game=createGame(822);giveItems(game,[],2000);
  assert.equal(game.upgradeItem('starter-sword').ok,true,'Ready-menu preparation is permitted');
  const {s,p}=arena(game);let before=game.getProfile();assert.deepEqual(game.upgradeItem('starter-sword'),{ok:false,reason:'forge-required'});assert.deepEqual(game.getProfile(),before);
  Object.assign(p.resources,{wood:100,stone:100,ore:100});assert.equal(game.craft('forge'),true);
  game.attack();const committed=copy(p.attackAction);assert.equal(game.upgradeItem('starter-sword').ok,true);assert.deepEqual(p.attackAction,committed);
  assert.equal(s.profile.inventory.find(item=>item.id==='starter-sword').level,3);
  p.hp=50;const maxHp=p.maxHp;assert.equal(game.upgradeItem('starter-armor').ok,true);assert.equal(p.hp,50);assert.equal(p.maxHp,maxHp+1);
  advance(game,committed.contactTime+.001);assert.equal(p.attackAction.damage,committed.damage);
  assert.equal(p.attackAction.duration,committed.duration);assert.equal(p.attackAction.tier,committed.tier);
  advance(game,committed.duration);assert.equal(game.attack(),true);assert.ok(p.attackAction.damage>committed.damage,'Only a subsequent strike receives the new item-level damage');
});
