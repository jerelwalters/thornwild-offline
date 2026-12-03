const HIT_TIME = .16;
const RECOVERY_TIME = .2;
const clamp = (value) => Math.max(0, Math.min(1, value));
const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const WARDENS = ['forestwarden', 'frostwarden', 'emberwarden', 'drownedwarden', 'astralwarden'];
const PAINTED_TYPES = new Set(['slime', 'stalker', 'shellback', 'sentry', ...WARDENS]);
const atlasFrame = (actor, frame) => PAINTED_TYPES.has(actor.type) ? frame : null;

function wardenFrame(actor, pose, time, release) {
  switch (pose.phase) {
    case 'move': return 1 + Math.floor(time * 7 + finite(actor.id) * .61803398875 % 2) % 2;
    case 'windup':
      return actor.attackType === 'charge' ? 12 : actor.attackType === 'slam' ? pose.progress < .5 ? 4 : 5
        : actor.attackType === 'volley' ? pose.progress < .5 ? 8 : 9 : 0;
    case 'active': return 13;
    case 'recovery': return 14;
    case 'release':
      return release?.attackType === 'slam' ? pose.progress < .5 ? 6 : 7
        : release?.attackType === 'volley' ? pose.progress < .5 ? 10 : 11 : 0;
    case 'hit': return pose.progress < .625 ? 15 : 3;
    case 'staggered': return 3;
    default: return 0;
  }
}

/** Presentation only: all phase clocks come from the saved simulation. */
export function enemyPose(actor, { time = 0, release = null, player = null, contact = false, boss = false, reducedMotion = false } = {}) {
  time = Math.max(0, finite(time));
  contact ||= !boss && actor.type !== 'sentry' && ['idle', 'chase'].includes(actor.state) && player
    && Math.hypot(actor.x - player.x, actor.y - player.y) < actor.r + player.r + 3;
  const moving = Math.hypot(actor.vx || 0, actor.vy || 0) > 4;
  const attack = ['windup', 'lunging', 'charging'].includes(actor.state);
  const staggered = actor.state === 'staggered';
  const playerFacing = player && [player.x, player.y, actor.x, actor.y].every(Number.isFinite)
    ? Math.atan2(player.y - actor.y, player.x - actor.x) : null;
  const worldFacing = release ? release.angle : attack ? finite(actor.angle)
    : contact && playerFacing !== null ? playerFacing
      : moving ? Math.atan2(actor.vy, actor.vx)
        : (boss || actor.type === 'sentry') && ['idle', 'chase'].includes(actor.state) && playerFacing !== null
          ? playerFacing : finite(actor.angle);
  const pose = { phase: moving ? 'move' : 'idle', progress: 0, worldFacing,
    bodyFrame: atlasFrame(actor, 0), recoilX: 0, recoilY: 0, sx: 1, sy: 1, rotation: 0, bob: 0,
    hitProgress: null, hitStrength: 0 };
  if (!(actor.hp > 0) || actor.state === 'sleeping') {
    pose.phase = actor.hp > 0 ? 'sleeping' : 'dead'; return pose;
  }
  // These authored/physics states outrank an ordinary damage flinch.
  if (actor.state === 'curled' || actor.state === 'rolling') {
    pose.phase = actor.state; pose.bodyFrame = null;
    if (actor.type === 'shellback' && actor.state === 'curled') {
      pose.bodyFrame = actor.hitKind === 'shell' && actor.flash > HIT_TIME - .06 ? 4 : 5;
    }
    pose.rotation = !reducedMotion && actor.state === 'rolling' ? finite(time) * 12 : 0;
    return pose;
  }
  if (staggered) {
    pose.phase = 'staggered'; pose.progress = clamp(1 - finite(actor.actionTimer) / .65);
    pose.bodyFrame = atlasFrame(actor, actor.type === 'stalker' ? 5 : actor.type === 'sentry' ? 7 : 0);
  } else if (actor.state === 'windup') {
    const duration = boss ? actor.attackType === 'charge' ? .85 : 1 : actor.type === 'stalker' ? .6 : .85;
    pose.phase = 'windup'; pose.progress = clamp(1 - finite(actor.actionTimer) / duration);
    pose.bodyFrame = actor.type === 'stalker' ? pose.progress < .5 ? 1 : 2
      : actor.type === 'sentry' ? pose.progress < .5 ? 3 : 4 : atlasFrame(actor, 0);
    if (!reducedMotion) { pose.sx = 1 + pose.progress * .12; pose.sy = 1 - pose.progress * .13; }
  } else if (actor.state === 'lunging' || actor.state === 'charging') {
    pose.phase = 'active';
    pose.progress = clamp(1 - finite(actor.actionTimer) / (boss ? .7 : .45));
    pose.bodyFrame = actor.type === 'stalker' ? pose.progress < .75 ? 3 : 4 : atlasFrame(actor, 0);
    if (!reducedMotion) { pose.sx = 1.14; pose.sy = .9; }
  } else if (release) {
    pose.phase = release.phase; pose.progress = clamp((finite(time) - release.startedAt) / RECOVERY_TIME);
    pose.bodyFrame = actor.type === 'stalker' ? pose.progress < .45 ? 4 : 5
      : actor.type === 'shellback' ? 6 : actor.type === 'sentry' ? pose.progress < .5 ? 5 : 7 : atlasFrame(actor, 0);
    if (!reducedMotion) {
      const pulse = Math.sin(pose.progress * Math.PI);
      pose.sx = 1 + pulse * .1; pose.sy = 1 - pulse * .08;
    }
  } else if (contact) {
    // Contact chasers do not gain an invented anticipation or delayed hit.
    pose.phase = 'contact'; pose.progress = 1;
    pose.bodyFrame = atlasFrame(actor, actor.type === 'slime' ? 2 : actor.type === 'shellback' ? 3 : 0);
  } else if (moving) {
    if (actor.type === 'slime') pose.bodyFrame = Math.floor(time * 7 + finite(actor.id) * .61803398875 % 4) % 4;
    if (['shellback','sentry'].includes(actor.type)) pose.bodyFrame = 1 + Math.floor(time * 7 + finite(actor.id) * .61803398875 % 2) % 2;
    if (!reducedMotion) {
      const phase = finite(time) * 6 + finite(actor.id);
      pose.bob = Math.abs(Math.sin(phase)) * (boss ? 2 : 3);
      pose.rotation = Math.sin(phase) * .025;
    }
  }
  if (actor.type === 'wisp' && !reducedMotion && !attack && !staggered) pose.bob = 7 + Math.sin(finite(time) * 3.3 + finite(actor.id)) * 4;
  if (actor.flash > 0) {
    const progress = clamp(1 - actor.flash / HIT_TIME), pulse = Math.sin(progress * Math.PI);
    pose.hitProgress = progress; pose.hitStrength = pulse;
    const shell = actor.hitKind === 'shell';
    if (!boss && !attack && !staggered && !(release && actor.type === 'sentry')) {
      pose.phase = shell ? 'shell-deflect' : 'hit'; pose.progress = progress;
      pose.bodyFrame = actor.type === 'slime' ? 4 + Math.min(3, Math.floor(progress * 4))
        : ['stalker','sentry'].includes(actor.type) ? progress < .65 ? 6 : 7
          : actor.type === 'shellback' ? progress < .625 ? 7 : 0 : null;
    }
    if (boss && !attack && !staggered && !release) {
      pose.phase = 'hit'; pose.progress = progress;
    }
    if (!reducedMotion) {
      pose.sx *= 1 + pulse * (shell ? .06 : .13); pose.sy *= 1 - pulse * (shell ? .06 : .12);
      if (!shell && Number.isFinite(actor.hitAngle)) {
        const distance = pulse * (boss ? 2 : 4);
        pose.recoilX = Math.cos(actor.hitAngle) * distance; pose.recoilY = Math.sin(actor.hitAngle) * distance;
      }
    }
  }
  if (boss && WARDENS.includes(actor.type)) {
    pose.bodyFrame = wardenFrame(actor, pose, time, release);
    // The painted stone/wood poses supply the gesture; keep their rigid proportions.
    pose.sx = 1; pose.sy = 1; pose.rotation = 0;
  }
  return pose;
}

/** Retains only observed visual recoveries, never combat state or damage. */
export class EnemyAnimator {
  constructor() { this.actors = new Map(); this.map = null; this.seed = null; this.time = 0; this.player = null; }

  beginFrame(state) {
    const time = Math.max(0, finite(state.time));
    if (state.map !== this.map || state.seed !== this.seed || time < this.time) this.actors.clear();
    this.map = state.map; this.seed = state.seed; this.time = time; this.player = state.player;
    const live = new Set();
    for (const actor of [...(state.enemies || []), ...(state.boss ? [state.boss] : [])]) {
      if (!(actor.hp > 0)) continue;
      live.add(actor.id);
      const previous = this.actors.get(actor.id), boss = actor === state.boss;
      let release = previous?.release || null;
      if (release && (time - release.startedAt >= RECOVERY_TIME || actor.state !== 'chase')) release = null;
      if (previous && actor.state === 'chase' && previous.state !== 'chase') {
        if (!boss && actor.type === 'sentry' && previous.state === 'windup' && actor.attackTimer > 1.3 && actor.attackTimer <= 2.5) {
          release = { phase: 'release', angle: previous.angle, startedAt: time - (2.5 - actor.attackTimer) };
        } else if (boss && previous.state === 'windup' && ['slam', 'volley'].includes(previous.attackType)) {
          release = { phase: 'release', attackType: previous.attackType, angle: previous.angle, startedAt: time };
        } else if (!boss && actor.type === 'stalker' && previous.state === 'lunging') {
          release = { phase: 'recovery', angle: previous.angle, startedAt: time };
        } else if (boss && previous.state === 'charging') {
          release = { phase: 'recovery', attackType: previous.attackType, angle: previous.angle, startedAt: time };
        } else if (!boss && actor.type === 'shellback' && previous.state === 'curled' && actor.curlTime <= 0) {
          release = { phase: 'recovery', angle: previous.angle, startedAt: time };
        }
      }
      if (release && time - release.startedAt >= RECOVERY_TIME) release = null;
      this.actors.set(actor.id, { state: actor.state, angle: finite(actor.angle), attackType: actor.attackType, release });
    }
    for (const id of this.actors.keys()) if (!live.has(id)) this.actors.delete(id);
  }

  sample(actor, { boss = false, reducedMotion = false } = {}) {
    return enemyPose(actor, { time: this.time, release: this.actors.get(actor.id)?.release,
      player: this.player, boss, reducedMotion });
  }
}
