import { createGame, TIERS, BIOMES, WEAPONS, getWeaponProgress, getGatheringProgress } from './engine.js?v=0.5.1-rewards';
import { Renderer } from './renderer.js?v=0.5.1-rewards';
import { createControls, dispatchAttack, dispatchHeldAttack, selectAutoAimTarget } from './controls.js?v=0.5.1-rewards';
import { getComboDisplay, getParryDisplay } from './combat.js?v=0.5.1-rewards';
import { createSaveStore } from './persistence.js?v=0.5.1-rewards';
import * as RPG from './progression.js?v=0.5.1-rewards';
import { createMainMenu } from './menu-ui.js?v=0.5.1-rewards';
import { createRewardFeed, formatRewardEntry } from './rewards-ui.js?v=0.5.1-rewards';

const $ = (id) => document.getElementById(id);
const saveStore = createSaveStore(), initialSave = saveStore.read();
const game = createGame(Math.floor(Math.random() * 0x7fffffff));
const rewardFeed = createRewardFeed();
let rewardKey = '';
const restored = initialSave.status === 'available' && typeof game.restoreSave === 'function' && game.restoreSave(initialSave.save.engine);
let savedRecordExists = ['available', 'invalid', 'incompatible'].includes(initialSave.status);
let canSaveCurrent = restored || !savedRecordExists;
let savedAt = restored ? initialSave.save.savedAt : null;
let saveWarning = initialSave.status === 'unavailable' ? 'Saving is unavailable in this browser. Keep this tab open to continue.'
  : initialSave.status === 'incompatible' ? 'This saved expedition needs another game version. Starting fresh will replace it.'
  : initialSave.status === 'invalid' || initialSave.status === 'available' && !restored ? 'The saved expedition could not be read. Starting fresh will replace it.' : '';
let savedResumePending = restored && game.state.status === 'playing', confirmingRestart = false;
const canvas = $('game'), renderer = new Renderer(canvas);
if (restored) {
  renderer.introOffset = 0;
  const { lastMove } = initialSave.save.engine;
  renderer.animator.reset(Math.hypot(lastMove.x, lastMove.y) > 0 ? Math.atan2(lastMove.y, lastMove.x) : game.state.player.facing);
}
const OPTIONS_KEY = 'thornwild.expanded.options.v1';
function readOptions() {
  const defaults = { sound: true, camera: 'top-down', motion: 'system' };
  try {
    const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY));
    if (saved?.version !== 1 || typeof saved.sound !== 'boolean' || !['top-down', 'angled'].includes(saved.camera) || !['system', 'reduced'].includes(saved.motion)) return defaults;
    return { sound: saved.sound, camera: saved.camera, motion: saved.motion };
  } catch { return defaults; }
}
let options = readOptions();
let loaded = false, loadError = false, paused = savedResumePending, packOpen = false, soundEnabled = options.sound;
let menuOpen = false, pausedBeforeMenu = paused;
let lastTime = performance.now(), lastUI = 0, lastAutosave = lastTime, overlayState = '', previousLevel = game.state.levelIndex, relicKey = '';
let previousStatus = game.state.status;
let audio;
const seenEffects = new Set();
const mobile = () => matchMedia('(max-width: 900px)').matches;
const text = (id, value) => { const el = $(id); if (el && el.textContent !== String(value)) el.textContent = value; };
const difficulties = [
  { id: '1', name: 'Wayfarer', description: 'A gentler crossing for learning the wild.', lootLabel: 'Enemy-level items. Lower coin yield and rarity.' },
  { id: '2', name: 'Adventurer', description: 'Harder encounters with better rewards.', lootLabel: 'Enemy-level items. Improved coins and rare finds.' },
  { id: '3', name: 'Veteran', description: 'Dangerous enemies for a prepared loadout.', lootLabel: 'Enemy-level items. More uncommon and rare finds.' },
  { id: '4', name: 'Nightmare', description: 'Punishing encounters and valuable spoils.', lootLabel: 'Enemy-level items. High coin yield and rarity.' },
  { id: '5', name: 'Chaos', description: 'The toughest crossing. Bring food and master your timing.', lootLabel: 'Enemy-level items. Best rarity and coin yield.' },
];
const menu = createMainMenu($('rpg-menu'), { helpers: RPG, onAction: handleMenuAction, onVisibilityChange: setMenuVisibility });

function renderMenu() {
  const s = game.state;
  menu.render({ profile: s.profile, weaponFamily: s.player.weapon, options,
    saveLabel: saveWarning || 'Your character and wallet are saved in this browser.',
    session: { canResume: loaded && !loadError && (s.status === 'playing' || s.status === 'camp' && !!s.camp?.selected),
      canReturn: loaded && !loadError && s.status !== 'ready', ended: ['dead', 'victory'].includes(s.status),
      loading: !loaded || loadError, biome: s.biome.name, difficulty: String(s.difficulty || 1),
      canForge: s.status === 'ready' || s.status === 'camp' || s.player.nearForge,
      newExpeditionSummary: 'Replace this map, supplies, relics and expedition progress. Keep your character, weapon levels, owned equipment, sigils and wallet.' }, difficulties });
}

function setMenuVisibility(open) {
  if (open === menuOpen) return;
  menuOpen = open;
  controls.clear(); game.clearAttackBuffer();
  if (open) {
    pausedBeforeMenu = paused;
    if (game.state.status === 'playing') paused = true;
    confirmingRestart = false;
    if (packOpen) { packOpen = false; $('camp-panel').hidden = true; $('pack-button').setAttribute('aria-expanded', 'false'); document.body.classList.toggle('pack-open', false); }
    autosave();
  } else if (game.state.status === 'playing') paused = pausedBeforeMenu || !loaded || loadError;
  document.body.classList.toggle('menu-open', open);
  document.querySelector('.app-shell').inert = open;
  $('camp-panel').inert = open;
  updateUI();
}

function openMenu(panel = 'main') { if (loadError) return; renderMenu(); menu.show(panel); renderMenu(); }

function closeMenu() {
  menu.hide();
  if (game.state.status === 'playing' && !paused) controls.focus();
}

function applyOptions(next, persist = true) {
  const candidate = { ...options, ...next };
  if (typeof candidate.sound !== 'boolean' || !['top-down', 'angled'].includes(candidate.camera) || !['system', 'reduced'].includes(candidate.motion)) return { ok: false, reason: 'invalid-options' };
  if (persist) {
    try { localStorage.setItem(OPTIONS_KEY, JSON.stringify({ version: 1, ...candidate })); }
    catch { return { ok: false, message: 'Settings could not be saved. Your previous settings are retained.' }; }
  }
  options = candidate; soundEnabled = candidate.sound;
  renderer.targetAngle = candidate.camera === 'angled' ? 1 : 0;
  renderer.reducedMotion = candidate.motion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  $('camera-button').setAttribute('aria-pressed', String(candidate.camera === 'angled'));
  $('camera-button').innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h4l2-3h5l2 3h3v13H4z"/><circle cx="12" cy="13" r="3"/></svg><span>${candidate.camera === 'angled' ? 'Angled' : 'Top-down'} <kbd>C</kbd></span>`;
  updateUI(); return { ok: true, options };
}

function handleMenuAction(type, payload = {}) {
  if (type === 'closeMenu') { closeMenu(); return { ok: true, message: '' }; }
  if (type === 'updateOptions') { activateAudio(); return applyOptions(payload); }
  if (!loaded || loadError) return { ok: false, message: loadError ? 'Game assets did not load. Reload the page to try again.' : 'Game artwork is still loading.' };
  if (type === 'newExpedition') {
    const difficulty = Number(payload.difficulty);
    if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5) return { ok: false, reason: 'invalid-difficulty' };
    menu.hide(); startFresh({ difficulty }); return { ok: true, profile: game.state.profile, message: '' };
  }
  if (type === 'continueExpedition') {
    if (!['playing', 'camp'].includes(game.state.status) || game.state.status === 'camp' && !game.state.camp?.selected) return { ok: false, message: 'Choose a relic at camp before continuing.' };
    menu.hide(); if (game.state.status === 'playing') paused = true; startOrResume(); return { ok: true, message: '' };
  }
  if (!canSaveCurrent) return { ok: false, message: 'The existing save could not be read. Confirm a new expedition before changing this profile.' };
  let result;
  if (type === 'demoGemPack') result = game.grantDemoGems(payload.gems);
  else if (type === 'purchaseDemo') result = game.buyDemo(payload.productId, { targetItemId: payload.targetItemId });
  else if (type === 'equipItem') result = game.equipGear(payload.itemId);
  else if (type === 'socketPower') result = game.socketPower(payload.itemId, payload.slot, payload.powerId);
  else if (type === 'selectActivePower') result = game.selectPower(payload.powerId);
  else if (type === 'equipCosmetic') result = game.equipCosmetic(payload.cosmeticId);
  else if (type === 'salvageItem') result = game.salvageItem(payload.itemId);
  else if (type === 'upgradeItem') result = game.upgradeItem(payload.itemId);
  else return { ok: false, reason: 'unknown-command' };
  if (result.ok) { autosave(); updateUI(); return { ...result, profile: game.state.profile,
    saveLabel: saveWarning || 'Your character and wallet are saved in this browser.',
    message: saveWarning || (type === 'demoGemPack' ? 'Free demo gems added. No real charge.' : 'Loadout updated and saved in this browser.') }; }
  return result;
}

function tone(frequency, length = .09, type = 'sine', volume = .025) {
  if (!soundEnabled || !audio || audio.state !== 'running') return;
  const oscillator = audio.createOscillator(), gain = audio.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, audio.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(Math.max(50, frequency * .5), audio.currentTime + length);
  gain.gain.setValueAtTime(volume, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + length);
  oscillator.connect(gain); gain.connect(audio.destination);
  oscillator.start(); oscillator.stop(audio.currentTime + length);
}

function activateAudio() {
  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!audio && Audio) audio = new Audio();
    if (audio?.state === 'suspended') audio.resume().catch(() => {});
  } catch { /* Audio is optional on browsers that block it. */ }
}

const controls = createControls(canvas, {
  onAction: performAction, onCamera: toggleCamera, onPack: () => setPack(!packOpen),
  onPause: () => menuOpen ? closeMenu() : confirmingRestart ? setRestartConfirmation(false) : packOpen ? setPack(false) : setPaused(!paused), onEquip: equip,
  onGesture: activateAudio, onBlur: pauseAndSave,
});

function renderSaveStatus() {
  const savedTime = savedAt === null ? '' : new Date(savedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const message = saveWarning || (savedTime ? `Saved in this browser · ${savedTime}` : 'Progress saves automatically in this browser.');
  for (const id of ['save-status', 'pack-save-status']) {
    text(id, message); $(id).classList.toggle('warning', !!saveWarning);
  }
}

function autosave() {
  if (!loaded || loadError || !canSaveCurrent || typeof game.exportSave !== 'function') return;
  let result;
  try {
    const record = game.exportSave();
    if (!record) return;
    result = saveStore.write(record);
  } catch {
    result = { status: 'unavailable' };
  }
  lastAutosave = performance.now();
  if (result.status === 'saved') { savedAt = result.savedAt; savedRecordExists = true; saveWarning = ''; }
  else saveWarning = 'Progress could not be saved in this browser. Keep this tab open to continue; an older save may remain.';
  renderSaveStatus();
}

function pauseAndSave() {
  controls.clear(); game.clearAttackBuffer();
  if (menuOpen) pausedBeforeMenu = true;
  if (game.state.status === 'playing') setPaused(true);
  else autosave();
}
window.addEventListener('pagehide', pauseAndSave);

function setPack(open) {
  if (menuOpen) return;
  if (open) confirmingRestart = false;
  packOpen = open;
  if (open) game.clearAttackBuffer();
  controls.clear();
  $('camp-panel').hidden = !open;
  $('pack-button').setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('pack-open', open);
  autosave();
  updateUI();
  if (open) $('close-camp').focus({ preventScroll: true });
  else controls.focus();
}

function setPaused(value) {
  if (game.state.status !== 'playing') return;
  if (!value && (!loaded || loadError)) return;
  paused = value;
  if (!paused) { confirmingRestart = false; savedResumePending = false; }
  controls.clear();
  if (paused) { game.clearAttackBuffer(); autosave(); }
  updateUI();
  if (paused && !packOpen && !menuOpen) $('start-button').focus({ preventScroll: true });
  else if (!packOpen && !menuOpen) controls.focus();
}

function setRestartConfirmation(open) {
  if (open && (!loaded || loadError)) return;
  confirmingRestart = open; overlayState = ''; controls.clear(); updateUI();
  const returnButton = $('start-button').disabled ? $('new-expedition-button') : $('start-button');
  (open ? $('keep-expedition-button') : returnButton).focus({ preventScroll: true });
}

function startFresh({ difficulty = game.state.difficulty || 1 } = {}) {
  if (!loaded || loadError) return;
  if (menuOpen) menu.hide();
  activateAudio(); controls.clear();
  if (!game.startRun({ difficulty })) return;
  rewardFeed.clear();
  canSaveCurrent = true; paused = false; savedResumePending = false; confirmingRestart = false;
  previousLevel = game.state.levelIndex; previousStatus = game.state.status;
  seenEffects.clear(); renderer.animator.reset(); relicKey = ''; overlayState = '';
  autosave(); tone(540, .18, 'triangle'); updateUI(); controls.focus();
}

function startOrResume() {
  if (loadError) { location.reload(); return; }
  if (!loaded) return;
  if (menuOpen) menu.hide();
  activateAudio();
  if (game.state.status === 'camp') {
    if (!game.continueExpedition()) return;
    rewardFeed.clear();
    previousLevel = game.state.levelIndex;
    autosave();
  } else if (paused) { paused = false; savedResumePending = false; }
  else {
    if (game.state.status === 'ready' && !savedRecordExists) startFresh();
    else setRestartConfirmation(true);
    return;
  }
  controls.clear(); tone(540, .18, 'triangle'); updateUI(); controls.focus();
}

function toggleCamera() {
  const result = applyOptions({ camera: options.camera === 'angled' ? 'top-down' : 'angled' });
  if (!result.ok) { saveWarning = result.message; renderSaveStatus(); }
  if (!packOpen && !menuOpen) controls.focus();
}

function equip(weapon) {
  if (menuOpen) return;
  if (game.switchWeapon(weapon)) autosave();
  updateUI();
  if (!packOpen) controls.focus();
}

function aim(input, options) {
  if (input.pointer) return renderer.unproject(input.pointer.x, input.pointer.y);
  return selectAutoAimTarget(game.state, options);
}

function applyAim(options) {
  const action = game.state.player.attackAction;
  if (action && action.phase !== 'recovery') return;
  const target = aim(controls.sample(), options), p = game.state.player;
  if (target) p.facing = Math.atan2(target.y - p.y, target.x - p.x);
}

function performAction(name) {
  if (!loaded || menuOpen || paused || (packOpen && name !== 'food') || game.state.status !== 'playing') return;
  const beforeProfile = game.state.profile;
  if (name === 'attack') dispatchAttack(game, controls.sample(), aim);
  if (name === 'dash') game.dash();
  if (name === 'ability') { applyAim({ ranged: !!RPG.aggregateLoadout(game.state.profile, game.state.player.weapon).activeSpell }); game.special(); }
  if (name === 'parry') { applyAim({ hostileOnly: true }); game.parry(); }
  if (name === 'food') game.eatFood();
  if (name === 'interact') game.interact();
  rewardFeed.record(beforeProfile, game.state.profile, game.state.time);
  if (name === 'food' || name === 'interact') autosave();
  updateUI();
}

$('start-button').addEventListener('click', startOrResume);
$('new-expedition-button').addEventListener('click', () => setRestartConfirmation(true));
$('confirm-new-button').addEventListener('click', () => startFresh());
$('keep-expedition-button').addEventListener('click', () => setRestartConfirmation(false));
$('pause-button').addEventListener('click', () => packOpen ? setPack(false) : setPaused(!paused));
$('pack-button').addEventListener('click', () => setPack(!packOpen));
$('close-camp').addEventListener('click', () => setPack(false));
$('camera-button').addEventListener('click', toggleCamera);
$('sound-button').addEventListener('click', () => {
  activateAudio(); const result = applyOptions({ sound: !soundEnabled });
  if (!result.ok) { saveWarning = result.message; renderSaveStatus(); }
  tone(620);
});
$('menu-button').addEventListener('click', () => openMenu());
$('equipment-button').addEventListener('click', () => openMenu('equipment'));
$('camp-panel').addEventListener('click', (event) => { if (event.target === $('camp-panel')) setPack(false); });
$('camp-panel').addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  const buttons = [...$('camp-panel').querySelectorAll('button:not(:disabled), [tabindex="0"]')].filter((el) => el.getClientRects().length);
  const first = buttons[0], last = buttons.at(-1);
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
});
document.querySelectorAll('[data-open-pack]').forEach((button) => button.addEventListener('click', () => setPack(true)));
document.querySelectorAll('[data-weapon]').forEach((button) => button.addEventListener('click', () => equip(button.dataset.weapon)));
function upgrade(kind) {
  if ((!paused || packOpen) && game.upgrade(kind)) { tone(740, .2, 'triangle'); autosave(); }
  updateUI(); if (!packOpen) controls.focus();
}
for (const kind of ['weapon', 'armor']) $('upgrade-' + kind).addEventListener('click', () => upgrade(kind));
document.querySelectorAll('[data-upgrade]').forEach((button) => button.addEventListener('click', () => upgrade(button.dataset.upgrade)));
document.querySelectorAll('[data-craft]').forEach((button) => button.addEventListener('click', () => { if (game.craft(button.dataset.craft)) { tone(420, .2, 'triangle'); autosave(); } updateUI(); }));
$('eat-food').addEventListener('click', () => { if (game.eatFood()) autosave(); updateUI(); });

function requirementsText(recipe) {
  if (!recipe) return 'Masterwork';
  return ['salvage', 'wood', 'stone', 'ore', 'food'].filter((key) => recipe[key] > 0).map((key) => `${recipe[key]} ${key}`).join(' · ');
}
function affordable(recipe) {
  if (!recipe) return false;
  const p = game.state.player;
  return ['salvage', 'wood', 'stone', 'ore', 'food'].every((key) => (key === 'salvage' ? p.salvage : p.resources[key] || 0) >= (recipe[key] || 0));
}
function meter(selector, fillId, value, max) {
  const element = document.querySelector(selector);
  element.setAttribute('aria-valuenow', String(Math.max(0, Math.ceil(value))));
  element.setAttribute('aria-valuemax', String(max));
  $(fillId).style.width = `${Math.max(0, Math.min(100, value / max * 100))}%`;
}

const xpText = (xp) => String(Math.floor(xp * 10 + 1e-8) / 10);
function updateSkillMeter(element, progress, label) {
  element.setAttribute('aria-label', label);
  element.setAttribute('aria-valuenow', String(Math.round(progress.progress * 100)));
  element.querySelector('[data-skill-fill]').style.width = `${progress.progress * 100}%`;
}

function renderParry(player) {
  const display = getParryDisplay(player), button = document.querySelector('[data-touch="parry"]');
  text('parry-status', display.label);
  text('parry-touch-status', display.hint);
  const ready = String(display.ready);
  if (button.dataset.ready !== ready) button.dataset.ready = ready;
  if (button.dataset.state !== display.state) button.dataset.state = display.state;
}

function renderSkills(player) {
  const selected = getWeaponProgress(player.weaponXP[player.weapon]);
  const name = WEAPONS[player.weapon].name;
  const caption = (progress) => progress.nextLevelXP === null ? 'Mastered'
    : `${xpText(progress.xp - progress.levelXP)} / ${progress.nextLevelXP - progress.levelXP} XP`;
  text('practice-label', `${name} Lv${selected.level} / 150 · ${caption(selected)}`);
  updateSkillMeter($('practice-meter'), selected, `${name} level ${selected.level} of 150: ${caption(selected)}`);
  if (!packOpen) return;
  for (const skill of [...Object.keys(WEAPONS), 'gathering']) {
    const gathering = skill === 'gathering';
    const progress = gathering ? getGatheringProgress(player.gatheringXP) : getWeaponProgress(player.weaponXP[skill]);
    const card = document.querySelector(`[data-skill="${skill}"]`);
    const skillName = gathering ? 'Gathering' : WEAPONS[skill].name;
    card.dataset.rank = String(progress.level);
    card.querySelector('[data-skill-rank]').textContent = `${gathering ? 'Rank' : 'Level'} ${progress.level}`;
    card.querySelector('[data-skill-xp]').textContent = caption(progress);
    card.querySelector('[data-skill-benefit]').textContent = gathering
      ? `+${Math.round(progress.yieldBonus * 100)}% gathering yield`
      : `+${Math.round(progress.damageBonus * 100)}% weapon damage`;
    updateSkillMeter(card.querySelector('[data-skill-meter]'), progress, `${skillName} rank ${progress.level}: ${caption(progress)}`);
  }
}

function renderRelics(state) {
  const key = state.status === 'camp' ? state.camp.options.map((r) => r.id).join(',') : '';
  if (key !== relicKey) {
    relicKey = key; $('relic-choices').replaceChildren();
    if (state.status === 'camp') for (const relic of state.camp.options) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'relic-choice'; button.dataset.relic = relic.id;
      const heading = document.createElement('strong'), copy = document.createElement('span');
      heading.textContent = relic.name; copy.textContent = relic.description;
      button.append(heading, copy); button.style.setProperty('--relic-color', relic.color);
      button.addEventListener('click', () => { if (game.chooseRelic(relic.id)) autosave(); updateUI(); });
      $('relic-choices').append(button);
    }
  }
  $('relic-choices').hidden = state.status !== 'camp' || confirmingRestart;
  $('relic-choices').querySelectorAll('[data-relic]').forEach((button) => {
    const selected = state.camp?.selected === button.dataset.relic;
    button.classList.toggle('selected', selected); button.setAttribute('aria-pressed', String(selected));
    button.disabled = !!state.camp?.selected && !selected;
  });
}

function renderRewards(state) {
  const level = RPG.getCharacterProgress(state.profile.characterXP).level;
  text('progression-level', `Lv${level} / 150`);
  $('progression-level').setAttribute('aria-label', `Character level ${level} of 150`);
  const coins = RPG.formatCoins(state.profile.wallet.copper);
  text('progression-coins', coins.label);
  $('progression-coins').setAttribute('aria-label', `${coins.gold} gold, ${coins.silver} silver, ${coins.copper} copper`);
  const entries = rewardFeed.entries(state.time);
  const labels = entries.map(formatRewardEntry), key = entries.map((entry, index) => `${entry.id}:${labels[index]}`).join('\n');
  const feed = $('reward-feed');
  feed.hidden = !entries.length || state.status !== 'playing' || paused || packOpen || menuOpen;
  $('arena').dataset.hasRewards = String(!feed.hidden);
  if (key !== rewardKey) {
    rewardKey = key;
    feed.replaceChildren(...labels.map(label => {
      const row = document.createElement('div'); row.className = 'reward-entry'; row.textContent = label; return row;
    }));
  }
}

function updateUI() {
  const s = game.state, p = s.player;
  renderRewards(s);
  text('health-text', `${Math.ceil(p.hp)} / ${p.maxHp}`);
  text('stamina-text', `${Math.ceil(p.stamina)} / ${p.maxStamina}`);
  meter('.health-meter', 'health-fill', p.hp, p.maxHp);
  meter('.stamina-meter', 'stamina-fill', p.stamina, p.maxStamina);
  $('health-fill').classList.toggle('low', p.hp < p.maxHp * .3);
  text('biome-title', s.biome.name);
  text('level-label', `${String(s.levelIndex + 1).padStart(2, '0')} / ${s.biome.name.toUpperCase()} · Lv${s.boss.level}`);
  text('route-label', `${String(s.levelIndex + 1).padStart(2, '0')} / ${String(BIOMES.length).padStart(2, '0')} · ${s.biome.name}`);
  const activeBoss = s.boss && !['sleeping', 'dead'].includes(s.boss.state);
  const bossState = s.bossDefeated ? 'Warden defeated' : activeBoss ? 'Warden awakened' : 'Warden sleeps';
  text('objective-text', activeBoss ? 'Defeat the warden' : s.exit.active ? 'Reach the waygate' : `Defeat ${s.quota} creatures`);
  text('kill-text', `${Math.min(s.kills, s.quota)} / ${s.quota}`);
  meter('.kill-meter', 'kill-fill', Math.min(s.kills, s.quota), s.quota);
  text('boss-state', bossState);
  text('mobile-objective', `${Math.min(s.kills, s.quota)}/${s.quota} · ${bossState}`);
  text('extraction-status', s.exit.active ? 'Waygate open · Extract [E]' : activeBoss ? 'Defeat the warden to extract' : 'Extraction locked');
  $('extraction-status').classList.toggle('open', s.exit.active);
  $('boss-hud').hidden = !activeBoss;
  if (activeBoss) {
    text('boss-name', `${s.boss.name} · Lv${s.boss.level} · Phase ${s.boss.phase}`);
    meter('.boss-meter', 'boss-fill', s.boss.hp, s.boss.maxHp);
  }
  const chain = getComboDisplay(p);
  text('combo-text', chain.label);
  text('queue-text', chain.queued ? `+${chain.queued} queued` : '');
  $('queue-text').hidden = !chain.queued;
  $('combo-chain').setAttribute('aria-label', `${chain.label}${chain.queued ? `; ${chain.queued} follow-up strikes queued` : ''}`);
  document.querySelectorAll('[data-chain-step]').forEach((pip, index) => {
    pip.dataset.state = chain.pips[index];
  });
  const parrying = p.parryAction;
  renderParry(p);
  text('ability-status', p.specialCooldown > 0 ? `${Math.ceil(p.specialCooldown)}s` : 'Ready');
  const spellName = RPG.aggregateLoadout(s.profile, p.weapon).activeSpell?.name;
  document.querySelector('[data-touch="ability"]').setAttribute('aria-label', spellName || 'Weapon skill');
  if (spellName && p.specialCooldown <= 0) text('ability-status', `${spellName} ready`);
  text('dash-status', p.dashCooldown > 0 ? `${p.dashCooldown.toFixed(1)}s` : 'Dodge');
  const buffs = [p.foodTime > 0 ? `Fed ${Math.ceil(p.foodTime)}s` : '', p.restedTime > 0 ? `Rested ${Math.ceil(p.restedTime)}s` : '', p.focusTime > 0 ? 'Focus!' : ''].filter(Boolean);
  text('buff-status', buffs.join(' · '));
  text('gathering-level', p.gatheringLevel);
  renderSkills(p);
  for (const resource of ['wood', 'stone', 'ore', 'food', 'salvage']) {
    const value = resource === 'salvage' ? p.salvage : p.resources[resource];
    document.querySelectorAll(`[data-resource="${resource}"]`).forEach((el) => { if (el.textContent !== String(value)) el.textContent = value; });
    text(resource === 'salvage' ? 'salvage' : `${resource}-count`, value);
  }
  document.querySelector('.gear-card .gear-icon use')?.setAttribute('href', `#icon-${p.weapon}`);
  const canManage = ['playing', 'camp'].includes(s.status) && (!paused || packOpen);
  for (const kind of ['weapon', 'armor']) {
    const tier = p[`${kind}Tier`], recipe = game.getUpgradeRequirements(kind);
    text(`${kind}-name`, `${TIERS[tier - 1].name} ${kind === 'weapon' ? p.weapon : 'armor'}`);
    const gearId = kind === 'weapon' ? s.profile.equipped.weapons[p.weapon] : s.profile.equipped.armor;
    const item = s.profile.inventory.find(entry => entry.id === gearId);
    text(`${kind}-detail`, `Item Lv${item?.level || 1} · ${tier === TIERS.length ? 'Masterwork material' : `Forge → ${TIERS[tier].name}`}`);
    const buttons = [$('upgrade-' + kind), ...document.querySelectorAll(`[data-upgrade="${kind}"]`)];
    for (const button of buttons) {
      button.disabled = !canManage || !recipe || !affordable(recipe) || (recipe.requiresForge && !p.nearForge);
      const label = recipe ? `Upgrade<small>${recipe.salvage} salvage</small>` : 'Maxed';
      if (button.innerHTML !== label) button.innerHTML = label;
      button.setAttribute('aria-label', recipe ? `Upgrade ${kind}: ${requirementsText(recipe)}${p.nearForge ? '' : ', forge required'}` : `${kind} fully upgraded`);
      button.title = recipe ? `${requirementsText(recipe)}${p.nearForge ? '' : ' · Build a forge or reach camp'}` : 'Highest material tier';
    }
    document.querySelectorAll(`[data-upgrade-recipe="${kind}"]`).forEach((el) => { el.textContent = `${requirementsText(recipe)}${recipe && !p.nearForge ? ' · Forge required' : ''}`; });
  }
  document.querySelectorAll('[data-weapon]').forEach((button) => {
    const active = button.dataset.weapon === p.weapon;
    button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-craft]').forEach((button) => {
    const recipe = game.getCraftRequirements(button.dataset.craft);
    button.disabled = !canManage || !affordable(recipe) || (recipe?.requiresCampfire && !p.nearCampfire);
    button.title = requirementsText(recipe);
  });
  $('eat-food').disabled = !canManage || p.resources.food <= 0;
  text('craft-status', s.status === 'camp' ? 'Trail camp · Full forge access. Choose a relic to continue.' : `${p.nearCampfire ? 'Campfire nearby' : 'Build a campfire for rest'} · ${p.nearForge ? 'Forge nearby' : 'Gather ore to build a forge'}`);
  $('pause-button').disabled = s.status !== 'playing';
  $('menu-button').disabled = loadError;
  $('pause-button').setAttribute('aria-label', paused ? 'Resume expedition' : 'Pause expedition');
  $('sound-button').setAttribute('aria-label', soundEnabled ? 'Mute sound' : 'Enable sound');
  $('sound-button').title = soundEnabled ? 'Mute sound' : 'Enable sound';
  $('sound-button').setAttribute('aria-pressed', String(soundEnabled));
  $('sound-button').classList.toggle('muted', !soundEnabled);
  const noticeText = s.status !== 'ready' && s.notice?.ttl > 0 ? s.notice.text : '';
  text('notice', noticeText);
  canvas.dataset.status = menuOpen ? 'menu' : packOpen ? 'pack' : paused ? 'paused' : s.status;
  canvas.dataset.characterLevel = String(RPG.getCharacterProgress(s.profile.characterXP).level);
  canvas.dataset.difficulty = String(s.difficulty);
  canvas.dataset.expeditionLevel = String(s.expeditionLevel);
  canvas.dataset.cosmetic = s.profile.activeCosmetic || '';
  const practice = getWeaponProgress(p.weaponXP[p.weapon]);
  for (const [name, value] of Object.entries({ playerX: p.x.toFixed(1), playerY: p.y.toFixed(1), health: Math.ceil(p.hp), stamina: Math.ceil(p.stamina), kills: s.kills, level: s.levelIndex + 1, weapon: p.weapon, weaponTier: p.weaponTier, boss: s.boss?.state || 'none', wood: p.resources.wood, stone: p.resources.stone, ore: p.resources.ore, food: p.resources.food, structures: s.structures.length, combo: p.comboCount, queuedAttacks: chain.queued, practiceXP: practice.xp.toFixed(3), practiceRank: practice.level, gatheringXP: p.gatheringXP, gatheringRank: p.gatheringLevel, parry: parrying ? parrying.elapsed <= parrying.window + 1e-9 ? 'ready' : 'recovery' : '', parryCooldown: (p.parryCooldown || 0).toFixed(1), specialCooldown: p.specialCooldown.toFixed(1) })) canvas.dataset[name] = String(value);
  canvas.setAttribute('aria-label', `Thornwild arena. ${s.biome.name}. Health ${Math.ceil(p.hp)}. Stamina ${Math.ceil(p.stamina)}. ${s.kills} of ${s.quota} creatures. ${bossState}.`);
  renderRelics(s);
  renderSaveStatus();
  const mode = loadError ? 'error' : paused ? 'paused' : s.status;
  $('overlay').hidden = mode === 'playing' || packOpen || menuOpen;
  $('overlay').classList.toggle('confirming-restart', confirmingRestart);
  $('restart-confirmation').hidden = !confirmingRestart;
  $('start-button').hidden = confirmingRestart;
  $('new-expedition-button').hidden = confirmingRestart || !(mode === 'paused' || mode === 'camp' || mode === 'ready' && savedRecordExists);
  $('new-expedition-button').disabled = !loaded || loadError;
  $('confirm-new-button').disabled = !loaded || loadError;
  const overlayKey = `${mode}:${mobile()}:${savedResumePending}`;
  if (overlayState !== overlayKey) {
    overlayState = overlayKey;
    if (mode === 'error') {
      text('overlay-title', 'The path didn’t load.'); text('overlay-copy', 'A game asset could not be loaded. Reload to try again.');
      text('start-button', 'Reload game'); text('overlay-hint', 'Your saved expedition has not been changed.');
    } else if (mode === 'ready') {
      text('overlay-title', 'Gather. Forge. Survive.');
      text('overlay-copy', 'Build your camp. Master your weapons. Defeat the wardens.');
      text('start-button', 'Begin the crossing');
      text('overlay-hint', mobile() ? 'Tap Attack to chain. Parry just before a frontal hit.' : 'WASD move · Click to chain · R parry · Space dodge');
    } else if (mode === 'paused') {
      text('overlay-title', savedResumePending ? 'Your crossing awaits.' : 'Catch your breath.');
      text('overlay-copy', savedResumePending ? `Continue in ${s.biome.name} with your gear, skills and clearing progress.` : 'Your crossing will be here when you’re ready.');
      text('start-button', savedResumePending ? 'Resume saved expedition' : 'Resume expedition');
      text('overlay-hint', mobile() ? 'Tap Resume to return.' : 'Esc to return · B to open your pack');
    } else if (mode === 'camp') {
      text('overlay-title', 'A fire between worlds.'); text('overlay-copy', 'Choose one relic for this crossing. Use your pack to forge and prepare.');
      text('overlay-hint', 'Your gear and supplies carry forward.');
    } else if (mode === 'dead') {
      text('overlay-title', 'The wild claimed you.'); text('overlay-copy', `You reached ${s.biome.name}. Rest, food, and a well-timed dodge can change the next crossing.`);
      text('start-button', 'Begin a new crossing'); text('overlay-hint', 'New expedition · New map · New choices');
    } else if (mode === 'victory') {
      text('overlay-title', 'The long crossing is yours.'); text('overlay-copy', 'Five wardens defeated. One dream carried home.');
      text('start-button', 'Explore another crossing'); text('overlay-hint', 'Every expedition begins a new world.');
    }
  }
  if (!loadError && s.status === 'camp' && !paused) {
    text('start-button', `Enter ${BIOMES[s.camp.nextLevel].name}`);
    $('start-button').disabled = !loaded || !s.camp.selected;
  } else $('start-button').disabled = !loaded && !loadError;
}

function frame(now) {
  const dt = Math.min(.04, (now - lastTime) / 1000); lastTime = now;
  const s = game.state;
  if (loaded && s.status === 'playing' && !paused && !packOpen && !menuOpen) {
    const input = controls.sample(), move = renderer.movement(input.moveX, input.moveY);
    const beforeProfile = s.profile;
    game.update(dt, { moveX: move.x, moveY: move.y });
    rewardFeed.record(beforeProfile, s.profile, s.time);
    dispatchHeldAttack(game, input, aim);
    if (s.levelIndex !== previousLevel) { previousLevel = s.levelIndex; rewardFeed.clear(); controls.clear(); autosave(); tone(880, .3, 'triangle'); }
    for (const effect of s.effects) if (!seenEffects.has(effect.id)) {
      seenEffects.add(effect.id);
      if (effect.type === 'slash') tone((effect.weapon ?? s.player.weapon) === 'hammer' ? 105 : 310, .07, 'triangle');
      if (effect.type === 'burst' || effect.type === 'impact') tone(145, .07, 'triangle');
      if (effect.type === 'heal') tone(680, .16);
      if (effect.type === 'combo') tone(560, .13, 'triangle');
      if (effect.type === 'ability') tone(820, .22, 'sine');
      if (effect.type === 'focus') tone(1100, .18, 'triangle');
      if (effect.type === 'parry') tone(1320, .16, 'triangle');
    }
    if (seenEffects.size > 1000) seenEffects.clear();
  }
  renderParry(s.player);
  renderer.render(s, (paused || packOpen || menuOpen || s.status === 'camp') ? 0 : dt);
  if (s.status !== previousStatus) {
    previousStatus = s.status; controls.clear(); autosave();
  } else if (loaded && s.status === 'playing' && !paused && !packOpen && now - lastAutosave >= 5000) autosave();
  if (now - lastUI > 90) { updateUI(); lastUI = now; }
  requestAnimationFrame(frame);
}

$('start-button').disabled = true;
text('start-button', 'Gathering your expedition…');
applyOptions(options, false);
openMenu();
renderer.load().then(() => { loaded = true; overlayState = ''; updateUI(); if (menuOpen) renderMenu(); }).catch((error) => {
  console.error(error); loadError = true;
  overlayState = ''; if (menuOpen) menu.hide(); updateUI();
});
requestAnimationFrame(frame);
