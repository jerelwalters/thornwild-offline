import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_LEVEL, MAX_XP, MAX_INVENTORY, MAX_COPPER, MAX_DEMO_GEMS, WEAPON_FAMILIES,
  POWER_DEFINITIONS, DEMO_CATALOG, xpForLevel, getLevelProgress, getWeaponProgress,
  getCharacterProgress, createProfile, validateProfile, formatCoins, creditWallet,
  awardExperience, rollLoot, collectLoot, equipItem, quoteSocketPower, socketPower,
  selectActivePower, aggregateLoadout, quoteDemoPurchase, purchaseDemo, equipCosmetic, quoteSalvageItem, salvageItem, quoteUpgradeItem, upgradeItem,
} from '../dist/progression.js';

const copy = value => structuredClone(value);
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-7,`${a} differs from ${b}`);
const accepted = result => { assert.equal(result.ok,true,JSON.stringify(result)); assert.equal(validateProfile(result.profile),true); return result.profile; };
const power = (powerId,level=1) => ({kind:'power',powerId,level});
const weapon = (family='sword',level=1,sockets=1) => ({kind:'weapon',family,level,materialTier:1,rarity:'common',sockets:Array(sockets).fill(null)});
const armor = (level=1,sockets=1) => ({kind:'armor',level,materialTier:1,rarity:'common',sockets:Array(sockets).fill(null)});
function withItems(items,profile=createProfile()) {
  const result=collectLoot(profile,{copper:0,items});return {profile:accepted(result),ids:result.itemIds};
}
function rejectWithoutChange(profile, command, reason) {
  const before=copy(profile),result=command();assert.equal(result.ok,false);if(reason)assert.equal(result.reason,reason);
  assert.deepEqual(profile,before,'Rejected commands cannot spend, equip, remove or mutate existing progress');return result;
}

test('all150 level boundaries increase, cap113240 and expose absolute XP floors with interval progress',()=>{
  let previous=-1;
  for(let level=1;level<=MAX_LEVEL;level++){
    const threshold=xpForLevel(level),p=getLevelProgress(threshold);
    assert.ok(threshold>previous);assert.equal(p.level,level);assert.equal(p.levelXP,threshold);assert.equal(p.xp,threshold);
    if(level===150){assert.equal(threshold,MAX_XP);assert.equal(p.nextLevelXP,null);assert.equal(p.progress,1);}
    else{
      assert.equal(p.nextLevelXP,xpForLevel(level+1));assert.equal(p.progress,0);
      const middle=getLevelProgress((threshold+p.nextLevelXP)/2);assert.equal(middle.level,level);near(middle.progress,.5);
    }
    previous=threshold;
  }
  for(const invalid of [undefined,null,NaN,Infinity,-Infinity,-1,'20',{},[]])assert.equal(getLevelProgress(invalid).level,1);
  assert.equal(getLevelProgress(Number.MAX_VALUE).xp,MAX_XP);assert.equal(xpForLevel(999),MAX_XP);
  assert.equal(getLevelProgress(20-5e-7).level,2);assert.equal(getLevelProgress(20-5e-7).xp,20);
});

test('old practice rawXP and benefits map exactly to levels1..6 before bounded slower growth to150',()=>{
  for(const [level,xp,bonus] of [[1,0,0],[2,20,.02],[3,50,.04],[4,90,.06],[5,140,.08],[6,200,.1]]){
    const p=getWeaponProgress(xp);assert.equal(p.level,level);near(p.damageBonus,bonus);
  }
  let previous=.1;
  for(let level=7;level<=150;level++){
    const p=getWeaponProgress(xpForLevel(level));assert.ok(p.damageBonus>previous);assert.ok(p.damageBonus-previous<.001);previous=p.damageBonus;
  }
  near(previous,.2);near(getWeaponProgress(MAX_XP*100).damageBonus,.2);
  const character=getCharacterProgress(MAX_XP);assert.equal(character.level,150);assert.equal(character.maxHpBonus,298);assert.equal(character.maxStaminaBonus,29);
});

test('new permanent profiles have independent IronLv1 equipment, four practice totals and an explicitly separate demo wallet',()=>{
  const a=createProfile(),b=createProfile();assert.equal(validateProfile(a),true);assert.equal(a.version,1);
  assert.equal(a.inventory.length,5);assert.deepEqual(a.wallet,{copper:0,gems:100});
  for(const family of WEAPON_FAMILIES){
    assert.equal(a.weaponXP[family],0);const item=a.inventory.find(i=>i.id===a.equipped.weapons[family]);
    assert.equal(item.family,family);assert.equal(item.level,1);assert.equal(item.materialTier,1);assert.deepEqual(item.sockets,[null]);
    const stats=aggregateLoadout(a,family);assert.equal(stats.damageMultiplier,1);assert.equal(stats.maxHpBonus,0);assert.equal(stats.activeSpell,null);
  }
  a.inventory[0].sockets.push(null);a.weaponXP.sword=20;a.wallet.gems=0;assert.deepEqual(b,createProfile());
});

test('strict profile validation rejects malformed identities, funds, items, sockets and unsupported versions',()=>{
  const edits=[
    p=>p.version=2,p=>p.characterXP=NaN,p=>p.characterXP=MAX_XP+1,p=>p.weaponXP.sword=-1,
    p=>p.wallet.copper=.5,p=>p.wallet.gems=MAX_DEMO_GEMS+1,p=>p.inventory.push(copy(p.inventory[0])),
    p=>p.inventory[0].level=151,p=>p.inventory[0].materialTier=6,p=>p.inventory[0].family='toString',
    p=>p.inventory[0].sockets=[null,null,null,null],p=>p.equipped.weapons.sword=p.equipped.weapons.bow,
    p=>p.inventory[0].sockets=['missing'],p=>p.activePowerId='missing',p=>p.activeCosmetic='moss-thread',
    p=>p.cosmetics=['toString'],p=>p.nextItemId=0,p=>p.weaponXP=Object.create({sword:0,hammer:0,bow:0,staff:0}),
    p=>p.inventory.push({id:'item-1',kind:'power',powerId:'toString',level:1}),
    p=>p.inventory.length++,p=>p.cosmetics.length++,p=>p.inventory[0].sockets=Array(1),
  ];
  for(const edit of edits){const p=createProfile();edit(p);assert.equal(validateProfile(p),false);}
  for(const p of [null,undefined,[],{},42])assert.equal(validateProfile(p),false);
  const r=withItems([power('keen-prism')]);r.profile.nextItemId=1;assert.equal(validateProfile(r.profile),false,'Allocated IDs cannot be reused by rewinding the counter');
});

test('coin denominations are100copper/silver and100silver/gold, with no automatic gem conversion',()=>{
  assert.deepEqual(formatCoins(20304),{totalCopper:20304,gold:2,silver:3,copper:4,label:'2g 3s 4c'});
  assert.equal(formatCoins(99).label,'99c');assert.equal(formatCoins(100).label,'1s');assert.equal(formatCoins(10000).label,'1g');
  assert.equal(formatCoins(-1).label,'0c');assert.equal(formatCoins(NaN).totalCopper,0);
  const p=createProfile(),credited=accepted(creditWallet(p,{copper:10000,gems:5}));
  assert.deepEqual(credited.wallet,{copper:10000,gems:105});assert.deepEqual(p.wallet,{copper:0,gems:100});
  rejectWithoutChange(p,()=>creditWallet(p,{copper:-1}),'invalid-amount');rejectWithoutChange(p,()=>creditWallet(p,null),'invalid-amount');
  const capped=accepted(creditWallet(p,{copper:MAX_COPPER,gems:MAX_DEMO_GEMS-100}));
  rejectWithoutChange(capped,()=>creditWallet(capped,{copper:1}),'wallet-cap');rejectWithoutChange(capped,()=>creditWallet(capped,{gems:1}),'wallet-cap');
});

test('experience awards are per-family, clipped to150 and atomic without resetting other permanent progress',()=>{
  const p=createProfile(),q=accepted(awardExperience(p,{characterXP:20,weapon:'bow',weaponXP:7.333333333,gatheringXP:3}));
  assert.equal(q.characterXP,20);near(q.weaponXP.bow,7.33333333);assert.equal(q.weaponXP.sword,0);assert.equal(q.gatheringXP,3);assert.deepEqual(p,createProfile());
  const capped=accepted(awardExperience(q,{characterXP:MAX_XP*2,weapon:'bow',weaponXP:MAX_XP*2}));
  assert.equal(capped.characterXP,MAX_XP);assert.equal(capped.weaponXP.bow,MAX_XP);assert.equal(capped.gatheringXP,3);
  rejectWithoutChange(q,()=>awardExperience(q,{weapon:'axe',weaponXP:5}),'invalid-experience');
  rejectWithoutChange(q,()=>awardExperience(q,{weaponXP:5}),'invalid-experience');rejectWithoutChange(q,()=>awardExperience(q,{characterXP:-1}),'invalid-experience');
});

test('seeded level100 bosses drop level100 gear and magic, with deterministic isolated randomness and bounded150 sources',()=>{
  const previous=Math.random;Math.random=()=>{throw new Error('Ambient RNG must not be used');};
  try{
    const source={seed:'world12-run8-enemy42',enemyLevel:100,difficulty:5,boss:true},a=rollLoot(source),b=rollLoot(source);
    assert.deepEqual(a,b);assert.equal(a.items.length,2);assert.ok(a.copper>0);
    for(const item of a.items)assert.equal(item.level,100);
    assert.ok(a.items.some(i=>i.kind==='power'));assert.equal(a.items.find(i=>i.kind!=='power').materialTier,4);
    const cap=rollLoot({...source,enemyLevel:150});assert.ok(cap.items.every(i=>i.level===150));assert.equal(cap.items[0].materialTier,5);
    const different=rollLoot({...source,seed:'world12-run8-enemy43'});assert.notDeepEqual(a,different);
  }finally{Math.random=previous;}
  for(const bad of [null,{}, {seed:'a',enemyLevel:0},{seed:'a',enemyLevel:151},{seed:'a',enemyLevel:100,difficulty:6}])assert.throws(()=>rollLoot(bad),RangeError);
});

test('ordinary loot is generous and higher difficulty improves gear, power and rarity rates across a fixed seed cohort',()=>{
  const totals=[];
  for(const difficulty of [1,5]){
    let gear=0,powers=0,mythic=0;
    for(let n=0;n<1000;n++)for(const item of rollLoot({seed:`cohort-${n}`,enemyLevel:100,difficulty}).items){
      if(item.kind==='power')powers++;else{gear++;if(item.rarity==='mythic')mythic++;}
      assert.equal(item.level,100,'Difficulty never quietly downgrades the source-matched item level');
    }
    totals.push({gear,powers,mythic});
  }
  assert.ok(totals[0].gear>=500&&totals[0].gear<=700);assert.ok(totals[0].powers>=250&&totals[0].powers<=450);
  assert.ok(totals[1].gear>=800&&totals[1].powers>=550);assert.ok(totals[1].mythic>totals[0].mythic);
});

test('collection assigns persistent IDs without aliases and a full inventory or wallet never partially consumes loot',()=>{
  const p=createProfile(),loot=rollLoot({seed:'level100',enemyLevel:100,boss:true}),before=copy(loot),result=collectLoot(p,loot),q=accepted(result);
  assert.deepEqual(result.itemIds,['item-1','item-2']);assert.equal(q.nextItemId,3);assert.equal(p.nextItemId,1);
  q.inventory[5].level=1;assert.deepEqual(loot,before,'Collected item objects cannot edit the source drop templates');
  const full=accepted(collectLoot(p,{copper:0,items:Array.from({length:MAX_INVENTORY-5},()=>power('flow-knot'))}));
  rejectWithoutChange(full,()=>collectLoot(full,loot),'inventory-full');
  const rich=accepted(creditWallet(p,{copper:MAX_COPPER}));rejectWithoutChange(rich,()=>collectLoot(rich,loot),'wallet-cap');
  rejectWithoutChange(p,()=>collectLoot(p,{copper:10,items:[{...power('flow-knot'),id:'caller-id'}]}),'invalid-loot');
});

test('gear equips only to its own family or armor slot and preserves immutable item levels and all experience',()=>{
  const {profile:p,ids}=withItems([weapon('bow',100,2),armor(100,2),power('keen-prism',100)]);
  const q=accepted(equipItem(p,ids[0])),r=accepted(equipItem(q,ids[1]));
  assert.equal(r.equipped.weapons.bow,ids[0]);assert.equal(r.equipped.weapons.sword,'starter-sword');assert.equal(r.equipped.armor,ids[1]);
  assert.equal(r.inventory.find(i=>i.id===ids[0]).level,100);assert.deepEqual(r.weaponXP,p.weaponXP);
  rejectWithoutChange(p,()=>equipItem(p,ids[2]),'not-gear');rejectWithoutChange(p,()=>equipItem(p,'missing'),'not-gear');
});

test('socket compatibility checks gear type, power level, unique assignment and valid slots without losing replaced powers',()=>{
  const {profile:p,ids}=withItems([weapon('sword',100,2),armor(100,2),power('keen-prism',100),power('heart-seed',100),power('flow-knot',101)]);
  assert.equal(quoteSocketPower(p,ids[0],0,ids[2]).ok,true);
  let q=accepted(socketPower(p,ids[0],0,ids[2]));q=accepted(socketPower(q,ids[1],0,ids[3]));
  rejectWithoutChange(q,()=>socketPower(q,ids[0],1,ids[2]),'power-in-use');
  rejectWithoutChange(q,()=>socketPower(q,ids[0],1,ids[3]),'incompatible-power');
  rejectWithoutChange(q,()=>socketPower(q,ids[0],1,ids[4]),'incompatible-power');
  rejectWithoutChange(q,()=>socketPower(q,ids[0],9,ids[2]),'invalid-slot');
  q=accepted(socketPower(q,ids[0],0,null));assert.ok(q.inventory.some(i=>i.id===ids[2]));
  assert.equal(quoteSocketPower(q,ids[0],1,ids[2]).ok,true);
});

test('equipped passive powers change actual compiled modifiers and do not stack from unequipped weapon families',()=>{
  let p=createProfile();p=accepted(creditWallet(p,{copper:200}));
  const keen=purchaseDemo(p,'keen-prism');p=accepted(keen);p=accepted(socketPower(p,'starter-sword',0,keen.itemId));
  const heart=purchaseDemo(p,'heart-seed');p=accepted(heart);p=accepted(socketPower(p,'starter-armor',0,heart.itemId));
  near(aggregateLoadout(p,'sword').damageMultiplier,1.04);near(aggregateLoadout(p,'bow').damageMultiplier,1);
  assert.equal(aggregateLoadout(p,'sword').maxHpBonus,8);assert.equal(aggregateLoadout(p,'bow').maxHpBonus,8);
  p=accepted(awardExperience(p,{characterXP:20,weapon:'sword',weaponXP:200}));
  near(aggregateLoadout(p,'sword').damageMultiplier,1.14);assert.equal(aggregateLoadout(p,'sword').maxHpBonus,10);
  const flow=purchaseDemo(p,'flow-knot');p=accepted(flow);
  const bow=withItems([weapon('bow',2)],p);p=accepted(equipItem(bow.profile,bow.ids[0]));
  p=accepted(socketPower(p,bow.ids[0],0,flow.itemId));near(aggregateLoadout(p,'bow').staminaRegenBonus,1.01);
  near(aggregateLoadout(p,'sword').staminaRegenBonus,0);assert.equal(aggregateLoadout(p,'invalid'),null);
});

test('one selected socketed active spell is compiled for its equipped family, with replacement and unsocket cleanup',()=>{
  let p=accepted(creditWallet(createProfile(),{gems:100}));
  p=accepted(purchaseDemo(p,'socket-expansion',{targetItemId:'starter-sword'}));
  const cinder=purchaseDemo(p,'cinder-sigil');p=accepted(cinder);const storm=purchaseDemo(p,'storm-prism');p=accepted(storm);
  p=accepted(socketPower(p,'starter-sword',0,cinder.itemId));p=accepted(socketPower(p,'starter-sword',1,storm.itemId));
  p=accepted(selectActivePower(p,cinder.itemId));const bolt=aggregateLoadout(p,'sword').activeSpell;
  assert.equal(bolt.id,'cinder-bolt');assert.equal(bolt.kind,'orb');assert.equal(bolt.staminaCost,18);assert.equal(bolt.powerInstanceId,cinder.itemId);
  assert.equal(aggregateLoadout(p,'bow').activeSpell,null);
  p=accepted(selectActivePower(p,storm.itemId));assert.equal(aggregateLoadout(p,'sword').activeSpell.id,'storm-lance');
  p=accepted(socketPower(p,'starter-sword',1,null));assert.equal(p.activePowerId,null);assert.equal(aggregateLoadout(p,'sword').activeSpell,null);
  p=accepted(selectActivePower(p,cinder.itemId));const added=withItems([weapon()],p);p=accepted(equipItem(added.profile,added.ids[0]));
  assert.equal(p.activePowerId,null);rejectWithoutChange(p,()=>selectActivePower(p,cinder.itemId),'inactive-power');
});

test('demo purchases preserve blocked quotes, charge atomically and match bought power level to the character',()=>{
  let p=createProfile();p.wallet.gems=0;const quote=quoteDemoPurchase(p,'cinder-sigil');
  assert.equal(quote.ok,false);assert.equal(quote.reason,'insufficient-funds');assert.deepEqual(quote.price,{copper:0,gems:35});
  rejectWithoutChange(p,()=>purchaseDemo(p,'cinder-sigil'),'insufficient-funds');
  p=accepted(creditWallet(p,{gems:100}));p=accepted(awardExperience(p,{characterXP:xpForLevel(100)}));
  const bought=purchaseDemo(p,'cinder-sigil'),q=accepted(bought);
  assert.equal(q.wallet.gems,65);assert.equal(p.wallet.gems,100);assert.equal(q.inventory.find(i=>i.id===bought.itemId).level,100);
  rejectWithoutChange(q,()=>socketPower(q,'starter-sword',0,bought.itemId),'incompatible-power');
  const full=accepted(collectLoot(p,{copper:0,items:Array.from({length:MAX_INVENTORY-5},()=>power('flow-knot'))}));
  rejectWithoutChange(full,()=>purchaseDemo(full,'heart-seed'),'inventory-full');
  rejectWithoutChange(p,()=>purchaseDemo(p,'toString'),'unknown-product');
  assert.ok(Object.isFrozen(DEMO_CATALOG)&&Object.isFrozen(DEMO_CATALOG[0].price));
  assert.ok(Object.isFrozen(POWER_DEFINITIONS['cinder-sigil'].spell));
});

test('socket upgrades stop at three, retain source item level and reject without charging at cap',()=>{
  let p=createProfile();const id='starter-sword',level=p.inventory[0].level;
  p=accepted(purchaseDemo(p,'socket-expansion',{targetItemId:id}));p=accepted(purchaseDemo(p,'socket-expansion',{targetItemId:id}));
  assert.equal(p.wallet.gems,20);assert.equal(p.inventory[0].sockets.length,3);assert.equal(p.inventory[0].level,level);
  rejectWithoutChange(p,()=>purchaseDemo(p,'socket-expansion',{targetItemId:id}),'socket-cap');
  rejectWithoutChange(p,()=>purchaseDemo(p,'socket-expansion',{targetItemId:'missing'}),'invalid-target');
});

test('cosmetics are owned once, can actually be selected or cleared, and duplicate buys never consume gems',()=>{
  const p=createProfile(),q=accepted(purchaseDemo(p,'moss-thread'));
  assert.equal(q.wallet.gems,75);assert.deepEqual(q.cosmetics,['moss-thread']);assert.equal(q.activeCosmetic,null);
  const r=accepted(equipCosmetic(q,'moss-thread'));assert.equal(r.activeCosmetic,'moss-thread');assert.equal(q.activeCosmetic,null);
  rejectWithoutChange(r,()=>purchaseDemo(r,'moss-thread'),'already-owned');
  rejectWithoutChange(r,()=>equipCosmetic(r,'dusk-thread'),'unowned-cosmetic');assert.equal(accepted(equipCosmetic(r,null)).activeCosmetic,null);
  assert.deepEqual(p,createProfile());
});

test('explicit salvage converts one unused item to copper without reusing its ID or changing levels and gems',()=>{
  const {profile:p,ids}=withItems([{...weapon('sword',100),rarity:'rare'},power('flow-knot',100)]);
  const quote=quoteSalvageItem(p,ids[0]);assert.deepEqual(quote,{ok:true,itemId:ids[0],copper:2400});
  const q=accepted(salvageItem(p,ids[0]));assert.equal(q.wallet.copper,2400);assert.equal(q.wallet.gems,p.wallet.gems);
  assert.equal(q.nextItemId,p.nextItemId);assert.equal(q.inventory.length,p.inventory.length-1);assert.ok(!q.inventory.some(i=>i.id===ids[0]));
  assert.equal(q.inventory.find(i=>i.id===ids[1]).level,100);assert.ok(p.inventory.some(i=>i.id===ids[0]));
  assert.equal(accepted(salvageItem(q,ids[1])).wallet.copper,2900);
});

test('salvage protects equipped and socketed items and cannot delete anything when the wallet is capped',()=>{
  let {profile:p,ids}=withItems([weapon('sword',1),power('cinder-sigil'),power('flow-knot')]);
  p=accepted(socketPower(p,ids[0],0,ids[1]));
  rejectWithoutChange(p,()=>salvageItem(p,'starter-sword'),'equipped-item');
  rejectWithoutChange(p,()=>salvageItem(p,ids[0]),'occupied-sockets');
  rejectWithoutChange(p,()=>salvageItem(p,ids[1]),'power-in-use');
  p=accepted(equipItem(p,ids[0]));p=accepted(selectActivePower(p,ids[1]));
  rejectWithoutChange(p,()=>salvageItem(p,ids[1]),'power-in-use');
  const capped=accepted(creditWallet(p,{copper:MAX_COPPER}));
  assert.equal(quoteSalvageItem(capped,ids[2]).copper,5);
  rejectWithoutChange(capped,()=>salvageItem(capped,ids[2]),'wallet-cap');
  rejectWithoutChange(p,()=>salvageItem(p,'missing'),'unknown-item');
});

test('individual weapons and armor upgrade from149 to150 with exact copper cost and unchanged material, sockets and XP',()=>{
  let {profile:p,ids}=withItems([{...weapon('sword',149,2),materialTier:4,rarity:'rare'},armor(149,2)]);
  p=accepted(creditWallet(p,{copper:1500}));
  for(const id of ids){
    const before=copy(p.inventory.find(item=>item.id===id)),xp=copy(p.weaponXP),cursor=p.nextItemId;
    assert.deepEqual(quoteUpgradeItem(p,id),{ok:true,itemId:id,currentLevel:149,nextLevel:150,price:{copper:750,gems:0}});
    p=accepted(upgradeItem(p,id));const after=p.inventory.find(item=>item.id===id);
    assert.deepEqual(after,{...before,level:150});assert.deepEqual(p.weaponXP,xp);assert.equal(p.nextItemId,cursor);
    rejectWithoutChange(p,()=>upgradeItem(p,id),'level-cap');
    assert.equal(quoteUpgradeItem(p,id).price,null);
  }
  assert.equal(p.wallet.copper,0);
});

test('individual level-up rejects insufficient funds and power items atomically',()=>{
  const p=createProfile();const quote=quoteUpgradeItem(p,'starter-sword');
  assert.equal(quote.reason,'insufficient-funds');assert.deepEqual(quote.price,{copper:10,gems:0});
  rejectWithoutChange(p,()=>upgradeItem(p,'starter-sword'),'insufficient-funds');
  const extra=withItems([power('flow-knot')]);rejectWithoutChange(extra.profile,()=>upgradeItem(extra.profile,extra.ids[0]),'not-gear');
});
