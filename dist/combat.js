export const ATTACK_FRAME_COUNT = 16;
export const ATTACK_CONTACT_FRAME = 4;
export const ATTACK_GUARD_FRAME = 15;
export const PARRY_HALF_ANGLE = 1.15;
export const PARRY_WINDOW = .2;

/** One presentation state for both the HUD and the touch button. */
export function getParryDisplay(player) {
  const guard = player.parryAction;
  if (guard) return guard.elapsed <= guard.window + 1e-9
    ? { state: 'window', label: 'Parry ready', hint: 'Guard', ready: false }
    : { state: 'recovery', label: 'Parry recovering', hint: 'Recover', ready: false };
  if (player.parryCooldown > 0) {
    const seconds = (Math.ceil(player.parryCooldown * 10) / 10).toFixed(1);
    return { state: 'cooldown', label: `Parry ${seconds}s`, hint: `${seconds}s`, ready: false };
  }
  if (player.dashTime > 0) return { state: 'dodge', label: 'Parry after dodge', hint: 'Dodge', ready: false };
  if (player.attackAction && player.attackAction.phase !== 'recovery') return { state: 'attack', label: 'Parry after swing', hint: 'Swing', ready: false };
  if (player.stamina < 12) return { state: 'tired', label: 'Parry needs 12 stamina', hint: 'Tired', ready: false };
  return { state: 'ready', label: 'Parry [R]', hint: 'Ready', ready: true };
}

/** Present accepted strike intent without counting misses as landed hits. */
export function getComboDisplay(player) {
  const action = player.attackAction;
  const stage = action?.comboCount ?? (player.comboTimer > 0 ? player.comboCount : 0);
  const queued = player.attackQueue?.length || 0;
  const label = action ? stage === 3 ? 'Finisher!' : `Strike ${stage}/3`
    : stage === 3 ? 'Chain complete' : stage === 2 ? 'Finisher next' : stage === 1 ? 'Strike 2 next' : 'Tap to chain';
  const pips = [1, 2, 3].map((step) => step < stage || step === stage && !action ? 'complete'
    : step === stage ? action.phase === 'active' ? 'contact' : 'active'
    : stage > 0 && step <= stage + queued ? 'queued' : 'idle');
  return { stage, queued, label, pips };
}

const STANDARD_MOVEMENT = Object.freeze({ windup: .55, active: .35, recovery: .8 });
const HEAVY_MOVEMENT = Object.freeze({ windup: .35, active: .2, recovery: .8 });

/** Shared simulation and animation timing, in seconds. */
export const ATTACK_PROFILES = Object.freeze({
  sword: Object.freeze({ duration: .32, contactTime: .08, activeTime: .075, moveScale: STANDARD_MOVEMENT }),
  hammer: Object.freeze({ duration: .72, contactTime: .18, activeTime: .12, moveScale: HEAVY_MOVEMENT }),
  bow: Object.freeze({ duration: .44, contactTime: .12, activeTime: .065, moveScale: STANDARD_MOVEMENT }),
  staff: Object.freeze({ duration: .56, contactTime: .10, activeTime: .095, moveScale: STANDARD_MOVEMENT }),
});

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function getAttackProfile(weapon, tier = 1, attackSpeed = 0) {
  const base = ATTACK_PROFILES[weapon];
  if (!base) throw new RangeError(`Unknown weapon: ${weapon}`);
  const material = Number.isFinite(tier) ? clamp(tier, 1, 5) : 1;
  const haste = Number.isFinite(attackSpeed) ? Math.max(0, attackSpeed) : 0;
  const scale = Math.max(.65, 1 - (material - 1) * .055 - haste);
  const duration = base.duration * scale, contactTime = base.contactTime * scale, activeTime = base.activeTime * scale;
  return { duration, contactTime, activeTime,
    frameCount: ATTACK_FRAME_COUNT, contactFrame: ATTACK_CONTACT_FRAME, guardFrame: ATTACK_GUARD_FRAME, moveScale: base.moveScale };
}

/** Sixteen baked poses: windup0..3, contact/follow-through4..7, recovery/guard8..15. */
export function getAttackPose(action) {
  if (!action) return null;
  const { duration, contactTime, activeTime } = action;
  const elapsed = clamp(action.elapsed, 0, duration), activeEnd = contactTime + activeTime;
  let phase, phaseProgress, frame;
  if (elapsed < contactTime) {
    phase = 'windup'; phaseProgress = elapsed / contactTime;
    frame = Math.min(3, Math.floor(phaseProgress * 4));
  } else if (elapsed < activeEnd) {
    phase = 'active'; phaseProgress = (elapsed - contactTime) / activeTime;
    frame = ATTACK_CONTACT_FRAME + Math.min(3, Math.floor(phaseProgress * 4));
  } else {
    phase = elapsed < duration ? 'recovery' : 'complete';
    phaseProgress = (elapsed - activeEnd) / (duration - activeEnd);
    frame = 8 + Math.min(7, Math.floor(phaseProgress * 8));
  }
  return {
    frame, phase, progress: elapsed / duration, phaseProgress,
    contactProgress: clamp((elapsed - contactTime) / activeTime, 0, 1),
  };
}
