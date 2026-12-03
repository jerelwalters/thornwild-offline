import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../dist/engine.js';
import { createSaveStore, SAVE_KEY, LEGACY_SAVE_KEY } from '../dist/persistence.js';

const TIME = 1793494800123;
const clone = value => JSON.parse(JSON.stringify(value));
const envelope = (engine, version = engine.version) => JSON.stringify({ version, savedAt: TIME, engine });
function storageWithLegacy() {
  const legacy = envelope(LEGACY_RECORD), entries = new Map([[LEGACY_SAVE_KEY, legacy]]), writes = [];
  return { legacy, entries, writes,
    getItem(key) { return entries.get(key) ?? null; },
    setItem(key, raw) { writes.push([key, raw]); entries.set(key, raw); },
  };
}
const storeFor = storage => createSaveStore(() => storage, () => TIME + 1);

test('a shipped v1 expedition migrates through the real engine and promotes only into the v2 key', () => {
  const storage = storageWithLegacy(), store = storeFor(storage), loaded = store.read();
  const frozen = clone(LEGACY_RECORD), input = clone(loaded.save.engine), game = createGame(999);
  assert.equal(loaded.legacy, true); assert.equal(loaded.needsMigration, true);
  assert.equal(storage.writes.length, 0, 'Finding an old record must not migrate it silently');
  assert.equal(game.restoreSave(input), true);
  assert.deepEqual(input, frozen, 'Migration cannot mutate its caller-owned v1 record');
  const migrated = game.exportSave();
  assert.equal(migrated.version, 2); assert.equal(migrated.state.profile.version, 1);
  assert.deepEqual(migrated.state.profile.weaponXP, frozen.state.player.weaponXP);
  assert.equal(migrated.state.profile.gatheringXP, 33);
  for (const key of ['initialSeed', 'activeSeed', 'runIndex', 'rngState', 'nextId', 'lastMove', 'pathField', 'pathTarget', 'pathRefresh']) {
    assert.deepEqual(migrated[key], frozen[key], 'Migration preserves continuation field ' + key);
  }
  for (const key of ['x', 'y', 'hp', 'maxHp', 'stamina', 'maxStamina', 'weapon', 'resources', 'foodTime', 'foodQuality']) {
    assert.deepEqual(game.state.player[key], frozen.state.player[key], 'Migration preserves expedition player field ' + key);
  }
  assert.deepEqual(game.state.map, frozen.state.map); assert.deepEqual(game.state.structures, frozen.state.structures);
  assert.equal(game.state.time, frozen.state.time);
  assert.deepEqual(store.write(migrated), { status: 'saved', savedAt: TIME + 1 });
  assert.equal(storage.writes.length, 1); assert.equal(storage.writes[0][0], SAVE_KEY);
  assert.equal(storage.getItem(LEGACY_SAVE_KEY), storage.legacy);
  const current = store.read();
  assert.equal(current.status, 'available'); assert.equal(current.save.version, 2);
  assert.equal(current.legacy, undefined); assert.equal(current.needsMigration, undefined);
  const restored = createGame(123);
  assert.equal(restored.restoreSave(current.save.engine), true);
  assert.deepEqual(restored.exportSave(), migrated, 'The promoted record must be an exact v2 roundtrip');
  game.update(.017, { moveX: -.3, moveY: .4 }); restored.update(.017, { moveX: -.3, moveY: .4 });
  assert.deepEqual(restored.exportSave(), game.exportSave(), 'Migration preserves deterministic next-step behavior');
  assert.deepEqual(LEGACY_RECORD, frozen);
});

test('corrupt or future v2 bytes and engine-invalid RPG data never fall back to a usable legacy run', () => {
  const game = createGame(131); game.startRun();
  const good = game.exportSave(); assert.equal(good.version, 2);
  const badProfile = clone(good); badProfile.state.profile.wallet.gems = -1;
  const cases = [['{broken', 'invalid'], [JSON.stringify({ version: 3 }), 'incompatible'],
    [envelope({ ...good, version: 3 }, 2), 'incompatible'], [envelope(badProfile), 'available']];
  for (const [raw, status] of cases) {
    const storage = storageWithLegacy(); storage.entries.set(SAVE_KEY, raw);
    const loaded = storeFor(storage).read(); assert.equal(loaded.status, status);
    assert.equal(loaded.legacy, undefined); assert.equal(loaded.needsMigration, undefined);
    if (status === 'available') {
      const target = createGame(17); target.startRun(); const before = target.exportSave();
      assert.equal(target.restoreSave(loaded.save.engine), false);
      assert.deepEqual(target.exportSave(), before, 'Strict engine validation must reject atomically');
    }
    assert.equal(storage.getItem(SAVE_KEY), raw); assert.equal(storage.getItem(LEGACY_SAVE_KEY), storage.legacy);
    assert.equal(storage.writes.length, 0);
  }
});

test('failed migration promotion preserves both generations and can be retried without resetting progress', () => {
  const storage = storageWithLegacy(), store = storeFor(storage), game = createGame(0);
  assert.equal(game.restoreSave(store.read().save.engine), true);
  const promoted = game.exportSave(); assert.equal(promoted.version, 2);
  const setItem = storage.setItem; let attempts = 0;
  storage.setItem = () => { attempts++; throw Error('QuotaExceededError'); };
  assert.deepEqual(store.write(promoted), { status: 'unavailable' });
  assert.equal(attempts, 1); assert.equal(storage.entries.has(SAVE_KEY), false);
  assert.equal(storage.getItem(LEGACY_SAVE_KEY), storage.legacy); assert.equal(store.read().legacy, true);
  assert.equal(game.state.profile.weaponXP.bow, 50.25);
  storage.setItem = setItem;
  assert.equal(store.write(promoted).status, 'saved');
  const current = storage.getItem(SAVE_KEY);
  storage.setItem = () => { throw Error('QuotaExceededError'); };
  assert.equal(store.write(promoted).status, 'unavailable');
  assert.equal(storage.getItem(SAVE_KEY), current); assert.equal(storage.getItem(LEGACY_SAVE_KEY), storage.legacy);
});

test('an explicit empty marker blocks legacy fallback until another v2 record is written', () => {
  const storage = storageWithLegacy(), store = storeFor(storage);
  assert.equal(store.clear().status, 'saved');
  assert.deepEqual(store.read(), { status: 'empty', save: null });
  const fresh = createGame(23); fresh.startRun();
  assert.equal(fresh.exportSave().version, 2);
  assert.equal(store.write(fresh.exportSave()).status, 'saved');
  const restored = createGame(0); assert.equal(restored.restoreSave(store.read().save.engine), true);
  assert.equal(restored.state.profile.weaponXP.bow, 0); assert.equal(restored.state.profile.gatheringXP, 0);
  assert.equal(restored.state.kills, 0);
  assert.equal(storage.getItem(LEGACY_SAVE_KEY), storage.legacy);
  assert.equal(store.read().legacy, undefined);
});

test('starting another expedition persists the migrated profile instead of resetting permanent progress', () => {
  const storage = storageWithLegacy(), store = storeFor(storage), game = createGame(0);
  assert.equal(game.restoreSave(store.read().save.engine), true);
  const profile = clone(game.state.profile), previousRun = game.exportSave().runIndex;
  game.startRun();
  assert.deepEqual(game.state.profile, profile);
  assert.equal(game.state.kills, 0); assert.equal(game.exportSave().runIndex, previousRun + 1);
  assert.equal(store.write(game.exportSave()).status, 'saved');
  const restored = createGame(0); assert.equal(restored.restoreSave(store.read().save.engine), true);
  assert.deepEqual(restored.state.profile, profile);
  assert.equal(storage.getItem(LEGACY_SAVE_KEY), storage.legacy);
});

test('real menu purchases, sockets, selected magic and cosmetics survive ready and playing store roundtrips without duplicate grants', () => {
  const storage = storageWithLegacy(), store = storeFor(storage), game = createGame(77);
  assert.equal(game.state.status, 'ready');
  assert.equal(game.grantDemoGems(100).ok, true);
  const spell = game.buyDemo('cinder-sigil'); assert.equal(spell.ok, true);
  assert.equal(game.socketPower('starter-sword', 0, spell.itemId).ok, true);
  assert.equal(game.selectPower(spell.itemId).ok, true);
  assert.equal(game.buyDemo('moss-thread').ok, true);
  assert.equal(game.equipCosmetic('moss-thread').ok, true);
  const heart = game.buyDemo('heart-seed'); assert.equal(heart.ok, true);
  assert.equal(game.socketPower('starter-armor', 0, heart.itemId).ok, true);
  const profile = game.getProfile();
  assert.equal(profile.wallet.gems, 120); assert.equal(profile.activePowerId, spell.itemId);
  for (const status of ['ready', 'playing']) {
    if (status === 'playing') game.startRun({ difficulty: 3 });
    const record = game.exportSave(); assert.equal(record.version, 2); assert.equal(record.state.status, status);
    assert.equal(store.write(record).status, 'saved');
    for (let reload = 0; reload < 2; reload++) {
      const restored = createGame(9);
      assert.equal(restored.restoreSave(store.read().save.engine), true);
      assert.deepEqual(restored.exportSave(), record);
      assert.deepEqual(restored.getProfile(), profile, 'Reload cannot grant demo gems again or repeat purchases');
    }
    assert.equal(storage.getItem(LEGACY_SAVE_KEY), storage.legacy);
  }
});

// Frozen from the shipped 0.4.8 engine before its RPG migration. Do not rebuild
// this fixture with the current engine: it must keep exercising real v1 bytes.
const LEGACY_RECORD = {"version":1,"initialSeed":54821,"activeSeed":54821,"runIndex":1,"rngState":1439566821,"nextId":44,"lastMove":{"x":0.2,"y":-0.5},"pathField":[-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,22,21,20,19,18,17,16,15,14,13,12,11,10,11,12,13,14,15,14,15,16,17,18,19,20,21,-1,-1,21,-1,19,-1,-1,16,15,14,13,12,11,10,9,10,11,12,13,-1,13,14,-1,16,17,18,19,20,-1,-1,20,19,18,-1,16,15,14,13,12,11,10,9,8,9,10,-1,-1,11,12,13,14,15,16,17,18,19,-1,-1,19,18,17,16,15,14,13,12,11,10,9,8,7,8,9,8,9,10,11,12,13,14,15,16,17,18,-1,-1,18,17,16,15,14,13,12,11,10,9,8,7,6,7,8,7,8,-1,12,11,12,13,14,15,16,17,-1,-1,17,16,15,14,13,12,11,10,9,8,-1,6,5,-1,-1,6,7,-1,11,10,11,-1,13,14,-1,16,-1,-1,16,-1,14,13,12,13,-1,9,8,7,6,5,4,3,4,5,6,7,-1,9,10,11,12,13,14,15,-1,-1,15,14,13,12,11,-1,9,8,7,-1,5,4,3,2,3,4,5,6,7,8,9,10,11,12,13,14,-1,-1,14,13,12,11,10,9,8,7,6,5,4,3,2,1,2,3,-1,7,8,9,-1,11,12,13,14,15,-1,-1,15,14,13,12,11,10,9,8,-1,-1,3,2,1,0,1,2,3,-1,7,8,9,10,11,12,13,14,-1,-1,16,-1,14,13,12,11,10,9,10,-1,4,3,2,1,2,3,4,5,6,-1,10,-1,12,13,14,15,-1,-1,17,16,15,14,13,12,11,10,11,12,-1,4,3,2,3,4,5,6,7,8,9,10,11,12,13,14,-1,-1,18,17,16,15,14,13,12,11,12,11,10,-1,4,3,4,5,6,-1,-1,-1,10,11,12,13,14,15,-1,-1,19,18,-1,16,-1,14,13,12,11,10,9,-1,5,4,-1,6,7,8,9,10,11,12,13,-1,15,16,-1,-1,20,19,18,17,16,15,14,-1,10,9,8,7,6,5,6,7,8,9,-1,11,12,13,14,15,16,17,-1,-1,19,18,17,16,15,14,13,12,11,-1,9,8,7,6,7,8,9,10,11,12,13,14,-1,16,-1,18,-1,-1,20,19,18,17,-1,15,14,-1,12,11,10,9,-1,7,-1,9,10,11,12,13,14,15,16,17,18,19,-1,-1,21,20,19,18,17,16,15,14,13,12,11,10,9,8,9,10,11,12,13,14,15,16,17,18,19,20,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1],"pathTarget":294,"pathRefresh":0.3583333333333332,"state":{"status":"playing","time":0.05,"seed":54821,"levelIndex":0,"biome":{"id":"verdant","name":"The Verdant Wilds","description":"A forest waking beneath your feet.","accent":"#b5df74","quota":8,"bossType":"forestwarden","bossName":"The Briar Warden"},"map":{"cols":28,"rows":20,"tileSize":40,"tiles":[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,0,1,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,0,1,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,0,0,0,0,1,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,1,0,0,1,1,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,1,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1]},"player":{"x":581.55,"y":416.1250000000001,"r":12,"hp":120,"maxHp":120,"weaponTier":1,"armorTier":1,"weapon":"bow","salvage":0,"facing":-1.1902899496825317,"attackCooldown":0,"attackAction":null,"attackQueue":[],"dashCooldown":0,"dashTime":0,"invulnerable":0.9500000000000002,"dashX":0,"dashY":1,"parryAction":null,"parryCooldown":0,"stamina":125,"maxStamina":125,"staminaRegenDelay":0,"comboCount":0,"comboTimer":0,"specialCooldown":0,"focusTime":0,"dodgeWindow":0,"dodgeFocused":false,"foodTime":89.94999999999996,"foodQuality":1,"restedTime":8,"gatheringXP":33,"gatheringLevel":2,"resources":{"wood":2,"stone":3,"ore":0,"food":1},"weaponXP":{"sword":19.125,"hammer":0,"bow":50.25,"staff":200},"nearForge":false,"nearCampfire":true,"relics":[],"bonuses":{"damage":0,"staminaRegen":0,"attackSpeed":0,"gatherYield":0,"maxHp":0,"maxStamina":0,"healOnKill":0}},"enemies":[{"id":32,"type":"shellback","x":260,"y":60,"r":15,"hp":60,"maxHp":60,"state":"idle","awakeAt":4.581944740912877,"vx":0,"vy":0,"flash":0,"curlTime":0,"rollTime":0,"attackTimer":1.8,"actionTimer":0,"angle":0,"hitIds":[]},{"id":33,"type":"slime","x":100,"y":60,"r":12,"hp":38,"maxHp":38,"state":"idle","awakeAt":5.714186546485871,"vx":0,"vy":0,"flash":0,"curlTime":0,"rollTime":0,"attackTimer":1.8,"actionTimer":0,"angle":0,"hitIds":[]},{"id":34,"type":"slime","x":1060,"y":100,"r":12,"hp":38,"maxHp":38,"state":"idle","awakeAt":6.593166417116299,"vx":0,"vy":0,"flash":0,"curlTime":0,"rollTime":0,"attackTimer":1.8,"actionTimer":0,"angle":0,"hitIds":[]},{"id":35,"type":"shellback","x":980,"y":460,"r":15,"hp":60,"maxHp":60,"state":"idle","awakeAt":8.262891939398832,"vx":0,"vy":0,"flash":0,"curlTime":0,"rollTime":0,"attackTimer":1.8,"actionTimer":0,"angle":0,"hitIds":[]},{"id":36,"type":"slime","x":300,"y":260,"r":12,"hp":38,"maxHp":38,"state":"idle","awakeAt":8.956951336190103,"vx":0,"vy":0,"flash":0,"curlTime":0,"rollTime":0,"attackTimer":1.8,"actionTimer":0,"angle":0,"hitIds":[]},{"id":37,"type":"slime","x":660,"y":700,"r":12,"hp":38,"maxHp":38,"state":"idle","awakeAt":9.979851228091867,"vx":0,"vy":0,"flash":0,"curlTime":0,"rollTime":0,"attackTimer":1.8,"actionTimer":0,"angle":0,"hitIds":[]},{"id":38,"type":"slime","x":140,"y":300,"r":12,"hp":38,"maxHp":38,"state":"idle","awakeAt":11.598753423732706,"vx":0,"vy":0,"flash":0,"curlTime":0,"rollTime":0,"attackTimer":1.8,"actionTimer":0,"angle":0,"hitIds":[]},{"id":39,"type":"slime","x":260,"y":660,"r":12,"hp":38,"maxHp":38,"state":"idle","awakeAt":12.450062643387355,"vx":0,"vy":0,"flash":0,"curlTime":0,"rollTime":0,"attackTimer":1.8,"actionTimer":0,"angle":0,"hitIds":[]}],"destructibles":[{"id":1,"type":"crate","x":740,"y":420,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":2,"type":"crate","x":620,"y":580,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":3,"type":"crate","x":460,"y":500,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":4,"type":"crate","x":420,"y":340,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":5,"type":"crate","x":620,"y":260,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":6,"type":"crate","x":180,"y":100,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":7,"type":"crate","x":860,"y":380,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":8,"type":"crate","x":740,"y":540,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":9,"type":"crate","x":1020,"y":260,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":10,"type":"crate","x":220,"y":700,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":11,"type":"crate","x":260,"y":340,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":12,"type":"crate","x":740,"y":260,"r":14,"hp":22,"maxHp":22,"requiredTier":1,"flash":0},{"id":13,"type":"tree","x":300,"y":300,"r":15,"hp":30,"maxHp":30,"requiredTier":1,"flash":0},{"id":14,"type":"tree","x":540,"y":700,"r":15,"hp":30,"maxHp":30,"requiredTier":1,"flash":0},{"id":15,"type":"tree","x":940,"y":660,"r":15,"hp":30,"maxHp":30,"requiredTier":1,"flash":0},{"id":16,"type":"tree","x":380,"y":420,"r":15,"hp":30,"maxHp":30,"requiredTier":1,"flash":0},{"id":17,"type":"tree","x":740,"y":220,"r":15,"hp":30,"maxHp":30,"requiredTier":1,"flash":0},{"id":18,"type":"tree","x":100,"y":300,"r":15,"hp":30,"maxHp":30,"requiredTier":1,"flash":0},{"id":19,"type":"ore","x":420,"y":420,"r":15,"hp":36,"maxHp":36,"requiredTier":1,"flash":0},{"id":20,"type":"ore","x":420,"y":660,"r":15,"hp":36,"maxHp":36,"requiredTier":1,"flash":0},{"id":21,"type":"ore","x":1020,"y":660,"r":15,"hp":36,"maxHp":36,"requiredTier":1,"flash":0},{"id":22,"type":"ore","x":780,"y":540,"r":15,"hp":36,"maxHp":36,"requiredTier":1,"flash":0},{"id":23,"type":"berries","x":140,"y":580,"r":12,"hp":1,"maxHp":1,"requiredTier":1,"flash":0},{"id":24,"type":"berries","x":180,"y":140,"r":12,"hp":1,"maxHp":1,"requiredTier":1,"flash":0},{"id":25,"type":"berries","x":700,"y":140,"r":12,"hp":1,"maxHp":1,"requiredTier":1,"flash":0},{"id":26,"type":"rock","x":860,"y":100,"r":17,"hp":56,"maxHp":56,"requiredTier":2,"flash":0},{"id":27,"type":"rock","x":780,"y":620,"r":17,"hp":56,"maxHp":56,"requiredTier":2,"flash":0},{"id":28,"type":"rock","x":820,"y":460,"r":17,"hp":56,"maxHp":56,"requiredTier":2,"flash":0},{"id":29,"type":"rock","x":460,"y":260,"r":17,"hp":56,"maxHp":56,"requiredTier":2,"flash":0},{"id":30,"type":"crystal","x":700,"y":380,"r":15,"hp":76,"maxHp":76,"requiredTier":3,"flash":0},{"id":31,"type":"crystal","x":820,"y":540,"r":15,"hp":76,"maxHp":76,"requiredTier":3,"flash":0}],"pickups":[],"projectiles":[],"effects":[{"id":42,"type":"burst","x":628,"y":420,"angle":0,"ttl":0.5500000000000002,"maxTtl":0.6,"r":60,"tier":1,"weapon":"bow","actionId":null,"comboStage":0},{"id":43,"type":"heal","x":580,"y":420,"angle":0,"ttl":0.6500000000000001,"maxTtl":0.7,"r":55,"tier":1,"weapon":"bow","actionId":null,"comboStage":0}],"structures":[{"id":41,"type":"campfire","x":628,"y":420,"r":16}],"telegraphs":[],"boss":{"id":40,"type":"forestwarden","name":"The Briar Warden","x":980,"y":200,"r":18,"hp":240,"maxHp":240,"state":"sleeping","phase":1,"telegraph":null,"actionTimer":2.5,"angle":0,"vx":0,"vy":0,"flash":0,"attackCount":0,"attackType":null},"bossDefeated":false,"camp":null,"exit":{"x":980,"y":140,"r":30,"active":false},"kills":0,"quota":8,"notice":{"text":"Fed for 90 seconds: more health and stamina.","ttl":2.75}}};
