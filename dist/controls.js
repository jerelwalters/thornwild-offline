import { PARRY_WINDOW } from './combat.js?v=0.5.1-rewards';

/** A circular thumbstick keeps diagonal and partial movement within a unit circle. */
export function joystickVector(dx, dy, radius) {
  if (![dx, dy, radius].every(Number.isFinite) || radius <= 0) return { x: 0, y: 0 };
  const distance = Math.hypot(dx, dy);
  if (distance < radius * .1) return { x: 0, y: 0 };
  const divisor = Math.max(radius, distance);
  return { x: dx / divisor, y: dy / divisor };
}

export function createHeldActions() {
  const held = new Map();
  return {
    press(action, pointerId) {
      if (!held.has(action)) held.set(action, new Set());
      held.get(action).add(pointerId);
    },
    release(action, pointerId) {
      const pointers = held.get(action);
      pointers?.delete(pointerId);
      if (!pointers?.size) held.delete(action);
    },
    has(action) { return held.has(action); },
    clear() { held.clear(); },
  };
}

/** Call after simulation advances so a finished strike can acquire the next target. */
export function dispatchHeldAttack(game, input, resolveAim) {
  const player = game.state.player;
  if (game.state.status !== 'playing' || !input.attack || player.attackAction || player.parryAction) return false;
  const target = resolveAim(input);
  if (target) player.facing = Math.atan2(target.y - player.y, target.x - player.x);
  return game.attack({ buffer: false });
}

/** A physical press captures fresh aim for its request without redirecting an existing strike. */
export function dispatchAttack(game, input, resolveAim) {
  const player = game.state.player;
  if (game.state.status !== 'playing') return false;
  const target = resolveAim(input);
  if (target) player.facing = Math.atan2(target.y - player.y, target.x - player.x);
  return game.attack();
}

/** Predict a linear bolt against the hero's current circle, without guessing future movement or wall occlusion. */
function incomingParryAim(state) {
  const player = state.player;
  if (![player.x, player.y, player.r].every(Number.isFinite) || player.r <= 0) return null;
  let incoming = null, earliest = Infinity;
  for (const bolt of state.projectiles ?? []) {
    if (!bolt || bolt.owner !== 'enemy' || ![bolt.x, bolt.y, bolt.vx, bolt.vy, bolt.r, bolt.ttl].every(Number.isFinite) || bolt.r <= 0 || bolt.ttl <= 0) continue;
    const dx = bolt.x - player.x, dy = bolt.y - player.y;
    const speedSquared = bolt.vx * bolt.vx + bolt.vy * bolt.vy;
    const approach = dx * bolt.vx + dy * bolt.vy;
    const separation = dx * dx + dy * dy - (player.r + bolt.r) ** 2;
    if (!Number.isFinite(speedSquared) || speedSquared <= 0 || approach > 0 || approach === 0 && separation >= 0) continue;
    const discriminant = approach * approach - speedSquared * separation;
    // A tangent only touches the boundary; engine projectile collisions require actual overlap.
    if (!Number.isFinite(discriminant) || discriminant <= 0) continue;
    const time = separation < 0 ? 0 : (-approach - Math.sqrt(discriminant)) / speedSquared;
    if (!Number.isFinite(time) || time < 0 || time > Math.min(PARRY_WINDOW, bolt.ttl) + 1e-9 || time >= earliest) continue;
    earliest = time; incoming = bolt;
  }
  if (!incoming) return null;
  const speed = Math.hypot(incoming.vx, incoming.vy);
  // Facing follows reverse velocity, exactly as the engine checks projectile parries.
  return { time: earliest, target: { x: player.x - incoming.vx / speed, y: player.y - incoming.vy / speed } };
}

/** Zero-time bolts resolve first; otherwise contact beats a future bolt, with ordinary nearest-hostile fallback. */
export function selectAutoAimTarget(state, { hostileOnly = false, ranged = false } = {}) {
  const player = state.player;
  const candidates = [
    ...state.enemies,
    ...(state.boss && !['sleeping', 'dead'].includes(state.boss.state) ? [state.boss] : []),
    ...(hostileOnly ? [] : state.destructibles.filter((prop) => prop.requiredTier <= player.weaponTier)),
  ];
  if (hostileOnly) {
    const incoming = incomingParryAim(state);
    if (incoming) {
      // Projectiles resolve before melee. An overlapping or inward boundary bolt hits on the next step.
      if (incoming.time === 0) return incoming.target;
      let contact = null, contactDistance = Infinity;
      for (const target of candidates) {
        const damaging = target === state.boss ? target.state === 'charging'
          : target.type !== 'sentry' && ['idle', 'chase', 'lunging'].includes(target.state);
        const d = Math.hypot(target.x - player.x, target.y - player.y);
        if (damaging && target.hp > 0 && Number.isFinite(target.r) && Number.isFinite(player.r) && d < player.r + target.r + 3 && d < contactDistance) {
          contact = target; contactDistance = d;
        }
      }
      return contact ?? incoming.target;
    }
  }
  let nearest = null, distance = Infinity;
  for (const target of candidates) {
    const d = Math.hypot(target.x - player.x, target.y - player.y);
    if (d < distance) { distance = d; nearest = target; }
  }
  const range = hostileOnly || ranged || ['bow', 'staff'].includes(player.weapon) ? 550 : 145;
  return nearest && distance < range ? nearest : null;
}

export function createControls(canvas, callbacks) {
  const keys = new Set(), touches = createHeldActions();
  const joystick = document.getElementById('joystick');
  const knob = document.getElementById('joystick-knob');
  let stick = { x: 0, y: 0 }, stickPointer = null, pointer = null, mouseAttack = false;

  function resetStick() {
    stick = { x: 0, y: 0 }; stickPointer = null;
    knob.style.transform = 'translate(-50%, -50%)';
  }

  function clear() {
    keys.clear(); touches.clear(); pointer = null; mouseAttack = false; resetStick();
  }

  const focus = () => canvas.focus({ preventScroll: true });
  function updateStick(event) {
    const bounds = joystick.getBoundingClientRect(), radius = bounds.width * .34;
    stick = joystickVector(event.clientX - bounds.left - bounds.width / 2, event.clientY - bounds.top - bounds.height / 2, radius);
    knob.style.transform = `translate(calc(-50% + ${stick.x * radius}px), calc(-50% + ${stick.y * radius}px))`;
  }

  joystick.addEventListener('pointerdown', (event) => {
    if (stickPointer !== null) return;
    event.preventDefault(); callbacks.onGesture();
    stickPointer = event.pointerId; joystick.setPointerCapture(event.pointerId);
    pointer = null; updateStick(event);
  });
  joystick.addEventListener('pointermove', (event) => { if (event.pointerId === stickPointer) updateStick(event); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) joystick.addEventListener(type, (event) => { if (event.pointerId === stickPointer) resetStick(); });

  document.querySelectorAll('[data-touch]').forEach((button) => {
    const action = button.dataset.touch;
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault(); callbacks.onGesture(); button.setPointerCapture(event.pointerId);
      touches.press(action, event.pointerId); pointer = null;
      callbacks.onAction(action);
    });
    const release = (event) => touches.release(action, event.pointerId);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, release);
  });

  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const bounds = canvas.getBoundingClientRect();
    pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  });
  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch' || event.button !== 0) return;
    event.preventDefault(); focus(); callbacks.onGesture();
    const bounds = canvas.getBoundingClientRect();
    pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    mouseAttack = true; canvas.setPointerCapture(event.pointerId);
    callbacks.onAction('attack');
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, () => { mouseAttack = false; });
  canvas.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    // Touch long-press is not a skill command. Keep mouse/pen and legacy keyboard activation intact.
    if (event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents) return;
    callbacks.onAction('ability');
  });

  window.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    const scrollKey = [' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key);
    if (scrollKey && event.target.closest?.('[role="dialog"]')) return;
    if ((key === ' ' || key === 'enter') && event.target.closest?.('button')) return;
    if (scrollKey) event.preventDefault();
    if (event.repeat) return;
    keys.add(key);
    const commands = { escape: callbacks.onPause, p: callbacks.onPause, c: callbacks.onCamera, b: callbacks.onPack };
    if (commands[key]) commands[key]();
    const actions = { ' ': 'dash', shift: 'dash', e: 'interact', q: 'ability', r: 'parry', f: 'food', j: 'attack' };
    if (actions[key]) callbacks.onAction(actions[key]);
    if (['1', '2', '3', '4'].includes(key)) callbacks.onEquip(['sword', 'hammer', 'bow', 'staff'][Number(key) - 1]);
  });
  window.addEventListener('keyup', (event) => keys.delete(event.key.toLowerCase()));
  window.addEventListener('blur', () => { clear(); callbacks.onBlur(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clear(); callbacks.onBlur(); } });

  return {
    clear, focus,
    sample() {
      const x = stick.x + Number(keys.has('d') || keys.has('arrowright')) - Number(keys.has('a') || keys.has('arrowleft'));
      const y = stick.y + Number(keys.has('s') || keys.has('arrowdown')) - Number(keys.has('w') || keys.has('arrowup'));
      const scale = Math.max(1, Math.hypot(x, y));
      return { moveX: x / scale, moveY: y / scale, pointer, attack: mouseAttack || keys.has('j') || touches.has('attack') };
    },
  };
}
