import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createGame, TIERS, BIOMES, WEAPONS, getWeaponProgress, getGatheringProgress } from '../dist/engine.js';
import { createSaveStore, SAVE_KEY, LEGACY_SAVE_KEY } from '../dist/persistence.js';
import { getComboDisplay, getParryDisplay } from '../dist/combat.js';
import { HeroAnimator } from '../dist/animation.js';
import * as RPG from '../dist/progression.js';
import { dispatchAttack, dispatchHeldAttack, selectAutoAimTarget } from '../dist/controls.js';
import { createRewardFeed, formatRewardEntry } from '../dist/rewards-ui.js';

const main = readFileSync(new URL('../dist/main.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '');
const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');

// Run the actual entry point with real engine/storage APIs. This small DOM and
// renderer facade tests lifecycle behavior, not browser layout or native input.
class Element {
  constructor(id = '') {
    Object.assign(this, { id, hidden: false, disabled: false, dataset: {}, attributes: {}, events: {}, children: [], nodes: new Map(), textContent: '', innerHTML: '' });
    this.style = { setProperty(key, value) { this[key] = value; } };
    this.classList = { toggle() {} };
  }
  addEventListener(type, fn) { (this.events[type] ??= []).push(fn); }
  fire(type, event = {}) { for (const fn of this.events[type] ?? []) fn({ target: this, ...event }); }
  click() { if (!this.disabled) this.fire('click'); }
  setAttribute(key, value) { this.attributes[key] = value; }
  focus() { this.focused = true; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  querySelector(selector) { if (!this.nodes.has(selector)) this.nodes.set(selector, new Element(selector)); return this.nodes.get(selector); }
  querySelectorAll(selector) { return selector === '[data-relic]' ? this.children : []; }
  getClientRects() { return this.hidden ? [] : [{}]; }
}

const OPTIONS_KEY = 'thornwild.expanded.options.v1';
async function harness(raw = null, { failWrite = false, failOptions = false, entries: initialEntries = null, legacy = null } = {}) {
  const nodes = new Map([...html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)].map(match => {
    const element = new Element(match[1]); element.hidden = /\shidden(?:\s|>|\/)/.test(match[0]);
    return [match[1], element];
  }));
  const entries = new Map(initialEntries ?? []);
  if (raw !== null) entries.set(SAVE_KEY, raw);
  if (legacy !== null) entries.set(LEGACY_SAVE_KEY, legacy);
  let writes = 0, time = 100, callbacks, resolveLoad, rejectLoad, menuActions;
  const input = { moveX: 0, moveY: 0, attack: false, pointer: null };
  const frames = [], observed = {};
  const storage = { getItem(key) { return entries.get(key) ?? null; }, setItem(key, value) {
    assert.ok([SAVE_KEY, OPTIONS_KEY].includes(key), 'Production writes only current saves or device options');
    if (key === SAVE_KEY && failWrite || key === OPTIONS_KEY && failOptions) throw Error('blocked');
    entries.set(key, value); if (key === SAVE_KEY) writes++;
  } };
  const document = new Element('document'), queries = new Element('queries'), window = new Element('window');
  document.body = new Element('body');
  document.getElementById = id => { assert.ok(nodes.has(id), 'Production HTML contains ' + id); return nodes.get(id); };
  document.querySelector = selector => queries.querySelector(selector);
  document.querySelectorAll = () => [];
  document.createElement = () => new Element();
  vm.runInNewContext(main, {
    createGame(seed) { observed.game = createGame(seed); return observed.game; }, TIERS, BIOMES, WEAPONS, getWeaponProgress, getGatheringProgress, getComboDisplay, getParryDisplay, RPG,
    createSaveStore: () => createSaveStore(() => storage, () => 1000000 + time),
    createRewardFeed(options) { observed.rewards = createRewardFeed(options); return observed.rewards; }, formatRewardEntry,
    createMainMenu(_root, options) {
      menuActions = options; observed.menu = { visible: false, panel: null, snapshot: null, message: '' };
      return {
        render(snapshot) { observed.menu.snapshot = snapshot; },
        show(panel = 'main') { observed.menu.visible = true; observed.menu.panel = panel; options.onVisibilityChange(true); },
        hide() { observed.menu.visible = false; options.onVisibilityChange(false); },
        setMessage(value) { observed.menu.message = value; },
      };
    },
    Renderer: class {
      constructor() { observed.renderer = this; observed.constructedStatus = observed.game.state.status; this.introOffset = 1; this.animator = new HeroAnimator(); this.targetAngle = 0; this.reducedMotion = false; }
      load() { return new Promise((resolve, reject) => { resolveLoad = resolve; rejectLoad = reject; }); }
      render(state, dt) { observed.pose = this.animator.update(state.player, dt); }
      movement(x, y) { return { x, y }; }
    },
    createControls(_canvas, actions) { callbacks = actions; return { clear() { observed.controlClears = (observed.controlClears || 0) + 1; Object.assign(input, { moveX: 0, moveY: 0, attack: false, pointer: null }); }, focus() { observed.canvasFocuses = (observed.canvasFocuses || 0) + 1; }, sample() { return input; } }; },
    dispatchAttack, dispatchHeldAttack, selectAutoAimTarget, document, window,
    localStorage: storage,
    matchMedia: () => ({ matches: false }), performance: { now: () => time }, requestAnimationFrame(fn) { frames.push(fn); },
    console: { error() {} }, location: { reload() { observed.reload = true; } },
  });
  return { nodes, queries, window, callbacks, observed, input, entries, get bytes() { return entries.get(SAVE_KEY) ?? null; }, get legacyBytes() { return entries.get(LEGACY_SAVE_KEY) ?? null; }, get writes() { return writes; },
    menuAction(type, payload) { return menuActions.onAction(type, payload); },
    hideMenu() { observed.menu.visible = false; menuActions.onVisibilityChange(false); },
    tick(now) { time = now; frames.shift()(time); },
    async load(ok = true) { ok ? resolveLoad() : rejectLoad(Error('asset failed')); await Promise.resolve(); await Promise.resolve(); },
  };
}

function record(status = 'playing') {
  const game = createGame(44); game.startRun(); game.state.profile.weaponXP.sword = 30; game.state.player.weaponXP.sword = 30;
  if (status === 'camp' || status === 'victory') {
    if (status === 'victory') game.newLevel(4);
    const state = game.state;
    state.boss.hp = 0; state.boss.state = 'dead'; state.bossDefeated = true; state.exit.active = true;
    state.kills = state.quota; state.player.x = state.exit.x; state.player.y = state.exit.y;
    assert.equal(game.interact(), true);
  } else if (status === 'dead') { game.state.player.hp = 0; game.state.status = 'dead'; }
  assert.equal(game.state.status, status);
  return JSON.stringify({ version: 2, savedAt: 999000, engine: game.exportSave() });
}

test('production Parry action synchronizes HUD and touch hint through active window and recovery', async () => {
  const h = await harness(); await h.load(); h.hideMenu(); h.nodes.get('start-button').click();
  const button = h.queries.querySelector('[data-touch="parry"]');
  assert.equal(button.dataset.ready, 'true'); assert.equal(button.dataset.state, 'ready');
  assert.equal(h.nodes.get('parry-touch-status').textContent, 'Ready');
  h.callbacks.onAction('parry');
  assert.equal(h.observed.game.state.player.parryAction.elapsed, 0);
  assert.equal(h.nodes.get('parry-status').textContent, 'Parry ready');
  assert.equal(h.nodes.get('parry-touch-status').textContent, 'Guard');
  assert.equal(button.dataset.state, 'window'); assert.equal(button.dataset.ready, 'false');
  h.callbacks.onBlur();
  for (let i = 0; i < 21; i++) h.observed.game.update(.01);
  h.tick(300);
  assert.equal(h.nodes.get('parry-status').textContent, 'Parry recovering');
  assert.equal(h.nodes.get('parry-touch-status').textContent, 'Recover');
  assert.equal(button.dataset.state, 'recovery');
  for (let i = 0; i < 30; i++) h.observed.game.update(.01);
  h.tick(301);
  assert.equal(button.dataset.state, 'cooldown', 'Parry feedback updates on the next frame, inside the general 90ms HUD interval');
  assert.equal(h.nodes.get('parry-touch-status').textContent, '0.2s');
});

test('startup restores before renderer creation and holds playing progress until assets and explicit Resume', async () => {
  const h = await harness(record());
  assert.equal(h.observed.constructedStatus, 'playing'); assert.equal(h.observed.renderer.introOffset, 0);
  h.tick(200); assert.equal(h.observed.game.state.time, 0); assert.equal(h.writes, 0);
  assert.equal(h.nodes.get('start-button').disabled, true);
  await h.load(); assert.equal(h.nodes.get('start-button').textContent, 'Resume saved expedition');
  assert.equal(h.observed.game.state.player.weaponXP.sword, 30);
  h.nodes.get('start-button').click(); h.tick(300);
  assert.ok(h.observed.game.state.time > 0);
});

test('restored upward engine travel keeps the real animator facing up on its first paused preview', async () => {
  const game = createGame(106); game.startRun();
  const before = game.state.player.y;
  game.update(.1, { moveY: -1 });
  assert.ok(game.state.player.y < before, 'The saved direction comes from actual upward movement');
  const engine = game.exportSave();
  assert.deepEqual(engine.lastMove, { x: 0, y: -1 });
  const h = await harness(JSON.stringify({ version: 2, savedAt: 999000, engine }));
  await h.load(); h.tick(200);
  assert.equal(h.nodes.get('start-button').textContent, 'Resume saved expedition');
  assert.equal(h.observed.game.state.time, engine.state.time, 'The preview remains paused');
  assert.equal(h.observed.pose.state, 'idle'); assert.equal(h.observed.pose.facing, -Math.PI / 2);
  assert.equal(h.observed.pose.moveFacing, -Math.PI / 2); assert.equal(h.observed.pose.frame, 4);
  assert.equal(h.observed.pose.combatFrame, null); assert.equal(h.observed.renderer.animator.walkDistance, 0);
  for (const heading of [undefined, NaN, Infinity]) {
    h.observed.renderer.animator.reset(heading);
    assert.equal(h.observed.renderer.animator.current.facing, Math.PI / 2, 'Default and invalid resets keep the original new-run facing');
    assert.equal(h.observed.renderer.animator.current.frame, 0);
  }
});

test('New expedition and Keep preserve the run; confirmed Start fresh replaces its map while retaining profile XP', async () => {
  const h = await harness(record()); await h.load(); h.hideMenu();
  const before = h.bytes, seed = h.observed.game.state.seed;
  h.nodes.get('new-expedition-button').click();
  assert.equal(h.nodes.get('restart-confirmation').hidden, false); assert.equal(h.bytes, before);
  h.nodes.get('keep-expedition-button').click(); assert.equal(h.bytes, before);
  h.nodes.get('new-expedition-button').click(); h.nodes.get('confirm-new-button').click();
  assert.notEqual(h.observed.game.state.seed, seed); assert.equal(h.observed.game.state.profile.weaponXP.sword, 30); assert.equal(h.observed.game.state.player.weaponXP.sword, 30);
  assert.equal(JSON.parse(h.bytes).engine.state.seed, h.observed.game.state.seed);
});

test('invalid and future saves survive startup, backgrounding and reset cancellation byte-for-byte', async () => {
  for (const raw of ['{bad saved bytes', JSON.stringify({ version: 99 })]) {
    const h = await harness(raw); await h.load(); h.hideMenu(); h.window.fire('pagehide');
    assert.equal(h.bytes, raw); assert.equal(h.writes, 0);
    h.nodes.get('start-button').click(); assert.equal(h.nodes.get('restart-confirmation').hidden, false);
    h.nodes.get('keep-expedition-button').click(); assert.equal(h.bytes, raw);
    h.nodes.get('start-button').click(); h.nodes.get('confirm-new-button').click();
    assert.equal(JSON.parse(h.bytes).version, 2); assert.equal(h.writes, 1);
  }
});

test('active runs checkpoint every5s and save Pack mutations, close and background pause', async () => {
  const h = await harness(); await h.load(); h.hideMenu(); h.nodes.get('start-button').click();
  assert.equal(h.writes, 1); h.tick(5200); assert.equal(h.writes, 2);
  h.nodes.get('pack-button').click(); assert.equal(h.writes, 3);
  const food = h.observed.game.state.player.resources.food;
  h.nodes.get('eat-food').click(); assert.equal(JSON.parse(h.bytes).engine.state.player.resources.food, food - 1);
  const afterFood = h.writes; h.nodes.get('close-camp').click(); assert.equal(h.writes, afterFood + 1);
  h.callbacks.onBlur(); assert.equal(h.writes, afterFood + 2);
  const frozenTime = h.observed.game.state.time; h.tick(5400); assert.equal(h.observed.game.state.time, frozenTime);
});

test('restored camp stays frozen and saves relic choices/backgrounding before continuing', async () => {
  const h = await harness(record('camp')); await h.load(); h.hideMenu(); h.tick(500);
  assert.equal(h.observed.game.state.status, 'camp'); assert.equal(h.nodes.get('start-button').disabled, true);
  h.nodes.get('relic-choices').children[0].click();
  assert.ok(JSON.parse(h.bytes).engine.state.camp.selected); assert.equal(h.nodes.get('start-button').disabled, false);
  h.callbacks.onBlur(); assert.equal(JSON.parse(h.bytes).engine.state.status, 'camp');
  h.nodes.get('start-button').click(); assert.equal(h.observed.game.state.status, 'playing');
  assert.equal(JSON.parse(h.bytes).engine.state.levelIndex, 1);
});

test('asset failures never overwrite restored playing/camp saves and leave Reload available', async () => {
  for (const status of ['playing', 'camp']) {
    const raw = record(status), h = await harness(raw); await h.load(false); h.window.fire('pagehide');
    assert.equal(h.bytes, raw); assert.equal(h.writes, 0);
    assert.equal(h.nodes.get('start-button').textContent, 'Reload game'); assert.equal(h.nodes.get('start-button').disabled, false);
  }
});

test('terminal write or serialization failures warn without stopping the frame or deleting the older save', async () => {
  for (const failure of ['write', 'serialization']) {
    const raw = record(), h = await harness(raw, { failWrite: failure === 'write' }); await h.load(); h.hideMenu(); h.nodes.get('start-button').click();
    if (failure === 'serialization') h.observed.game.exportSave = () => { throw Error('Snapshot unavailable'); };
    h.observed.game.state.status = 'dead'; h.observed.game.state.player.hp = 0; h.tick(200);
    assert.equal(h.bytes, raw); assert.equal(h.writes, 0);
    for (const id of ['save-status', 'pack-save-status']) assert.match(h.nodes.get(id).textContent, /could not be saved.*older save may remain/);
    h.tick(400); // The next frame is still scheduled after the failed save.
  }
});

test('terminal records are saved immediately and restored as end screens without resurrecting the expedition', async () => {
  const active = await harness(); await active.load(); active.hideMenu(); active.nodes.get('start-button').click();
  active.observed.game.state.status = 'dead'; active.observed.game.state.player.hp = 0; active.tick(200);
  assert.equal(JSON.parse(active.bytes).engine.state.status, 'dead');
  for (const status of ['dead', 'victory']) {
    const h = await harness(record(status)); await h.load(); h.hideMenu(); h.tick(600);
    assert.equal(h.observed.game.state.status, status); assert.notEqual(h.nodes.get('start-button').textContent, 'Resume saved expedition');
    h.nodes.get('start-button').click(); assert.equal(h.nodes.get('restart-confirmation').hidden, false);
  }
});

test('root menu opens before assets and blocks expedition or shop commands until loading succeeds', async () => {
  const h = await harness();
  assert.equal(h.observed.menu.visible, true); assert.equal(h.observed.menu.panel, 'main');
  assert.equal(h.observed.menu.snapshot.session.loading, true); assert.equal(h.observed.menu.snapshot.session.canResume, false);
  const initialProfile = structuredClone(h.observed.game.state.profile);
  assert.equal(h.menuAction('newExpedition', { difficulty: '2' }).ok, false);
  assert.equal(h.menuAction('purchaseDemo', { productId: 'moss-thread' }).ok, false);
  assert.deepEqual(h.observed.game.state.profile, initialProfile); assert.equal(h.writes, 0);
  await h.load();
  assert.equal(h.observed.menu.snapshot.session.loading, false);
  assert.equal(h.menuAction('newExpedition', { difficulty: '3' }).ok, true);
  assert.equal(h.observed.menu.visible, false); assert.equal(h.observed.game.state.status, 'playing');
  assert.equal(h.observed.game.state.difficulty, 3); assert.equal(JSON.parse(h.bytes).version, 2);
});

test('real demo purchase and cosmetic equip save from the ready menu, reload, and survive a new expedition', async () => {
  const h = await harness(); await h.load();
  assert.equal(h.observed.game.state.status, 'ready');
  assert.equal(h.menuAction('purchaseDemo', { productId: 'moss-thread' }).ok, true);
  assert.equal(h.menuAction('equipCosmetic', { cosmeticId: 'moss-thread' }).ok, true);
  const saved = JSON.parse(h.bytes);
  assert.equal(saved.version, 2); assert.equal(saved.engine.version, 2); assert.equal(saved.engine.state.status, 'ready');
  assert.equal(saved.engine.state.profile.wallet.gems, 75); assert.equal(saved.engine.state.profile.activeCosmetic, 'moss-thread');
  const reload = await harness(null, { entries: h.entries }); await reload.load();
  assert.equal(reload.observed.menu.visible, true); assert.equal(reload.observed.menu.snapshot.profile.wallet.gems, 75);
  assert.deepEqual(reload.observed.game.state.profile.cosmetics, ['moss-thread']);
  assert.equal(reload.menuAction('newExpedition', { difficulty: '2' }).ok, true);
  assert.equal(reload.observed.game.state.profile.wallet.gems, 75);
  const again = await harness(null, { entries: reload.entries }); await again.load();
  assert.equal(again.observed.game.state.status, 'playing'); assert.equal(again.observed.menu.visible, true);
  assert.equal(again.observed.game.state.profile.activeCosmetic, 'moss-thread'); assert.equal(again.observed.game.state.profile.wallet.gems, 75);
});

test('opening the menu clears held input and queued attacks, freezes real simulation, and respects background pause', async () => {
  const h = await harness(); await h.load(); h.menuAction('newExpedition', { difficulty: '1' }); h.tick(200);
  const game = h.observed.game; assert.equal(game.attack(), true); game.attack(); game.attack();
  assert.equal(game.state.player.attackQueue.length, 2);
  Object.assign(h.input, { moveX: 1, attack: true }); const actionId = game.state.player.attackAction.id;
  const before = { time: game.state.time, x: game.state.player.x, elapsed: game.state.player.attackAction.elapsed, clears: h.observed.controlClears };
  h.nodes.get('menu-button').click();
  assert.equal(h.observed.menu.visible, true); assert.equal(game.state.player.attackQueue.length, 0);
  assert.equal(game.state.player.attackAction.id, actionId); assert.ok(h.observed.controlClears > before.clears);
  assert.equal(h.input.moveX, 0); assert.equal(h.input.attack, false);
  h.callbacks.onAction('dash'); h.callbacks.onEquip('bow'); h.callbacks.onPack(); h.tick(6000);
  assert.equal(game.state.time, before.time); assert.equal(game.state.player.x, before.x);
  assert.equal(game.state.player.attackAction.elapsed, before.elapsed); assert.equal(game.state.player.dashTime, 0);
  assert.equal(game.state.player.weapon, 'sword'); assert.equal(h.nodes.get('camp-panel').hidden, true);
  const focusBeforeClose = h.observed.canvasFocuses;
  h.menuAction('closeMenu'); assert.ok(h.observed.canvasFocuses > focusBeforeClose, 'The bridge restores Canvas input focus after the presenter returns focus to its menu trigger');
  h.tick(6100); assert.ok(game.state.time > before.time, 'Closing an active-run menu resumes its prior running state');
  h.nodes.get('menu-button').click(); h.callbacks.onBlur(); h.menuAction('closeMenu');
  const backgroundTime = game.state.time; h.tick(6200); assert.equal(game.state.time, backgroundTime, 'A backgrounded menu cannot accidentally resume the expedition');
  h.menuAction('continueExpedition'); h.tick(6300); assert.ok(game.state.time > backgroundTime);
});

test('menu options persist separately, restore real renderer preferences, and blocked settings retain prior values', async () => {
  const h = await harness(); await h.load();
  const result = h.menuAction('updateOptions', { sound: false, camera: 'angled', motion: 'reduced' });
  assert.equal(result.ok, true); assert.equal(h.observed.renderer.targetAngle, 1); assert.equal(h.observed.renderer.reducedMotion, true);
  assert.equal(h.nodes.get('sound-button').attributes['aria-label'], 'Enable sound'); assert.equal(h.writes, 0);
  const savedOptions = h.entries.get(OPTIONS_KEY); assert.equal(JSON.parse(savedOptions).version, 1);
  const reload = await harness(null, { entries: h.entries }); await reload.load();
  assert.equal(reload.observed.renderer.targetAngle, 1); assert.equal(reload.observed.renderer.reducedMotion, true);
  assert.equal(reload.observed.menu.snapshot.options.sound, false);
  const blocked = await harness(null, { entries: h.entries, failOptions: true }); await blocked.load();
  const failure = blocked.menuAction('updateOptions', { sound: true, camera: 'top-down', motion: 'system' });
  assert.equal(failure.ok, false); assert.match(failure.message, /previous settings are retained/);
  assert.equal(blocked.entries.get(OPTIONS_KEY), savedOptions); assert.equal(blocked.observed.renderer.targetAngle, 1);
  assert.equal(blocked.observed.renderer.reducedMotion, true); assert.equal(blocked.observed.menu.snapshot.options.sound, false); assert.equal(blocked.writes, 0);
});

test('unreadable current saves block profile transactions and background writes until explicit confirmed fresh start', async () => {
  const invalidEngine = JSON.parse(record()); invalidEngine.engine.state.profile.wallet.gems = -1;
  for (const raw of ['{unreadable current', JSON.stringify({ version: 99 }), JSON.stringify(invalidEngine)]) {
    const legacy = 'Older read-only save bytes'; const h = await harness(raw, { legacy }); await h.load();
    assert.match(h.observed.menu.snapshot.saveLabel, /Starting fresh will replace/);
    const before = structuredClone(h.observed.game.state.profile);
    for (const [type, payload] of [['demoGemPack', { gems: 100 }], ['purchaseDemo', { productId: 'moss-thread' }]]) {
      const blocked = h.menuAction(type, payload); assert.equal(blocked.ok, false); assert.match(blocked.message, /Confirm a new expedition/);
    }
    h.window.fire('pagehide'); h.tick(6000);
    assert.equal(h.bytes, raw); assert.equal(h.legacyBytes, legacy); assert.equal(h.writes, 0); assert.deepEqual(h.observed.game.state.profile, before);
    assert.equal(h.menuAction('newExpedition', { difficulty: '1' }).ok, true);
    assert.equal(JSON.parse(h.bytes).version, 2); assert.equal(h.legacyBytes, legacy); assert.equal(h.writes, 1);
  }
});

test('a menu purchase with failed storage stays in memory and reports the unsaved state without replacing old bytes', async () => {
  const raw = record(); const h = await harness(raw, { failWrite: true }); await h.load();
  const result = h.menuAction('purchaseDemo', { productId: 'moss-thread' });
  assert.equal(result.ok, true); assert.match(result.message, /could not be saved.*older save may remain/);
  assert.match(result.saveLabel, /could not be saved.*older save may remain/);
  assert.equal(h.observed.game.state.profile.wallet.gems, 75); assert.equal(h.bytes, raw); assert.equal(h.writes, 0);
  const reload = await harness(raw); await reload.load();
  assert.equal(reload.observed.game.state.profile.wallet.gems, 100); assert.deepEqual(reload.observed.game.state.profile.cosmetics, []);
});

function rewardArena(h) {
  const game=h.observed.game,s=game.state,p=s.player,original=s.enemies[0];
  s.map.tiles=s.map.tiles.map((_,i)=>i%s.map.cols===0||i%s.map.cols===s.map.cols-1||i<s.map.cols||i>=s.map.cols*(s.map.rows-1)?1:0);
  s.enemies=[];s.destructibles=[];s.pickups=[];s.projectiles=[];s.effects=[];s.telegraphs=[];
  Object.assign(p,{x:200,y:200,facing:0,invulnerable:999});
  Object.assign(original,{type:'slime',x:245,y:200,r:12,hp:1,maxHp:1,state:'curled',curlTime:100,attackTimer:100,vx:0,vy:0,level:1,difficulty:1});
  return {game,s,p,enemy:original};
}
const rewards=h=>h.observed.rewards.entries(h.observed.game.state.time);
const total=(entries,key)=>entries.reduce((sum,entry)=>sum+entry[key],0);

test('production attack frames report a real contact kill and automatic collection once, with truthful compact HUD', async()=>{
  const h=await harness();await h.load();h.menuAction('newExpedition',{difficulty:'1'});
  const {s,enemy}=rewardArena(h);s.enemies=[enemy];const owned=new Set(s.profile.inventory.map(item=>item.id));
  assert.deepEqual(rewards(h),[]);h.callbacks.onAction('attack');
  assert.ok(s.player.attackAction,'The production physical-press helper commits the real attack');
  assert.deepEqual(rewards(h),[],'Pressing Attack itself grants no XP or loot');
  h.tick(140);assert.equal(enemy.hp,1);assert.deepEqual(rewards(h),[]);
  h.tick(180);assert.equal(enemy.hp,0);assert.equal(s.kills,1);
  const earned=rewards(h);assert.equal(earned.length,1);assert.equal(total(earned,'characterXP'),10);
  assert.equal(total(earned,'copper'),s.profile.wallet.copper);assert.ok(total(earned,'copper')>0);
  assert.equal(total(earned,'itemCount'),s.profile.inventory.filter(item=>!owned.has(item.id)).length);
  h.tick(300);assert.equal(h.nodes.get('progression-level').textContent,'Lv1 / 150');
  assert.equal(h.nodes.get('progression-coins').textContent,RPG.formatCoins(s.profile.wallet.copper).label);
  assert.equal(h.nodes.get('reward-feed').hidden,false);assert.equal(h.nodes.get('reward-feed').children.length,1);
  assert.equal(h.nodes.get('reward-feed').children[0].textContent,formatRewardEntry(rewards(h)[0]));
  h.tick(340);assert.equal(total(rewards(h),'characterXP'),10);assert.equal(total(rewards(h),'copper'),earned[0].copper,'A later unchanged frame cannot repeat earned currency');
});

test('an instant Q kill is recorded before another frame, while its coins appear only after real pickup', async()=>{
  const h=await harness();await h.load();h.menuAction('newExpedition',{difficulty:'1'});
  const {game,s,enemy}=rewardArena(h);s.enemies=[enemy];const time=s.time;
  h.callbacks.onAction('ability');assert.equal(s.time,time,'The action is synchronous rather than a frame-driven normal strike');
  assert.equal(s.kills,1);assert.equal(enemy.hp,0);assert.equal(total(rewards(h),'characterXP'),10);
  assert.equal(total(rewards(h),'copper'),0);assert.equal(total(rewards(h),'itemCount'),0);
  assert.ok(s.pickups.some(item=>item.type==='loot'),'Created world loot is not yet owned inventory');
  h.tick(140);assert.ok(game.state.profile.wallet.copper>0);
  assert.equal(total(rewards(h),'copper'),game.state.profile.wallet.copper);assert.equal(total(rewards(h),'characterXP'),10);
});

test('ready purchases, demo grants, salvage, restored profiles and new-expedition retention do not produce earned rewards', async()=>{
  const h=await harness();await h.load();assert.deepEqual(rewards(h),[]);
  const bought=h.menuAction('purchaseDemo',{productId:'keen-prism'});assert.equal(bought.ok,true);assert.deepEqual(rewards(h),[]);
  assert.equal(h.menuAction('demoGemPack',{gems:100}).ok,true);assert.deepEqual(rewards(h),[]);
  assert.equal(h.menuAction('salvageItem',{itemId:bought.itemId}).ok,true);
  assert.equal(h.observed.game.state.profile.wallet.copper,5);assert.deepEqual(rewards(h),[],'Selling an item is not newly collected combat loot');
  const reload=await harness(null,{entries:h.entries});await reload.load();reload.tick(200);
  assert.equal(reload.observed.game.state.profile.wallet.copper,5);assert.deepEqual(rewards(reload),[]);
  assert.equal(reload.nodes.get('progression-coins').textContent,'5c');assert.equal(reload.nodes.get('reward-feed').hidden,true);
  assert.equal(reload.menuAction('newExpedition',{difficulty:'1'}).ok,true);reload.tick(240);
  assert.equal(reload.observed.game.state.profile.wallet.copper,5);assert.deepEqual(rewards(reload),[]);
  const active=await harness(record());await active.load();active.tick(200);assert.deepEqual(rewards(active),[],'Loading saved weapon progress does not replay an old earning');
});

test('a full pack delays loot notification until collection, excludes salvage coins, freezes feed time on pause and clears on restart', async()=>{
  const h=await harness();await h.load();h.menuAction('newExpedition',{difficulty:'1'});
  const {game,s}=rewardArena(h);const fill=RPG.collectLoot(s.profile,{copper:0,items:Array.from({length:RPG.MAX_INVENTORY-5},()=>({kind:'power',powerId:'flow-knot',level:1}))});
  assert.equal(fill.ok,true);s.profile=fill.profile;game.equipGear('starter-sword');
  s.kills=s.quota;Object.assign(s.boss,{state:'chase',x:245,y:200,hp:1,maxHp:1,level:1,difficulty:1,actionTimer:100});
  h.callbacks.onAction('ability');assert.equal(s.boss.hp,0);assert.equal(total(rewards(h),'characterXP'),50);
  h.tick(140);const waiting=s.pickups.find(item=>item.type==='loot');assert.ok(waiting?.blocked);
  assert.equal(total(rewards(h),'copper'),0);assert.equal(total(rewards(h),'itemCount'),0);
  h.nodes.get('menu-button').click();
  for(const id of s.profile.inventory.slice(-2).map(item=>item.id))assert.equal(h.menuAction('salvageItem',{itemId:id}).ok,true);
  assert.equal(s.profile.wallet.copper,10);assert.equal(total(rewards(h),'copper'),0);
  h.menuAction('closeMenu');h.tick(180);
  assert.equal(total(rewards(h),'copper'),waiting.loot.copper);assert.equal(total(rewards(h),'itemCount'),2);
  assert.equal(s.profile.wallet.copper,waiting.loot.copper+10);assert.equal(s.profile.inventory.length,RPG.MAX_INVENTORY);
  const frozen=structuredClone(rewards(h)),worldTime=s.time;
  h.nodes.get('pause-button').click();h.tick(10000);h.tick(20000);
  assert.equal(s.time,worldTime);assert.deepEqual(rewards(h),frozen,'Wall-clock waiting cannot consume simulation-timed feed TTL');
  assert.equal(h.nodes.get('reward-feed').hidden,true);
  h.nodes.get('pause-button').click();assert.equal(h.nodes.get('reward-feed').hidden,false);assert.deepEqual(rewards(h),frozen);
  h.nodes.get('menu-button').click();assert.equal(h.menuAction('newExpedition',{difficulty:'1'}).ok,true);
  assert.deepEqual(rewards(h),[]);assert.equal(h.nodes.get('reward-feed').children.length,0);
  assert.equal(s.profile.wallet.copper,waiting.loot.copper+10,'Resetting the transient feed cannot reset permanent earned currency');
});
