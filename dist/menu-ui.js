/** DOM-only Thornwild menu. Mount #rpg-menu from index.html and pass the pure RPG helper
 * namespace plus snapshots. The owner executes commands, owns saves and pauses,
 * and may return {ok, profile, message} after committing a command. No storage,
 * engine import, payment, network call or pretend multiplayer lives here. */
export function createMainMenu(root, { helpers, onAction = () => {}, onVisibilityChange = () => {}, assetBase = './assets' } = {}) {
  if (!root) throw new Error('A mounted RPG menu root is required.');
  for (const key of ['getCharacterProgress', 'getWeaponProgress', 'formatCoins']) {
    if (typeof helpers?.[key] !== 'function') throw new Error(`Missing RPG display helper: ${key}`);
  }
  const doc = root.ownerDocument, find = selector => root.querySelector(selector);
  const content = find('[data-menu-content]'), home = find('[data-menu-home]');
  const title = find('#rpg-menu-title'), eyebrow = find('[data-menu-eyebrow]');
  const back = find('[data-menu-back]'), close = find('[data-menu-close]');
  if (!content || !home || !title || !back || !close) throw new Error('Mount the complete RPG index fragment.');
  const titles = { main: 'THORNWILD', expedition: 'Your next crossing', chaos: 'Online Chaos', credits: 'Credits', options: 'Options', marketplace: 'Marketplace', equipment: 'Equipment & sigils' };
  let model = { profile: null, weaponFamily: 'sword', options: {}, session: {}, difficulties: [] };
  const state = { panel: 'main', history: [], filter: 'cosmetic', family: 'sword', itemId: null, socket: null, confirmation: null, difficulty: null, managePowers: false, busy: false };
  let returnFocus = null, disposed = false;
  const listeners = [];
  const listen = (element, type, callback) => { element.addEventListener(type, callback); listeners.push(() => element.removeEventListener(type, callback)); };
  const capital = value => String(value || '').replace(/^./, character => character.toUpperCase());
  const inventory = () => model.profile?.inventory ?? [];
  const item = id => inventory().find(entry => entry.id === id);
  const isGear = entry => entry?.kind === 'weapon' || entry?.kind === 'armor';
  const powerData = entry => helpers.POWER_DEFINITIONS?.[entry?.powerId];
  const itemName = entry => helpers.getItemName?.(entry) || entry?.name || (entry?.kind === 'power' ? powerData(entry)?.name : `${capital(entry?.family || entry?.kind)} · Item Lv${entry?.level ?? 1}`) || 'Item';
  const reasonText = reason => ({ 'insufficient-funds': 'Not enough coins or demo gems.', 'already-owned': 'Already owned.', 'invalid-target': 'Choose an equipment item first.', 'socket-cap': 'This item already has three sockets.', 'inventory-full': 'Your pack is full.', 'incompatible-power': 'This sigil does not fit this item or its level.', 'power-in-use': 'This sigil is already socketed in another slot.', 'inactive-power': 'Socket this active sigil into an equipped weapon first.', 'wallet-cap': 'The wallet has reached its limit.', 'equipped-item': 'Unequip this item before salvaging it.', 'occupied-sockets': 'Remove every sigil before salvaging this item.', 'unknown-item': 'This item is no longer in your pack.', 'forge-required': 'Stand near a forge or prepare at camp to level up gear.', 'level-cap': 'This item has reached level 150.', 'not-gear': 'Only weapons and armor can be leveled up.' }[reason] || (reason ? capital(String(reason).replaceAll('-', ' ')) + '.' : ''));
  const node = (tag, className, text) => { const element = doc.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = String(text); return element; };
  const paragraph = (text, className = '') => node('p', className, text);
  const message = text => { find('[data-menu-message]').textContent = text || ''; };
  const money = price => [price?.copper ? helpers.formatCoins(price.copper).label : '', price?.gems ? `${price.gems} Demo Gems` : ''].filter(Boolean).join(' + ') || 'Free';
  function button(text, callback, { primary = false, disabled = false, key = '', command = false } = {}) {
    const element = node('button', `rpg-button${primary ? ' rpg-button-primary' : ''}`, text); element.type = 'button';
    element.disabled = disabled || command && state.busy;
    if (key) element.dataset.focusKey = key;
    element.addEventListener('click', callback); return element;
  }
  function selectField(label, values, selected, callback, key) {
    const field = node('label', 'rpg-field', label), select = node('select'); select.dataset.focusKey = key;
    select.disabled = state.busy;
    for (const entry of values) { const option = node('option', '', entry.label); option.value = String(entry.value); option.selected = String(entry.value) === String(selected); select.append(option); }
    select.addEventListener('change', () => callback(select.value)); field.append(select); return field;
  }
  function card(name, description, meta) {
    const element = node('article', 'rpg-card'); element.append(node('h3', '', name));
    if (meta) element.append(paragraph(meta, 'rpg-meta'));
    if (description) element.append(paragraph(description)); return element;
  }
  function progressText(progress) {
    return progress.nextLevelXP === null ? 'Level 150 · Mastered' : `${Math.floor(progress.xp - progress.levelXP)} / ${progress.nextLevelXP - progress.levelXP} XP to Lv${progress.level + 1}`;
  }
  function renderSummary() {
    const profile = model.profile, summary = find('[data-menu-profile]'), wallet = find('[data-menu-wallet]');
    const show = !!profile && ['main', 'expedition', 'marketplace', 'equipment'].includes(state.panel);
    summary.hidden = wallet.hidden = !show;
    if (!profile) { summary.replaceChildren(); wallet.replaceChildren(); return; }
    const character = helpers.getCharacterProgress(profile.characterXP), weapon = helpers.getWeaponProgress(profile.weaponXP?.[model.weaponFamily || 'sword']);
    const identity = node('div'); identity.append(node('strong', '', `${model.characterName || 'Wayfarer'} · Lv${character.level} / 150`), paragraph(`${capital(model.weaponFamily || 'sword')} Lv${weapon.level} · ${model.session?.biome || 'A new crossing awaits'}`));
    const progress = node('div', 'rpg-progress-copy'); progress.append(node('span', '', progressText(character)));
    const bar = node('div', 'rpg-xp'); bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', `Character level ${character.level}. ${progressText(character)}`); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.setAttribute('aria-valuenow', String(Math.round(character.progress * 100)));
    const fill = node('i'); fill.style.width = `${character.progress * 100}%`; bar.append(fill); progress.append(bar); summary.replaceChildren(identity, progress);
    const coins = helpers.formatCoins(profile.wallet.copper);
    wallet.replaceChildren(...[['gold', coins.gold, 'Gold'], ['silver', coins.silver, 'Silver'], ['copper', coins.copper, 'Copper'], ['gems', profile.wallet.gems, 'Demo Gems']].map(([currency, amount, label]) => {
      const cell = node('div', 'rpg-currency'); cell.dataset.currency = currency; const mark = node('i'); mark.setAttribute('aria-hidden', 'true'); const copy = node('span'); copy.append(node('strong', '', amount), doc.createTextNode(label)); cell.append(mark, copy); return cell;
    }));
  }
  async function dispatch(type, payload = {}) {
    if (state.busy || disposed) return;
    const commandPanel = state.panel, commandFocusKey = doc.activeElement?.dataset?.focusKey;
    state.busy = true; message(''); renderContent();
    try {
      const result = await onAction(type, payload);
      if (disposed) return;
      if (result?.ok === false) message(result.message || reasonText(result.reason));
      else if (result?.ok === true) {
        if (result.profile) model = { ...model, profile: result.profile };
        if (result.saveLabel) model.saveLabel = result.saveLabel;
        if (result.options) model.options = { ...model.options, ...result.options };
        if (type === 'salvageItem') {
          if (state.itemId === payload.itemId) { state.itemId = null; state.socket = null; }
          state.confirmation = null;
        }
        if (type === 'upgradeItem') state.confirmation = null;
        message(result.message || 'Changes applied.');
      }
    } catch { message('That change could not be completed. Your previous state is retained.'); }
    finally {
      if (!disposed) {
        state.busy = false; renderSummary(); renderContent();
        find('[data-menu-footnote]').textContent = state.panel === 'marketplace' ? 'Demo gems have no cash value. No payment service or network store is connected.' : model.saveLabel || 'Your character and wallet are saved in this browser.';
        if (!root.hidden && state.panel === commandPanel && commandFocusKey) {
          const nextFocus = [...root.querySelectorAll('[data-focus-key]')].find(element => element.dataset.focusKey === commandFocusKey && !element.disabled);
          (nextFocus || title).focus({ preventScroll: true });
        }
      }
    }
  }
  function navigate(panel, remember = true) {
    if (!titles[panel]) return;
    if (remember && panel !== state.panel) state.history.push(state.panel);
    state.panel = panel; state.confirmation = null; state.socket = null; message(''); renderAll();
    title.setAttribute('tabindex', '-1'); title.focus({ preventScroll: true });
  }
  function goBack() { const previous = state.history.pop() || 'main'; navigate(previous, false); }
  function confirm(titleText, copy, label, callback, { disabled = false } = {}) {
    const box = node('section', 'rpg-confirmation'); box.setAttribute('role', 'group'); box.append(node('h3', '', titleText), paragraph(copy));
    const actions = node('div', 'rpg-actions'); actions.append(button(label, callback, { primary: true, disabled, command: true, key: 'confirm-command' }), button('Cancel', () => { state.confirmation = null; renderContent(); }, { key: 'cancel-confirmation' })); box.append(actions); return box;
  }
  function renderExpedition() {
    content.append(paragraph('Your character, weapon levels, wallet and owned equipment carry between expeditions. A new expedition replaces the current map and run progress.', 'rpg-lead'));
    const actions = node('div', 'rpg-actions'); actions.append(button('Continue expedition', () => dispatch('continueExpedition'), { primary: true, disabled: !model.session?.canResume, command: true, key: 'continue' }), button('Manage equipment', () => navigate('equipment'), { disabled: !model.profile, key: 'open-equipment' })); content.append(actions);
    if (!model.session?.canResume) content.append(paragraph(model.session?.ended ? 'This expedition has ended. Prepare a new crossing below.' : 'No active expedition is ready to continue.'));
    const difficulties = model.difficulties?.length ? model.difficulties : [{ id: 'standard', name: 'Standard', description: 'Difficulty will be supplied by the game.' }];
    state.difficulty ??= model.session?.difficulty || difficulties[0].id;
    content.append(selectField('New expedition difficulty', difficulties.map(entry => ({ value: entry.id, label: entry.name })), state.difficulty, value => { state.difficulty = value; renderContent(); }, 'difficulty'));
    const selected = difficulties.find(entry => entry.id === state.difficulty); if (selected?.description) content.append(paragraph(selected.description));
    if (selected?.lootLabel) content.append(paragraph(selected.lootLabel, 'rpg-notice'));
    content.append(button('Prepare a new expedition', () => { state.confirmation = { type: 'new' }; renderContent(); }, { command: true, disabled: !model.profile || model.session?.loading, key: 'new-expedition' }));
    if (state.confirmation?.type === 'new') content.append(confirm('Begin a new crossing?', model.session?.newExpeditionSummary || 'Your current map, enemies and expedition progress will be replaced. Your persistent character, gear and wallet are retained.', 'Begin new expedition', () => { state.confirmation = null; dispatch('newExpedition', { difficulty: state.difficulty }); }));
  }
  function renderChaos() {
    content.append(paragraph('Choose how you want to face the wild together. Co-op and PvP are in development. Network play is not connected in this build.', 'rpg-lead'));
    const grid = node('div', 'rpg-grid rpg-grid-two');
    for (const [name, copy] of [['Co-op', 'Join forces to clear encounters, share the field and bring the party home.'], ['PvP', 'Compete in a separate arena built around readable attacks and timing.']]) {
      const entry = card(name, copy, 'In development · offline'); entry.append(button('Not available yet', () => {}, { disabled: true })); grid.append(entry);
    }
    content.append(grid, paragraph('This is a lobby concept, not a live room list. No players or connections are simulated.', 'rpg-notice'));
  }
  function renderCredits() {
    content.append(node('h2', '', 'From a dream, into the wild.'), paragraph('Thornwild began with a brother’s dream, shaped into an original survival adventure.'), node('h3', '', 'Art & craft'), paragraph('Original painted game artwork was created with built-in ImageGen. Interface, animation, combat and progression were built for this game. Detailed art provenance stays with the source project.'), node('h3', '', 'Make the crossing your own'), paragraph('Gather, forge, experiment with your loadout and keep discovering what the next wild holds.'));
    if (model.credits) for (const credit of model.credits) content.append(paragraph(credit));
  }
  function renderOptions() {
    const sound = node('label', 'rpg-toggle'), label = node('span', '', 'Sound'); label.append(node('small', '', 'Optional game tones; no audio starts without your gesture.'));
    const checkbox = node('input'); checkbox.type = 'checkbox'; checkbox.checked = model.options.sound !== false; checkbox.disabled = state.busy; checkbox.dataset.focusKey = 'sound'; checkbox.addEventListener('change', () => dispatch('updateOptions', { sound: checkbox.checked })); sound.append(label, checkbox); content.append(sound);
    content.append(selectField('Camera', [{ value: 'top-down', label: 'Top-down' }, { value: 'angled', label: 'Angled' }], model.options.camera || 'top-down', value => dispatch('updateOptions', { camera: value }), 'camera'));
    content.append(selectField('Motion', [{ value: 'system', label: 'Follow system preference' }, { value: 'reduced', label: 'Reduce extra motion' }], model.options.motion || 'system', value => dispatch('updateOptions', { motion: value }), 'motion'));
    content.append(paragraph('Reduced motion keeps the painted walk and attack poses while reducing extra shake, bob and lunge. Settings are saved by the game in this browser.', 'rpg-lead'));
  }
  function renderMarketplace() {
    content.append(paragraph('Demo storefront · No real purchases or charges.', 'rpg-demo-label'));
    const filters = node('div', 'rpg-filters'); filters.setAttribute('role', 'group'); filters.setAttribute('aria-label', 'Marketplace category');
    for (const [key, label] of [['cosmetic', 'Cosmetics'], ['upgrade', 'Upgrades'], ['gems', 'Demo Gems']]) { const choice = button(label, () => { state.filter = key; state.confirmation = null; renderContent(); }, { key: `filter-${key}` }); choice.setAttribute('aria-pressed', String(state.filter === key)); filters.append(choice); }
    content.append(filters);
    if (!model.profile) { content.append(paragraph('Your character profile is not ready yet.', 'rpg-empty')); return; }
    const grid = node('div', 'rpg-grid');
    if (state.filter === 'gems') {
      content.append(paragraph('Free testing packs. These add demo gems to this browser profile; there is no payment or checkout.'));
      for (const amount of [100, 500, 1000]) {
        const entry = card(`${amount} Demo Gems`, 'A free pack for trying the demo catalog.', 'FREE · no real charge'); const mark = node('div', 'rpg-product-mark', '◇'); mark.dataset.kind = 'gem-pack'; entry.prepend(mark);
        entry.append(button(`Add ${amount} demo gems`, () => dispatch('demoGemPack', { gems: amount }), { command: true, key: `gem-pack-${amount}` })); grid.append(entry);
      }
    } else {
      const catalog = helpers.DEMO_CATALOG ?? [];
      const products = catalog.filter(product => state.filter === 'cosmetic' ? product.kind === 'cosmetic' : product.kind !== 'cosmetic');
      if (state.filter === 'cosmetic' && model.profile.activeCosmetic) content.append(button('Use original accent', () => dispatch('equipCosmetic', { cosmeticId: null }), { command: true, key: 'original-cosmetic' }));
      if (!products.length) content.append(paragraph('The catalog is not available in this snapshot.', 'rpg-empty'));
      if (state.filter === 'upgrade') {
        const gear = inventory().filter(isGear); state.itemId ??= model.profile.equipped?.weapons?.[state.family];
        content.append(selectField('Item for socket upgrades', gear.map(entry => ({ value: entry.id, label: itemName(entry) })), state.itemId, value => { state.itemId = value; state.confirmation = null; renderContent(); }, 'market-target'));
      }
      for (const product of products) {
        const owned = product.kind === 'cosmetic' && model.profile.cosmetics.includes(product.cosmeticId), active = owned && model.profile.activeCosmetic === product.cosmeticId;
        const quote = helpers.quoteDemoPurchase?.(model.profile, product.id, { targetItemId: state.itemId }) ?? { ok: false, reason: 'catalog-unavailable' };
        const entry = card(product.name, product.description, product.kind === 'cosmetic' ? 'Cosmetic accent' : product.kind === 'socket' ? 'Equipment upgrade' : 'Equipable sigil');
        const mark = node('div', 'rpg-product-mark', product.kind === 'cosmetic' ? '✦' : product.kind === 'socket' ? '◇' : '◈'); mark.style.setProperty('--product-color', helpers.COSMETICS?.[product.cosmeticId]?.color || '#b7d4b3'); entry.prepend(mark);
        entry.append(paragraph(owned ? active ? 'Owned · Equipped' : 'Owned' : money(product.price), 'rpg-price'));
        if (owned) entry.append(button(active ? 'Equipped' : 'Equip accent', () => dispatch('equipCosmetic', { cosmeticId: product.cosmeticId }), { disabled: active, command: true, key: `product-${product.id}` }));
        else { entry.append(button('Review demo purchase', () => { state.confirmation = { type: 'purchase', productId: product.id, targetItemId: state.itemId }; renderContent(); }, { disabled: !quote.ok, command: true, key: `product-${product.id}` })); if (!quote.ok) entry.append(paragraph(reasonText(quote.reason), 'rpg-notice')); }
        grid.append(entry);
      }
    }
    content.append(grid);
    if (state.confirmation?.type === 'purchase') {
      const request = state.confirmation, product = helpers.DEMO_CATALOG.find(entry => entry.id === request.productId), quote = helpers.quoteDemoPurchase(model.profile, request.productId, { targetItemId: request.targetItemId });
      if (!product || !quote.ok) { state.confirmation = null; return; }
      const wallet = model.profile.wallet, balance = `${helpers.formatCoins(wallet.copper - quote.price.copper).label} and ${wallet.gems - quote.price.gems} Demo Gems remain.`;
      content.append(confirm(`Get ${product.name}?`, `${money(quote.price)}. ${balance} No real charge.`, 'Confirm demo purchase', () => { state.confirmation = null; dispatch('purchaseDemo', { productId: request.productId, targetItemId: request.targetItemId }); }));
    }
  }
  function appendSalvageControl(container, entry) {
    const quote = helpers.quoteSalvageItem?.(model.profile, entry.id) ?? { ok: false, reason: 'salvage-unavailable' };
    container.append(button('Review salvage', () => { state.confirmation = { type: 'salvage', itemId: entry.id, name: itemName(entry) }; renderContent(); }, { disabled: !quote.ok, command: true, key: `salvage-${entry.id}` }));
    const value = quote.copper === undefined ? '' : `Returns ${money({ copper: quote.copper })}. `;
    container.append(paragraph(value + (quote.ok ? 'Permanently removes this unused item.' : reasonText(quote.reason)), quote.ok ? 'rpg-meta' : 'rpg-notice'));
  }
  function renderItemConfirmation() {
    const request = state.confirmation;
    if (request?.type === 'salvage') {
      const quote = helpers.quoteSalvageItem?.(model.profile, request.itemId) ?? { ok: false, reason: 'salvage-unavailable' };
      content.append(confirm(`Salvage ${request.name}?`, `Permanently remove this item from your pack for ${money({ copper: quote.copper || 0 })}. This cannot be undone.`, 'Confirm salvage', () => dispatch('salvageItem', { itemId: request.itemId }), { disabled: !quote.ok }));
      if (!quote.ok) content.append(paragraph(reasonText(quote.reason), 'rpg-notice'));
    } else if (request?.type === 'upgrade') {
      const quote = helpers.quoteUpgradeItem?.(model.profile, request.itemId) ?? { ok: false, reason: 'upgrade-unavailable' };
      const forgeReady = model.session.canForge !== false;
      content.append(confirm(`Level up ${request.name}?`, `Item Lv${quote.currentLevel} → Lv${quote.nextLevel ?? quote.currentLevel}. Cost: ${money(quote.price)}. Material, rarity and sockets stay the same.`, 'Confirm item level-up', () => dispatch('upgradeItem', { itemId: request.itemId }), { disabled: !quote.ok || !forgeReady }));
      if (!quote.ok || !forgeReady) content.append(paragraph(reasonText(!forgeReady ? 'forge-required' : quote.reason), 'rpg-notice'));
    }
  }
  function renderOwnedPowers() {
    const powers = inventory().filter(entry => entry.kind === 'power');
    const toggle = button(`Manage owned sigils (${powers.length})`, () => { state.managePowers = !state.managePowers; renderContent(); }, { key: 'manage-owned-powers' });
    toggle.setAttribute('aria-expanded', String(state.managePowers)); toggle.setAttribute('aria-controls', 'rpg-owned-sigils'); content.append(toggle);
    const list = node('div', 'rpg-grid rpg-grid-two'); list.id = 'rpg-owned-sigils'; list.hidden = !state.managePowers;
    if (state.managePowers) {
      if (!powers.length) list.append(paragraph('No owned sigils yet. Find them in the wild or browse the demo marketplace.', 'rpg-empty'));
      for (const power of powers) {
        const socketed = inventory().some(entry => isGear(entry) && entry.sockets.includes(power.id));
        const status = model.profile.activePowerId === power.id ? 'Active skill' : socketed ? 'Socketed' : 'In your pack';
        const entry = card(itemName(power), powerData(power)?.description, `Lv${power.level} · ${status}`); appendSalvageControl(entry, power); list.append(entry);
      }
    }
    content.append(list);
  }
  function renderEquipment() {
    if (!model.profile) { content.append(paragraph('Your character profile is not ready yet.', 'rpg-empty')); return; }
    content.append(paragraph('Equip your finds and socket original sigils into weapons or armor. Character level, weapon level and item level are separate; material is another property.', 'rpg-lead'));
    content.append(paragraph(`${inventory().length} / ${helpers.MAX_INVENTORY || 120} pack items. Salvage unused equipment or sigils for coins.`));
    content.append(selectField('Weapon family to inspect', ['sword', 'hammer', 'bow', 'staff'].map(value => ({ value, label: capital(value) })), state.family, value => { state.family = value; state.itemId = model.profile.equipped.weapons[value]; state.socket = null; renderContent(); }, 'equipment-family'));
    const selectedWeapon = item(model.profile.equipped.weapons[state.family]), armor = item(model.profile.equipped.armor), equipped = new Set(Object.values(model.profile.equipped.weapons).concat(model.profile.equipped.armor));
    const gear = inventory().filter(entry => isGear(entry) && (entry.kind === 'armor' || entry.family === state.family));
    if (!gear.some(entry => entry.id === state.itemId)) state.itemId = selectedWeapon?.id || armor?.id;
    const grid = node('div', 'rpg-grid rpg-grid-two');
    for (const entry of gear) {
      const slot = card(itemName(entry), `${entry.sockets.length} sigil socket${entry.sockets.length === 1 ? '' : 's'} · Material tier ${entry.materialTier}`, `${capital(entry.rarity)} · ${equipped.has(entry.id) ? 'Equipped' : 'In your pack'}`); slot.dataset.selected = String(state.itemId === entry.id); slot.dataset.rarity = entry.rarity;
      const actions = node('div', 'rpg-actions'); actions.append(button('Inspect sockets', () => { state.itemId = entry.id; state.socket = null; renderContent(); }, { key: `inspect-${entry.id}` }), button(equipped.has(entry.id) ? 'Equipped' : 'Equip', () => dispatch('equipItem', { itemId: entry.id }), { disabled: equipped.has(entry.id), command: true, key: `equip-${entry.id}` })); slot.append(actions);
      const upgrade = helpers.quoteUpgradeItem?.(model.profile, entry.id) ?? { ok: false, reason: 'upgrade-unavailable' }, forgeReady = model.session.canForge !== false;
      slot.append(button('Review item level-up', () => { state.confirmation = { type: 'upgrade', itemId: entry.id, name: itemName(entry) }; renderContent(); }, { disabled: !upgrade.ok || !forgeReady, command: true, key: `upgrade-${entry.id}` }));
      if (upgrade.price) slot.append(paragraph(`Lv${upgrade.currentLevel} → Lv${upgrade.nextLevel} · ${money(upgrade.price)}`, 'rpg-meta'));
      if (!upgrade.ok || !forgeReady) slot.append(paragraph(reasonText(!forgeReady ? 'forge-required' : upgrade.reason), 'rpg-notice'));
      appendSalvageControl(slot, entry); grid.append(slot);
    }
    content.append(grid);
    const selected = item(state.itemId); if (!isGear(selected)) return;
    content.append(node('h3', '', `${itemName(selected)} · Sigil sockets`));
    const sockets = node('div', 'rpg-socket-list');
    selected.sockets.forEach((powerId, index) => {
      const slot = node('button', 'rpg-socket'); slot.type = 'button'; slot.dataset.focusKey = `socket-${index}`; slot.setAttribute('aria-pressed', String(state.socket === index)); slot.append(node('strong', '', powerId ? itemName(item(powerId)) : 'Empty socket'), node('small', '', `Slot ${index + 1} · Tap to change`)); slot.addEventListener('click', () => { state.socket = index; renderContent(); }); sockets.append(slot);
    }); content.append(sockets);
    if (state.socket !== null) {
      const currentId = selected.sockets[state.socket]; content.append(paragraph(`Choose a compatible owned sigil for slot ${state.socket + 1}. Replaced sigils return to your inventory; they are not destroyed.`));
      if (currentId) content.append(button('Unequip this sigil', () => dispatch('socketPower', { itemId: selected.id, slot: state.socket, powerId: null }), { command: true, key: 'unequip-sigil' }));
      const powers = inventory().filter(entry => entry.kind === 'power'), choices = node('div', 'rpg-grid rpg-grid-two');
      if (!powers.length) content.append(paragraph('No sigils in your pack yet. Find one in the wild or visit the demo marketplace.', 'rpg-empty'));
      for (const power of powers) {
        const definition = powerData(power), quote = helpers.quoteSocketPower?.(model.profile, selected.id, state.socket, power.id) ?? { ok: false, reason: 'compatibility-unavailable' };
        const entry = card(itemName(power), definition?.description, `Lv${power.level} · ${capital(definition?.kind || 'power')}`);
        entry.append(button(currentId === power.id ? 'Socketed here' : 'Socket sigil', () => dispatch('socketPower', { itemId: selected.id, slot: state.socket, powerId: power.id }), { disabled: !quote.ok || currentId === power.id, command: true, key: `socket-power-${power.id}` }));
        if (!quote.ok) entry.append(paragraph(reasonText(quote.reason), 'rpg-notice'));
        const isOnEquippedWeapon = Object.values(model.profile.equipped.weapons).some(id => item(id)?.sockets.includes(power.id));
        if (definition?.kind === 'active' && isOnEquippedWeapon) entry.append(button(model.profile.activePowerId === power.id ? 'Active skill selected' : 'Use as active skill', () => dispatch('selectActivePower', { powerId: power.id }), { disabled: model.profile.activePowerId === power.id, command: true, key: `active-power-${power.id}` }));
        choices.append(entry);
      }
      content.append(choices);
    }
    const stats = helpers.aggregateLoadout?.(model.profile, state.family);
    if (stats) content.append(node('h3', '', 'Equipped loadout'), paragraph(`Damage multiplier ×${stats.damageMultiplier.toFixed(2)} · Bonus health ${stats.maxHpBonus} · Bonus stamina ${stats.maxStaminaBonus}`), paragraph(`Active spell: ${stats.activeSpell?.name || 'Weapon default skill'}`));
    if (model.profile.activePowerId) content.append(button('Use weapon default skill', () => dispatch('selectActivePower', { powerId: null }), { command: true, key: 'default-skill' }));
    content.append(node('h3', '', 'Owned sigils')); renderOwnedPowers(); renderItemConfirmation();
  }
  const panels = { expedition: renderExpedition, chaos: renderChaos, credits: renderCredits, options: renderOptions, marketplace: renderMarketplace, equipment: renderEquipment };
  function renderContent() {
    root.setAttribute('aria-busy', String(state.busy));
    const focusKey = root.contains(doc.activeElement) ? doc.activeElement?.dataset?.focusKey : null;
    content.replaceChildren(); panels[state.panel]?.();
    if (focusKey) [...content.querySelectorAll('[data-focus-key]')].find(element => element.dataset.focusKey === focusKey)?.focus({ preventScroll: true });
  }
  function renderAll() {
    root.dataset.panel = state.panel; title.textContent = titles[state.panel]; eyebrow.textContent = state.panel === 'main' ? 'The Long Crossing' : 'Thornwild';
    home.hidden = state.panel !== 'main'; content.hidden = state.panel === 'main'; back.hidden = state.panel === 'main'; close.hidden = !model.session?.canReturn;
    find('[data-menu-footnote]').textContent = state.panel === 'marketplace' ? 'Demo gems have no cash value. No payment service or network store is connected.' : model.saveLabel || 'Your character and wallet are saved in this browser.';
    renderSummary(); renderContent();
  }
  for (const entry of root.querySelectorAll('[data-menu-open]')) listen(entry, 'click', () => navigate(entry.dataset.menuOpen));
  listen(back, 'click', goBack); listen(close, 'click', () => dispatch('closeMenu'));
  listen(root, 'keydown', event => {
    if (root.hidden) return;
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); if (state.panel !== 'main') goBack(); else if (model.session?.canReturn) dispatch('closeMenu'); return; }
    if (event.key !== 'Tab') return;
    const nodes = [...root.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]')].filter(element => element.getClientRects().length);
    const first = nodes[0], last = nodes.at(-1);
    if (!first) { event.preventDefault(); root.focus(); }
    else if (event.shiftKey && (doc.activeElement === first || !nodes.includes(doc.activeElement))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (doc.activeElement === last || !nodes.includes(doc.activeElement))) { event.preventDefault(); first.focus(); }
  });
  listen(root, 'keyup', event => { if (!root.hidden) event.stopPropagation(); });
  const cleanBase = String(assetBase).replace(/\/$/, ''); find('[data-menu-hero]').src = `${cleanBase}/hero-side-idle.png`; root.style.setProperty('--rpg-backdrop', `url("${cleanBase}/woodland.png")`);
  return {
    render(snapshot) { if (disposed) return; model = { ...model, ...snapshot, options: { ...model.options, ...snapshot.options }, session: { ...model.session, ...snapshot.session } }; if (snapshot.weaponFamily) state.family = snapshot.weaponFamily; renderAll(); },
    show(panel = 'main') { if (disposed) return; if (root.hidden) returnFocus = doc.activeElement; root.hidden = false; state.history = []; onVisibilityChange(true); navigate(panel, false); },
    hide() { if (disposed) return; root.hidden = true; state.confirmation = null; onVisibilityChange(false); if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true }); },
    setMessage: message,
    getState() { return { panel: state.panel, filter: state.filter, family: state.family, itemId: state.itemId, socket: state.socket, busy: state.busy }; },
    destroy() { disposed = true; listeners.forEach(remove => remove()); content.replaceChildren(); root.hidden = true; },
  };
}
