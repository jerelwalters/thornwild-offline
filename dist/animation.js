import { getAttackPose, ATTACK_CONTACT_FRAME, ATTACK_GUARD_FRAME, ATTACK_PROFILES } from './combat.js?v=0.5.1-rewards';

const TAU = Math.PI * 2;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const STRIDE_DISTANCE = 104;
const GUARD_TIME = .25;
const idleFrame = (facing) => (Math.abs(Math.cos(facing)) > .55 ? 2 : Math.sin(facing) < 0 ? 1 : 0) * 4;

/** Select painted combat views from the committed aim projected into the camera. */
export function getCombatOrientation(weapon, projectedFacing) {
  const horizontal = Math.cos(projectedFacing);
  const vertical = Object.hasOwn(ATTACK_PROFILES, weapon) && Math.abs(horizontal) <= .55;
  return {
    direction: vertical ? (Math.sin(projectedFacing) >= 0 ? 'front' : 'back') : 'side',
    flip: !vertical && horizontal < 0,
  };
}

/** Locomotion follows travel. Combat timing and facing come directly from the simulation action. */
export class HeroAnimator {
  constructor() { this.reset(); }

  reset(worldFacing = Math.PI / 2) {
    const facing = Number.isFinite(worldFacing) ? worldFacing : Math.PI / 2;
    this.previous = null;
    this.walkDistance = 0;
    this.moveWorldFacing = facing;
    this.moveFacing = facing;
    this.lastAction = null;
    this.guardAction = null;
    this.guardRemaining = 0;
    this.current = {
      state: 'idle', frame: idleFrame(facing), flip: Math.abs(Math.cos(facing)) > .55 && Math.cos(facing) < 0,
      progress: 0, stride: 0, walkFrame: 2, sideWalkFrame: 2,
      facing, moveFacing: facing, attackFacing: facing,
      attackWorldFacing: facing, gaitPhase: 0, bodyOffset: { x: 0, y: 0 }, lean: 0, moving: false,
      combatFrame: null, combatWeapon: null, combatTier: null, combatDirection: null, phase: null, actionId: null,
      phaseProgress: 0, contactProgress: 0, comboStage: 0, finisher: false, parryReady: false,
    };
  }

  update(player, dt, { screenMoveAngle, screenDashAngle, projectFacing, reducedMotion = false } = {}) {
    const delta = Math.max(0, Math.min(dt, .1));
    if (!delta && this.previous) return this.current;
    const dx = this.previous ? player.x - this.previous.x : 0;
    const dy = this.previous ? player.y - this.previous.y : 0;
    const travelled = Math.hypot(dx, dy);
    const walking = travelled > .02 && travelled < 80 && delta > 0 && !(player.dashTime > 0);
    if (walking) {
      this.walkDistance += travelled;
      this.moveWorldFacing = Math.atan2(dy, dx);
      this.moveFacing = Number.isFinite(screenMoveAngle) ? screenMoveAngle : this.moveWorldFacing;
    } else if (travelled >= 80) {
      this.walkDistance = 0;
      this.guardRemaining = 0;
      this.lastAction = null;
    }
    if (projectFacing) this.moveFacing = projectFacing(this.moveWorldFacing);
    const action = player.attackAction || null;
    const parry = player.parryAction || null;
    let pose = null, combat = null;
    if (parry) {
      this.guardRemaining = 0; this.guardAction = null; this.lastAction = null;
      combat = parry;
      const ready = parry.elapsed <= parry.window + 1e-9;
      pose = { frame: ATTACK_GUARD_FRAME, phase: 'parry', progress: clamp(parry.elapsed / parry.duration, 0, 1),
        phaseProgress: ready ? clamp(parry.elapsed / parry.window, 0, 1)
          : clamp((parry.elapsed - parry.window) / (parry.duration - parry.window), 0, 1), contactProgress: 0 };
    } else if (action) {
      this.guardRemaining = 0;
      this.guardAction = null;
      pose = getAttackPose(action);
      // A lower render cadence may pass contact frame4 between samples. Show it
      // once on an observed transition, without replaying restored/skipped phases.
      if (this.lastAction?.id === action.id && this.lastAction.phase === 'windup' && pose.phase === 'active') {
        pose.frame = ATTACK_CONTACT_FRAME;
      }
      combat = action;
      this.lastAction = {
        id: action.id, weapon: action.weapon, tier: action.tier, angle: action.angle,
        elapsed: action.elapsed, duration: action.duration, comboCount: action.comboCount, finisher: action.finisher, phase: pose.phase,
      };
    } else {
      const completed = this.lastAction && this.lastAction.duration - this.lastAction.elapsed <= delta + 1e-8
        && player.comboTimer > 0 && player.comboCount === this.lastAction.comboCount;
      if (completed && !walking && !(player.dashTime > 0) && player.hp > 0 && player.weapon === this.lastAction.weapon) {
        this.guardAction = this.lastAction;
        this.guardRemaining = GUARD_TIME;
        // Rest in the direction of the completed strike, never the passive aim.
        this.moveWorldFacing = this.lastAction.angle;
        this.moveFacing = projectFacing ? projectFacing(this.moveWorldFacing) : this.moveWorldFacing;
      }
      this.lastAction = null;
      if (walking || player.dashTime > 0 || player.hp <= 0 || player.weapon !== this.guardAction?.weapon
        || !(player.comboTimer > 0) || player.comboCount !== this.guardAction?.comboCount) this.guardRemaining = 0;
      if (this.guardRemaining > 0) {
        combat = this.guardAction;
        pose = { frame: ATTACK_GUARD_FRAME, phase: 'guard', progress: 1, phaseProgress: 1, contactProgress: 1 };
        this.guardRemaining = Math.max(0, this.guardRemaining - delta);
      }
    }
    const attackWorldFacing = combat?.angle ?? this.moveWorldFacing;
    const attackFacing = projectFacing ? projectFacing(attackWorldFacing) : attackWorldFacing;
    let facing = combat ? attackFacing : this.moveFacing;
    let state = combat ? (pose.phase === 'parry' ? 'parry' : pose.phase === 'guard' ? 'guard' : 'attack') : walking ? 'walk' : 'idle';
    let progress = pose?.progress || 0;
    if (player.dashTime > 0) {
      state = 'dodge'; progress = 1 - clamp(player.dashTime / .18, 0, 1);
      const world = Math.atan2(player.dashY ?? Math.sin(this.moveWorldFacing), player.dashX ?? Math.cos(this.moveWorldFacing));
      facing = projectFacing ? projectFacing(world) : Number.isFinite(screenDashAngle) ? screenDashAngle : world;
      this.moveWorldFacing = world; this.moveFacing = facing;
      combat = null; pose = null; this.guardRemaining = 0; this.guardAction = null; this.lastAction = null;
    }
    const orientation = combat ? getCombatOrientation(combat.weapon, facing) : null;
    const frame = state === 'dodge' ? 15 : idleFrame(facing) + (state === 'walk' ? Math.floor(this.walkDistance / (STRIDE_DISTANCE / 4)) % 4 : 0);
    const gaitPhase = (this.walkDistance % STRIDE_DISTANCE) / STRIDE_DISTANCE * TAU;
    const walkFrame = walking ? Math.floor(this.walkDistance / (STRIDE_DISTANCE / 8)) % 8 : 2;
    const comboStage = combat?.comboCount ?? 0, finisher = !!combat?.finisher;
    let lunge = 0;
    if (pose && !['guard', 'parry'].includes(pose.phase)) {
      const weight = (comboStage === 3 ? 3 : comboStage === 2 ? 2.2 : 1.8) / 1.8;
      lunge = weight * (pose.phase === 'windup' ? -.5 * Math.sin(pose.phaseProgress * Math.PI) : pose.phase === 'active' ? 1.8 * Math.sin(pose.phaseProgress * Math.PI) : .5 * Math.sin(pose.phaseProgress * Math.PI));
    }
    const bodyOffset = reducedMotion ? { x: 0, y: 0 } : {
      x: Math.cos(attackFacing) * lunge,
      y: state === 'walk' ? -Math.abs(Math.sin(gaitPhase * 2)) * .6 : Math.sin(attackFacing) * lunge * .5,
    };
    const lean = reducedMotion ? 0 : state === 'walk' ? Math.sin(gaitPhase) * .012 : 0;
    this.previous = { x: player.x, y: player.y };
    this.current = {
      state, frame, flip: orientation ? orientation.flip : (state === 'dodge' || Math.abs(Math.cos(facing)) > .55) && Math.cos(facing) < 0,
      progress, stride: this.walkDistance / (STRIDE_DISTANCE / 4), walkFrame, sideWalkFrame: walkFrame,
      facing, moveFacing: this.moveFacing, attackFacing, attackWorldFacing, gaitPhase, moving: walking,
      bodyOffset, lean, combatFrame: pose?.frame ?? null, combatWeapon: combat?.weapon ?? null,
      combatTier: combat?.tier ?? null, combatDirection: orientation?.direction ?? null, phase: pose?.phase ?? null, actionId: combat?.id ?? null,
      phaseProgress: pose?.phaseProgress || 0, contactProgress: pose?.contactProgress || 0, comboStage, finisher,
      parryReady: state === 'parry' && parry.elapsed <= parry.window + 1e-9,
    };
    return this.current;
  }
}

/** Keep stick strength while correcting its screen direction for the angled camera. */
export function cameraMovement(x, y, { a, b, c, d }) {
  const strength = Math.min(1, Math.hypot(x, y));
  if (!strength) return { x: 0, y: 0 };
  const determinant = a * d - b * c;
  if (Math.abs(determinant) < 1e-8) return { x: 0, y: 0 };
  const worldX = (x * d - y * b) / determinant;
  const worldY = (y * a - x * c) / determinant;
  const worldLength = Math.hypot(worldX, worldY);
  return { x: worldX / worldLength * strength, y: worldY / worldLength * strength };
}

function carryAngle(weapon, facing) {
  const left = Math.cos(facing) < -.55;
  if (weapon === 'staff') return -Math.PI / 2 + (left ? -.12 : .12);
  return left ? Math.PI - 1.2 : 1.2;
}


/** Non-combat carrying only. Attack atlases contain their own physically held weapon. */
export function weaponPose(weapon, animation) {
  const facing = Number.isFinite(animation.facing) ? animation.facing : Math.PI / 2;
  const horizontal = Math.cos(facing), side = Math.abs(horizontal) > .55;
  const mirrored = animation.state === 'dodge' ? !!animation.flip : horizontal < -.55 || !side && Math.sin(facing) < 0;
  if (weapon === 'bow') return { angle: mirrored ? .1 : -.1, flipX: mirrored };
  if (weapon === 'hammer') {
    const left = animation.state === 'dodge' ? !!animation.flip : horizontal < -.55;
    return { angle: left ? Math.PI : 0 };
  }
  const frontSword = weapon === 'sword' && ['idle', 'walk'].includes(animation.state)
    && !side && Math.sin(facing) >= 0;
  return { angle: frontSword ? Math.PI - 1.2 : carryAngle(weapon, facing) };
}
