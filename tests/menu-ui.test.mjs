import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMainMenu } from '../dist/menu-ui.js';
import * as rpg from '../dist/progression.js';
const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
const fragment = html.split('<!-- RPG menu surface -->')[1]?.split('<!-- /RPG menu surface -->')[0];
assert.ok(fragment, 'The production HTML mounts the RPG menu surface');

// A small tree/keyboard facade executes the real presenter and real RPG model.
// It verifies commands and focus contracts, not browser layout or physical input.
class Element {
  constructor(tag, doc) { this.tagName = tag; this.ownerDocument = doc; this.children = []; this.dataset = {}; this.attributes = {}; this.events = {}; this.hidden = false; this.disabled = false; this._text = ''; this.style = { setProperty(key, value) { this[key] = value; } }; }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set value(value) { this._value = String(value); if (this.tagName === 'select') for (const child of this.children) child.selected = child.value === this._value; }
  get value() { return this.tagName === 'select' ? this._value ?? this.children.find(child => child.selected)?.value ?? this.children[0]?.value ?? '' : this._value ?? ''; }
  append(...values) { for (const value of values) { const child = typeof value === 'string' ? this.ownerDocument.createTextNode(value) : value; child.parentElement = this; this.children.push(child); } }
  prepend(...values) { const old = this.children; this.children = []; this.append(...values, ...old); }
  replaceChildren(...values) { for (const child of this.children) child.parentElement = null; this.children = []; this._text = ''; this.append(...values); }
  setAttribute(key, value) { this.attributes[key] = String(value); if (key === 'id') this.id = String(value); if (key.startsWith('data-')) this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(value); }
  getAttribute(key) { return key.startsWith('data-') ? this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] : this.attributes[key]; }
  addEventListener(type, callback) { (this.events[type] ??= []).push(callback); }
  removeEventListener(type, callback) { this.events[type] = (this.events[type] ?? []).filter(entry => entry !== callback); }
  contains(other) { return other === this || this.children.some(child => child.contains(other)); }
  get isConnected() { return this === this.ownerDocument.body || !!this.parentElement?.isConnected; }
  getClientRects() { return !this.isConnected || this.hidden || this.parentElement && !this.parentElement.getClientRects().length ? [] : [{}]; }
  focus() { if (!this.disabled && this.getClientRects().length) this.ownerDocument.activeElement = this; }
  matches(selector) {
    let current = selector.trim(); const enabled = current.includes(':not(:disabled)'); current = current.replace(':not(:disabled)', ''); if (enabled && this.disabled) return false;
    const tag = /^[a-z][\w-]*/i.exec(current)?.[0]; if (tag && this.tagName !== tag) return false;
    const id = /#([\w-]+)/.exec(current)?.[1]; if (id && this.id !== id) return false;
    for (const match of current.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)) { const value = this.getAttribute(match[1]); if (value === undefined || match[2] !== undefined && value !== match[2]) return false; }
    return true;
  }
  querySelectorAll(selector) { const selectors = selector.split(','); const found = []; const visit = element => { for (const child of element.children) { if (selectors.some(part => child.matches(part))) found.push(child); visit(child); } }; visit(this); return found; }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  fire(type, values = {}) { const event = { target: this, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...values }; let element = this; while (element) { for (const callback of element.events[type] ?? []) callback(event); if (event.stopped) break; element = element.parentElement; } return event; }
  click() { if (!this.disabled) return this.fire('click'); }
}
function documentFromFragment() {
  const doc = { createElement(tag) { return new Element(tag, doc); }, createTextNode(text) { const node = new Element('#text', doc); node.textContent = text; return node; } };
  doc.body = doc.createElement('body'); doc.activeElement = doc.body; const stack = [doc.body]; let previous = 0;
  for (const match of fragment.matchAll(/<\/?([a-z][\w-]*)([^>]*)>/gi)) {
    const rawText = fragment.slice(previous, match.index).replace(/<!--[^]*?-->/g, '').trim(); if (rawText) stack.at(-1).append(doc.createTextNode(rawText.replaceAll('&amp;', '&')));
    previous = match.index + match[0].length;
    if (match[0].startsWith('</')) { stack.pop(); continue; }
    const tag = match[1].toLowerCase(), element = doc.createElement(tag);
    for (const attribute of match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) { element.setAttribute(attribute[1], attribute[2] ?? ''); if (attribute[1] === 'hidden') element.hidden = true; }
    stack.at(-1).append(element); if (!['img', 'input', 'br', 'hr', 'meta', 'link'].includes(tag)) stack.push(element);
  }
  return doc;
}
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
function harness({ profile = rpg.createProfile(), failOptions = false, failUpgrade = false, canForge = true, transactionSaveLabel = null } = {}) {
  const doc = documentFromFragment(), root = doc.body.querySelector('#rpg-menu'), calls = [], visibility = []; let options = { sound: true, camera: 'top-down', motion: 'system' }, menu;
  const onAction = (type, payload) => {
    calls.push({ type, payload }); let result;
    if (type === 'purchaseDemo') result = rpg.purchaseDemo(profile, payload.productId, { targetItemId: payload.targetItemId });
    if (type === 'demoGemPack') result = rpg.creditWallet(profile, { gems: payload.gems });
    if (type === 'equipCosmetic') result = rpg.equipCosmetic(profile, payload.cosmeticId);
    if (type === 'equipItem') result = rpg.equipItem(profile, payload.itemId);
    if (type === 'socketPower') result = rpg.socketPower(profile, payload.itemId, payload.slot, payload.powerId);
    if (type === 'selectActivePower') result = rpg.selectActivePower(profile, payload.powerId);
    if (type === 'salvageItem') result = rpg.salvageItem(profile, payload.itemId);
    if (type === 'upgradeItem') result = failUpgrade ? { ok: false, reason: 'forge-required' } : rpg.upgradeItem(profile, payload.itemId);
    if (type === 'updateOptions') { if (failOptions) return { ok: false, reason: 'settings-unavailable' }; options = { ...options, ...payload }; return { ok: true, options }; }
    if (type === 'closeMenu') { menu.hide(); return { ok: true }; }
    if (result?.ok) profile = result.profile;
    return result?.ok && transactionSaveLabel ? { ...result, saveLabel: transactionSaveLabel } : result;
  };
  menu = createMainMenu(root, { helpers: rpg, onAction, onVisibilityChange(value) { visibility.push(value); } });
  menu.render({ profile, weaponFamily: 'sword', options, session: { canResume: true, canReturn: true, canForge, biome: 'Verdant Wilds' }, difficulties: [{ id: 'normal', name: 'Adventurer', description: 'A balanced crossing.' }] });
  return { doc, root, menu, calls, visibility, get profile() { return profile; }, get options() { return options; }, find: key => root.querySelector(`[data-focus-key="${key}"]`) };
}

test('real fragment has the five menu entries and displays actual150-level progress plus separate coin/gem denominations', () => {
  const profile = rpg.creditWallet(rpg.createProfile(), { copper: 21408 }).profile; profile.characterXP = rpg.MAX_XP;
  const h = harness({ profile }); h.menu.show();
  assert.equal(h.root.hidden, false); assert.deepEqual(h.visibility, [true]);
  assert.deepEqual(h.root.querySelectorAll('[data-menu-open]').map(button => button.dataset.menuOpen), ['expedition', 'chaos', 'credits', 'options', 'marketplace']);
  assert.match(h.root.querySelector('[data-menu-profile]').textContent, /Lv150 \/ 150/);
  const wallet = h.root.querySelector('[data-menu-wallet]'); assert.equal(wallet.querySelector('[data-currency="gold"]').textContent, '2Gold'); assert.equal(wallet.querySelector('[data-currency="silver"]').textContent, '14Silver'); assert.equal(wallet.querySelector('[data-currency="copper"]').textContent, '8Copper'); assert.equal(wallet.querySelector('[data-currency="gems"]').textContent, '100Demo Gems');
});

test('demo purchase confirms before a single atomic debit, then owned cosmetics can actually be selected', async () => {
  const h = harness(); h.menu.show('marketplace'); const before = structuredClone(h.profile); h.find('product-moss-thread').click();
  assert.deepEqual(h.profile, before, 'Review must not debit money'); const confirm = h.find('confirm-command'); confirm.click(); confirm.click(); await flush();
  assert.equal(h.calls.filter(call => call.type === 'purchaseDemo').length, 1); assert.equal(h.profile.wallet.gems, 75); assert.deepEqual(h.profile.cosmetics, ['moss-thread']);
  h.find('product-moss-thread').click(); await flush(); assert.equal(h.profile.activeCosmetic, 'moss-thread'); assert.match(h.root.textContent, /Owned · Equipped/);
  h.find('original-cosmetic').click(); await flush(); assert.equal(h.profile.activeCosmetic, null);
});

test('free demo gem packs issue local grant commands without spending coins or implying checkout', async () => {
  const h = harness(); h.menu.show('marketplace'); h.find('filter-gems').click(); assert.match(h.root.textContent, /no payment or checkout/);
  h.find('gem-pack-500').click(); await flush(); assert.equal(h.profile.wallet.gems, 600); assert.equal(h.profile.wallet.copper, 0); assert.deepEqual(h.calls.at(-1), { type: 'demoGemPack', payload: { gems: 500 } });
});

test('real sigil purchase→socket→active skill works and incompatible armor slots stay disabled', async () => {
  let profile = rpg.createProfile(); const purchase = rpg.purchaseDemo(profile, 'cinder-sigil'); profile = purchase.profile;
  const h = harness({ profile }); h.menu.show('equipment'); h.find('socket-0').click(); h.find(`socket-power-${purchase.itemId}`).click(); await flush();
  assert.equal(h.profile.inventory.find(item => item.id === 'starter-sword').sockets[0], purchase.itemId);
  h.find(`active-power-${purchase.itemId}`).click(); await flush(); assert.equal(rpg.aggregateLoadout(h.profile, 'sword').activeSpell.name, 'Cinder Bolt');
  h.find('inspect-starter-armor').click(); h.find('socket-0').click(); assert.equal(h.find(`socket-power-${purchase.itemId}`).disabled, true); assert.match(h.root.textContent, /does not fit this item/);
  h.find('default-skill').click(); await flush(); assert.equal(h.profile.activePowerId, null);
});

test('controlled Options apply owner results and a failed update restores the prior visible value', async () => {
  const h = harness(); h.menu.show('options'); let sound = h.find('sound'); sound.checked = false; sound.fire('change'); await flush(); assert.equal(h.options.sound, false); assert.equal(h.find('sound').checked, false);
  const failed = harness({ failOptions: true }); failed.menu.show('options'); const camera = failed.find('camera'); camera.focus(); camera.value = 'angled'; camera.fire('change'); await flush();
  assert.equal(failed.find('camera').value, 'top-down'); assert.equal(failed.doc.activeElement, failed.find('camera')); assert.match(failed.root.textContent, /Settings unavailable/);
});

test('focus trap includes native inputs/selects, blocks gameplay bubbling and Escape returns through the panel stack', async () => {
  const h = harness(); let leaked = 0; h.doc.body.addEventListener('keydown', () => leaked++); h.menu.show('options');
  const first = h.root.querySelector('[data-menu-back]'), last = h.find('motion'); last.focus(); const forward = last.fire('keydown', { key: 'Tab', shiftKey: false }); assert.equal(forward.defaultPrevented, true); assert.equal(h.doc.activeElement, first);
  const reverse = first.fire('keydown', { key: 'Tab', shiftKey: true }); assert.equal(reverse.defaultPrevented, true); assert.equal(h.doc.activeElement, last);
  const arrow = last.fire('keydown', { key: 'ArrowDown' }); assert.equal(arrow.defaultPrevented, false, 'Native select behavior is retained'); assert.equal(leaked, 0);
  last.fire('keydown', { key: 'Escape' }); assert.equal(h.menu.getState().panel, 'main'); h.root.fire('keydown', { key: 'Escape' }); await flush(); assert.equal(h.root.hidden, true); assert.deepEqual(h.visibility, [true, false]);
});

test('Co-op and PvP are truthful offline concepts and never issue pretend network commands', () => {
  const h = harness(); h.menu.show('chaos'); assert.match(h.root.textContent, /Co-op/); assert.match(h.root.textContent, /PvP/); assert.match(h.root.textContent, /No players or connections are simulated/);
  const unavailable = h.root.querySelector('[data-menu-content]').querySelectorAll('button'); assert.equal(unavailable.length, 2); assert.ok(unavailable.every(button => button.disabled)); unavailable[0].click(); assert.equal(h.calls.length, 0);
});

test('confirmed salvage frees a full pack slot, credits the quoted coins once and returns keyboard focus', async () => {
  const template = family => ({ kind:'weapon', family, level:4, materialTier:1, rarity:'common', sockets:[null] });
  const full = rpg.collectLoot(rpg.createProfile(), { copper:0, items:Array.from({ length:rpg.MAX_INVENTORY - 5 }, (_, i) => template(i ? 'hammer' : 'sword')) });
  assert.equal(full.ok, true); const h = harness({ profile:full.profile }); h.menu.show('equipment');
  assert.equal(h.find('salvage-starter-sword').disabled, true);
  h.find('inspect-item-1').click(); h.find('salvage-item-1').click();
  assert.match(h.root.textContent, /32c/); assert.equal(h.profile.inventory.length, 120, 'Review cannot delete the item');
  h.find('cancel-confirmation').click(); assert.equal(h.profile.inventory.length, 120);
  h.find('salvage-item-1').click(); const confirm = h.find('confirm-command'); confirm.focus(); confirm.click(); confirm.click(); await flush();
  assert.equal(h.calls.filter(call => call.type === 'salvageItem').length, 1); assert.equal(h.profile.inventory.length, 119);
  assert.equal(h.profile.wallet.copper, 32); assert.equal(h.profile.nextItemId, full.profile.nextItemId);
  assert.equal(h.profile.inventory.some(item => item.id === 'item-1'), false); assert.equal(h.find('confirm-command'), null);
  assert.equal(h.doc.activeElement, h.root.querySelector('#rpg-menu-title'));
  assert.equal(rpg.collectLoot(h.profile, { copper:0, items:[template('sword')] }).ok, true, 'The freed slot accepts a later drop');
});

test('owned sigil manager frees unused powers while protecting active/socketed powers and occupied gear', async () => {
  let profile = rpg.collectLoot(rpg.createProfile(), { copper:0, items:[
    { kind:'power', powerId:'cinder-sigil', level:1 }, { kind:'power', powerId:'keen-prism', level:1 },
    { kind:'weapon', family:'sword', level:1, materialTier:1, rarity:'common', sockets:[null] },
    { kind:'power', powerId:'heart-seed', level:1 },
  ] }).profile;
  profile = rpg.socketPower(profile, 'starter-sword', 0, 'item-1').profile;
  profile = rpg.selectActivePower(profile, 'item-1').profile;
  profile = rpg.socketPower(profile, 'item-3', 0, 'item-2').profile;
  const h = harness({ profile }); h.menu.show('equipment'); h.find('manage-owned-powers').click();
  assert.equal(h.find('salvage-item-1').disabled, true); assert.equal(h.find('salvage-item-2').disabled, true);
  assert.equal(h.find('salvage-item-3').disabled, true); assert.match(h.root.textContent, /Remove every sigil/);
  h.find('salvage-item-4').click(); h.find('confirm-command').click(); await flush();
  assert.equal(h.profile.wallet.copper, 5); assert.equal(h.profile.activePowerId, 'item-1');
  assert.deepEqual(h.profile.inventory.find(item => item.id === 'item-3').sockets, ['item-2']);
  assert.equal(h.profile.inventory.some(item => item.id === 'item-4'), false);
});

test('individual item level-up quotes exact next-level cost and changes only after one confirmed command', async () => {
  const profile = rpg.creditWallet(rpg.createProfile(), { copper:1000 }).profile;
  const h = harness({ profile }); h.menu.show('equipment'); const before = structuredClone(h.profile);
  h.find('upgrade-starter-sword').click(); assert.match(h.root.textContent, /Item Lv1 → Lv2\. Cost: 10c/);
  assert.deepEqual(h.profile, before); const confirm = h.find('confirm-command'); confirm.click(); confirm.click(); await flush();
  assert.equal(h.calls.filter(call => call.type === 'upgradeItem').length, 1); assert.equal(h.profile.wallet.copper, 990);
  const sword = h.profile.inventory.find(item => item.id === 'starter-sword'); assert.equal(sword.level, 2);
  assert.equal(sword.materialTier, before.inventory[0].materialTier); assert.equal(sword.rarity, before.inventory[0].rarity); assert.deepEqual(sword.sockets, before.inventory[0].sockets);
  assert.deepEqual(h.profile.weaponXP, before.weaponXP); assert.equal(h.profile.characterXP, before.characterXP); assert.equal(h.find('confirm-command'), null);
  h.find('upgrade-starter-armor').click(); h.find('confirm-command').click(); await flush();
  assert.equal(h.profile.inventory.find(item => item.id === 'starter-armor').level, 2);
  const capped = structuredClone(h.profile); capped.inventory.find(item => item.id === 'starter-sword').level = 150;
  const max = harness({ profile:capped }); max.menu.show('equipment'); assert.equal(max.find('upgrade-starter-sword').disabled, true); assert.match(max.root.textContent, /reached level 150/);
});

test('forge capability disables review and an authoritative level-up failure retains confirmation and prior state', async () => {
  const profile = rpg.creditWallet(rpg.createProfile(), { copper:100 }).profile;
  const away = harness({ profile, canForge:false }); away.menu.show('equipment');
  assert.equal(away.find('upgrade-starter-sword').disabled, true); assert.match(away.root.textContent, /Stand near a forge/);
  const rejected = harness({ profile, failUpgrade:true }); rejected.menu.show('equipment'); rejected.find('upgrade-starter-sword').click(); rejected.find('confirm-command').click(); await flush();
  assert.deepEqual(rejected.profile, profile); assert.ok(rejected.find('confirm-command')); assert.match(rejected.root.querySelector('[data-menu-message]').textContent, /Stand near a forge/);
});

test('a transaction save warning remains in the menu footer after leaving the purchase panel', async () => {
  const warning = 'Progress could not be saved in this browser. An older save may remain.';
  const h = harness({ transactionSaveLabel:warning }); h.menu.show('marketplace'); h.find('product-moss-thread').click(); h.find('confirm-command').click(); await flush();
  h.menu.show('main'); assert.equal(h.root.querySelector('[data-menu-footnote]').textContent, warning);
});
