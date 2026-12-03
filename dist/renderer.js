import { TIERS, WEAPONS } from './engine.js?v=0.5.1-rewards';
import { HeroAnimator, cameraMovement, weaponPose, getCombatOrientation } from './animation.js?v=0.5.1-rewards';
import { PARRY_HALF_ANGLE } from './combat.js?v=0.5.1-rewards';
import { COMBAT_ART } from './combat-art.js?v=0.5.1-rewards';
import { VERTICAL_WALK_ART } from './walk-art.js?v=0.5.1-rewards';
import { EnemyAnimator, enemyPose } from './enemy-animation.js?v=0.5.1-rewards';
import { ENEMY_ART } from './enemy-art.js?v=0.5.1-rewards';
import { COSMETICS } from './progression.js?v=0.5.1-rewards';

const TAU = Math.PI * 2;
const SPRITES = { hero: 0, attack: 1, shellback: 2, curled: 3, slime: 4, wisp: 5, tree: 6, rock: 7, crate: 8, crystal: 9, exit: 10, chest: 11, salvage: 12, heal: 13, mushrooms: 14, pillar: 15 };
const EXPANSION = { campfire: 0, forge: 1, berries: 2, ore: 3, stalker: 4, sentry: 5, forestwarden: 6, frostwarden: 7, emberwarden: 8, drownedwarden: 9, astralwarden: 10, staffhero: 11, staffattack: 12, wood: 13, food: 14, stone: 15 };
const BIOME_COLORS = ['#15291e', '#193039', '#302018', '#102e2b', '#201d35'];
const WEAPON_INDEX = { sword: 0, hammer: 1, bow: 2, staff: 3 };

// Palm centers measured in each source cell; using the artwork itself keeps the grip attached.
const BODY_HANDS = [
  [.770,.680], [.760,.640], [.665,.680], [.650,.680],
  [.300,.540], [.320,.640], [.280,.595], [.260,.635],
  [.785,.537], [.735,.537], [.720,.556], [.700,.565],
  [.260,.205], [.920,.338], [.757,.537], [.365,.537],
];
const WALK_HANDS = [[.866,.647],[.785,.640],[.672,.620],[.654,.622],[.848,.550],[.776,.557],[.640,.548],[.654,.566]];
// Sword uses the same anatomical right hand as its front/back attack artwork.
const SWORD_BODY_GRIPS = [
  {"hand":[0.34741784,0.637398374],"gloveHalf":[0.056338028,0.058536585]},
  {"hand":[0.342723005,0.650406504],"gloveHalf":[0.056338028,0.058536585]},
  {"hand":[0.241001565,0.630894309],"gloveHalf":[0.056338028,0.058536585]},
  {"hand":[0.230046948,0.637398374],"gloveHalf":[0.056338028,0.058536585]},
  {"hand":[0.832550861,0.551219512],"gloveHalf":[0.059467919,0.058536585]},
  {"hand":[0.771517997,0.56097561],"gloveHalf":[0.059467919,0.058536585]},
  {"hand":[0.751173709,0.593495935],"gloveHalf":[0.059467919,0.058536585]},
  {"hand":[0.705790297,0.564227642],"gloveHalf":[0.059467919,0.058536585]},
];
const WEAPON_GRIPS = { sword: [.515,.795], hammer: [.498,.780], bow: [.588,.478], staff: [.505,.680] };

const loadImage = (path) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error(`Unable to load ${path}`));
  img.src = path;
});

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.angle = 0;
    this.targetAngle = 0;
    this.time = 0;
    this.introOffset = 1;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.animator = new HeroAnimator();
    this.enemyAnimator = new EnemyAnimator();
    this.enemyTelemetry = [];
    this.drawList = [];
    this.drawPool = [];
    this.mapCache = null;
    this.resize();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
  }

  async load() {
    const combatKeys = Object.keys(COMBAT_ART);
    const enemyKeys = Object.keys(ENEMY_ART);
    let combat;
    [this.atlas, this.ground, this.heroes, this.expansion, this.terrains, this.animationSheet, this.weapons, this.sideWalkSheet, this.sideIdle, this.verticalWalkSheet, ...combat] = await Promise.all([
      loadImage('./assets/sprites.png'), loadImage('./assets/woodland.png'), loadImage('./assets/adventurer.png'),
      loadImage('./assets/expansion-sprites.png'), loadImage('./assets/biome-terrains.png'),
      loadImage('./assets/hero-animation.png'), loadImage('./assets/weapons.png'),
      loadImage('./assets/hero-side-walk.png'), loadImage('./assets/hero-side-idle.png'),
      loadImage('./assets/hero-vertical-walk.png'),
      ...combatKeys.map(key => loadImage(`./assets/combat-${key}.png`)),
      ...enemyKeys.map(key => loadImage(`./assets/enemy-${key}.png`)),
    ]);
    if (this.verticalWalkSheet.width !== VERTICAL_WALK_ART.width || this.verticalWalkSheet.height !== VERTICAL_WALK_ART.height) {
      throw new Error('Vertical walk artwork registration mismatch');
    }
    this.combatSheets = Object.fromEntries(combatKeys.map((key, index) => {
      const sheet = combat[index], art = COMBAT_ART[key];
      if (sheet.width !== art.width || sheet.height !== art.height) throw new Error(`Combat artwork registration mismatch: ${key}`);
      return [key, sheet];
    }));
    this.enemySheets = Object.fromEntries(enemyKeys.map((key, index) => {
      const sheet = combat[combatKeys.length + index], art = ENEMY_ART[key];
      if (sheet.width !== art.width || sheet.height !== art.height) throw new Error(`Enemy artwork registration mismatch: ${key}`);
      return [key, sheet];
    }));
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.width = r.width;
    this.height = r.height;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    this.shade = null;
  }

  toggleCamera() {
    this.targetAngle = 1 - this.targetAngle;
    return this.targetAngle === 1;
  }

  transform(state) {
    const { cols, rows, tileSize } = state.map;
    const worldW = cols * tileSize, worldH = rows * tileSize;
    const t = this.angle;
    this.a = 1 - t * .16;
    this.b = -t * .38;
    this.c = t * .26;
    this.d = 1 - t * .32;
    this.mobile = this.width <= 900;
    const fit = Math.min(this.width / worldW, this.height / worldH);
    this.scale = this.mobile ? Math.max(.68, Math.min(.96, Math.max(this.width / worldW, this.height / worldH) * 1.02)) : fit * 1.12;
    const follow = this.mobile ? 1 : .7;
    this.centerX = worldW / 2 + (state.player.x - worldW / 2) * follow;
    this.centerY = worldH / 2 + (state.player.y - worldH / 2) * follow;
    this.centerY -= this.height * .2 / this.scale * this.introOffset;
    // Reserve the bottom of the arena for the mobile joystick and combat buttons.
    this.originY = this.height * (this.mobile ? .43 : .5);
  }

  project(x, y) {
    const dx = x - this.centerX, dy = y - this.centerY;
    return { x: this.width / 2 + (dx * this.a + dy * this.b) * this.scale,
      y: this.originY + (dx * this.c + dy * this.d) * this.scale };
  }

  unproject(x, y) {
    const dx = (x - this.width / 2) / this.scale, dy = (y - this.originY) / this.scale;
    const det = this.a * this.d - this.b * this.c;
    return { x: this.centerX + (dx * this.d - dy * this.b) / det,
      y: this.centerY + (dy * this.a - dx * this.c) / det };
  }

  movement(x, y) { return cameraMovement(x, y, this); }

  screenAngle(angle) {
    const x = Math.cos(angle), y = Math.sin(angle);
    return Math.atan2(x * this.c + y * this.d, x * this.a + y * this.b);
  }

  animationState() { return { ...this.animator.current, reducedMotion: this.reducedMotion }; }

  sprite(name, x, y, size, options = {}) {
    if (!this.atlas) return;
    const ctx = this.ctx, p = this.project(x, y), s = size * this.scale;
    if (p.x + s < -30 || p.x - s > this.width + 30 || p.y + s < -30 || p.y - s > this.height + 30) return;
    const expanded = EXPANSION[name] !== undefined && this.expansion;
    const sheet = expanded ? this.expansion : this.atlas;
    const index = expanded ? EXPANSION[name] : SPRITES[name] ?? SPRITES.salvage;
    const cw = sheet.width / 4, ch = sheet.height / 4;
    ctx.save();
    ctx.translate(p.x, p.y - (options.grounded ? 0 : options.bob || 0) * this.scale);
    ctx.globalAlpha = options.alpha ?? 1;
    ctx.fillStyle = '#050d0980';
    ctx.beginPath(); ctx.ellipse(0, -2, s * .22, s * .075, 0, 0, TAU); ctx.fill();
    if (options.grounded) ctx.translate(
      ((options.recoilX || 0) * this.a + (options.recoilY || 0) * this.b) * this.scale,
      ((options.recoilX || 0) * this.c + (options.recoilY || 0) * this.d - (options.bob || 0)) * this.scale);
    // Rolling shells spin around their body center; their shadow stays on the ground.
    if (options.centerPivot) ctx.translate(0, -s * .36);
    if (options.rotation) ctx.rotate(options.rotation);
    ctx.scale((options.flip ? -1 : 1) * (options.sx || 1), options.sy || 1);
    if (options.flash) ctx.filter = `brightness(${options.flashStrength || 1.7})`;
    if (options.art && options.sheet) {
      const { rect, origin } = options.art, pixel = options.pixelScale * this.scale;
      ctx.drawImage(options.sheet, ...rect, (rect[0] - origin[0]) * pixel, (rect[1] - origin[1]) * pixel, rect[2] * pixel, rect[3] * pixel);
    } else ctx.drawImage(sheet, (index % 4) * cw, Math.floor(index / 4) * ch, cw, ch, -s / 2, -s * (options.centerPivot ? .5 : .86), s, s);
    ctx.restore();
  }

  floorRing(x, y, radius, color, { alpha = 1, fill = false, progress = 1, lineWidth = 2 } = {}) {
    const ctx = this.ctx, p = this.project(x, y);
    ctx.save(); ctx.translate(p.x, p.y); ctx.transform(this.a * this.scale, this.c * this.scale, this.b * this.scale, this.d * this.scale, 0, 0);
    ctx.globalAlpha = alpha; ctx.lineWidth = lineWidth / this.scale; ctx.strokeStyle = color; ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + TAU * progress); if (fill) ctx.fill(); else ctx.stroke();
    ctx.restore();
  }

  drawTelegraph(mark) {
    const ctx = this.ctx, progress = 1 - Math.max(0, mark.ttl / mark.maxTtl);
    const p = this.project(mark.x, mark.y);
    ctx.save(); ctx.translate(p.x, p.y); ctx.transform(this.a * this.scale, this.c * this.scale, this.b * this.scale, this.d * this.scale, 0, 0);
    ctx.fillStyle = `rgba(237,91,65,${.1 + progress * .18})`; ctx.strokeStyle = '#ffb18c'; ctx.lineWidth = 2 / this.scale;
    if (mark.type === 'line') {
      ctx.rotate(mark.angle); const length = mark.r || 150;
      ctx.fillRect(0, -18, length, 36); ctx.strokeRect(0, -18, length, 36);
      ctx.beginPath(); ctx.moveTo(length - 22, -11); ctx.lineTo(length - 8, 0); ctx.lineTo(length - 22, 11); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(0, 0, mark.r, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.lineWidth = 4 / this.scale; ctx.beginPath(); ctx.arc(0, 0, mark.r * .95, -Math.PI / 2, -Math.PI / 2 + progress * TAU); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(9, 0); ctx.moveTo(0, -9); ctx.lineTo(0, 9); ctx.stroke();
    }
    ctx.restore();
  }

  heroBody(animation, equippedWeapon) {
    const weapon = animation.combatWeapon;
    const direction = animation.combatDirection || getCombatOrientation(weapon, animation.facing ?? 0).direction;
    const directionalKey = direction !== 'side' ? `${weapon}-${direction}` : weapon;
    const key = this.combatSheets?.[directionalKey] ? directionalKey : weapon;
    const combatSheet = ['attack', 'guard', 'parry'].includes(animation.state) && this.combatSheets?.[key];
    if (combatSheet) return {
      sheet: combatSheet, columns: 4, rows: 4, frame: animation.combatFrame,
      art: COMBAT_ART[key].frames[animation.combatFrame], pixelScale: COMBAT_ART[key].pixelScale,
      flip: key !== weapon ? false : animation.flip,
      bakedWeapon: true, source: `combat-${key}`,
    };
    if (!this.animationSheet) return null;
    const side = Math.abs(Math.cos(animation.facing ?? 0)) > .55;
    const swordCarry = equippedWeapon === 'sword' && !side && ['idle', 'walk'].includes(animation.state);
    if (!side && animation.state === 'walk' && this.verticalWalkSheet) {
      const direction = Math.sin(animation.facing) < 0 ? 'back' : 'front';
      const frame = (animation.walkFrame ?? animation.sideWalkFrame ?? 0) + (direction === 'back' ? 8 : 0);
      const registered = VERTICAL_WALK_ART.frames[frame];
      const art = swordCarry ? { ...registered, hand: registered.swordHand, gloveHalf: registered.swordGloveHalf } : registered;
      return { sheet: this.verticalWalkSheet, frame, art,
        pixelScale: VERTICAL_WALK_ART.pixelScale[direction], flip: false, source: `walk-${direction}` };
    }
    const walking = side && animation.state === 'walk' && this.sideWalkSheet;
    const standing = side && animation.state === 'idle' && this.sideIdle;
    const frame = walking ? animation.sideWalkFrame : standing ? 0 : animation.frame;
    const swordGrip = swordCarry && SWORD_BODY_GRIPS[frame];
    return {
      sheet: walking ? this.sideWalkSheet : standing ? this.sideIdle : this.animationSheet,
      columns: standing ? 1 : 4, rows: walking ? 2 : standing ? 1 : 4, frame,
      size: standing ? 84 * 1.22 : 84, anchor: walking ? .95 : standing ? .83 : .86,
      hand: swordGrip ? swordGrip.hand : walking ? WALK_HANDS[frame] : standing ? [.635,.618] : BODY_HANDS[frame],
      gloveHalf: swordGrip ? swordGrip.gloveHalf : walking ? [.045,.050] : standing ? [.026,.034] : frame === 12 ? [.065,.070] : [.055,frame < 4 ? .055 : .060],
      source: walking ? 'side-walk' : standing ? 'side-idle' : 'body',
    };
  }

  drawBody(body, flip, glove = false) {
    const ctx = this.ctx;
    if (body.art) {
      const { rect: [x,y,w,h], origin: [ox,oy] } = body.art, scale = body.pixelScale * this.scale;
      ctx.save();
      if (flip) ctx.scale(-1, 1);
      // Registered poses keep complete silhouettes while boots share a ground origin.
      const [sx,sy,sw,sh] = glove ? [body.art.hand[0]-body.art.gloveHalf[0], body.art.hand[1]-body.art.gloveHalf[1],
        body.art.gloveHalf[0]*2, body.art.gloveHalf[1]*2] : [x,y,w,h];
      ctx.drawImage(body.sheet, sx, sy, sw, sh, (sx-ox)*scale, (sy-oy)*scale + 4*this.scale, sw*scale, sh*scale);
      ctx.restore();
      return;
    }
    const cw = body.sheet.width / body.columns, ch = body.sheet.height / body.rows;
    const sx = body.frame % body.columns * cw, sy = Math.floor(body.frame / body.columns) * ch;
    const size = body.size * this.scale;
    ctx.save();
    if (flip) ctx.scale(-1, 1);
    if (glove) {
      const [u,v] = body.hand, [halfW,halfH] = body.gloveHalf;
      // Repaint the original fingers at their exact body coordinates, above the handle.
      ctx.drawImage(body.sheet, sx + (u-halfW)*cw, sy + (v-halfH)*ch, halfW*2*cw, halfH*2*ch,
        (u-halfW-.5)*size, (v-halfH-body.anchor)*size, halfW*2*size, halfH*2*size);
    } else ctx.drawImage(body.sheet, sx, sy, cw, ch, -size/2, -size*body.anchor, size, size);
    ctx.restore();
  }

  drawHero(player, animation, cosmeticId = null) {
    const ctx = this.ctx, p = this.project(player.x, player.y), scale = this.scale;
    const s = 84 * scale, facing = animation.facing ?? this.screenAngle(player.facing);
    const pose = weaponPose(player.weapon, animation, facing, this.reducedMotion), body = this.heroBody(animation, player.weapon);
    this.canvas.dataset.playerScreenX = p.x.toFixed(1);
    this.canvas.dataset.playerScreenY = p.y.toFixed(1);
    this.canvas.dataset.weaponAngle = pose.angle.toFixed(3);
    this.canvas.dataset.carryMirrored = String(!body?.bakedWeapon && !!pose.flipX);
    this.canvas.dataset.bodyFacing = facing.toFixed(3);
    this.canvas.dataset.walkFrame = String(animation.walkFrame ?? animation.sideWalkFrame ?? 0);
    this.canvas.dataset.combatFrame = animation.combatFrame == null ? '' : String(animation.combatFrame);
    this.canvas.dataset.combatWeapon = animation.combatWeapon || '';
    this.canvas.dataset.combatPhase = animation.phase || '';
    this.canvas.dataset.combatAction = animation.actionId == null ? '' : String(animation.actionId);
    this.canvas.dataset.comboStage = String(animation.comboStage || 0);
    this.canvas.dataset.finisher = String(!!animation.finisher);
    this.canvas.dataset.combatDirection = animation.combatDirection || '';
    this.canvas.dataset.attackWorldFacing = animation.combatWeapon && Number.isFinite(animation.attackWorldFacing) ? animation.attackWorldFacing.toFixed(3) : '';
    this.canvas.dataset.parryReady = String(animation.state === 'parry' && animation.parryReady);
    const dodging = animation.state === 'dodge';
    const color = TIERS[player.weaponTier - 1]?.color || '#e5c581';
    const accent = COSMETICS[cosmeticId];
    if (accent) this.floorRing(player.x, player.y, 21, accent.color, { alpha: .65, lineWidth: 2 });
    if (player.focusTime > 0) this.floorRing(player.x, player.y, 25, '#b8eee7', { alpha: .5, lineWidth: 1.5 });
    ctx.save(); ctx.translate(p.x, p.y);
    ctx.fillStyle = '#03100bc0'; ctx.beginPath(); ctx.ellipse(0, -2, s * .22, s * .08, 0, 0, TAU); ctx.fill();
    if (dodging) {
      const dashAngle = this.screenAngle(Math.atan2(player.dashY, player.dashX));
      ctx.save(); ctx.rotate(dashAngle); ctx.fillStyle = '#b7e8dd35';
      ctx.beginPath(); ctx.ellipse(-20 * scale, -4 * scale, 33 * scale, 8 * scale, 0, 0, TAU); ctx.fill(); ctx.restore();
    }
    ctx.translate((animation.bodyOffset?.x || 0) * scale, (animation.bodyOffset?.y || 0) * scale);
    if (animation.lean) ctx.rotate(animation.lean);
    // Body, grip and glove share every transform, including the dodge lean.
    if (dodging && !this.reducedMotion) ctx.rotate(Math.sin(animation.progress * Math.PI) * .16);
    ctx.globalAlpha = player.invulnerable > 0 ? .82 : 1;
    const behindBody = !body?.bakedWeapon && !['attack','dodge'].includes(animation.state) && Math.sin(facing) < -.55;
    if (behindBody && body) this.drawWeapon(player, animation, pose, color, body);
    if (body) {
      this.canvas.dataset.bodySource = body.source;
      this.drawBody(body, body.flip ?? animation.flip);
    } else {
      const staff = player.weapon === 'staff' && this.expansion;
      const sheet = staff ? this.expansion : this.heroes;
      const cols = staff ? 4 : 3, rows = staff ? 4 : 2;
      const index = staff ? (animation.state === 'attack' ? 12 : 11) : Math.min(2, WEAPON_INDEX[player.weapon]) + (animation.state === 'attack' ? 3 : 0);
      if (sheet) ctx.drawImage(sheet, index % cols * sheet.width / cols, Math.floor(index / cols) * sheet.height / rows, sheet.width / cols, sheet.height / rows, -s / 2, -s * .86, s, s);
    }
    if (!behindBody && body && !body.bakedWeapon) {
      this.drawWeapon(player, animation, pose, color, body);
      if (this.weapons) this.drawBody(body, body.flip ?? animation.flip, true);
    }
    ctx.restore();
    if (animation.state === 'parry') this.drawParryGuard(player, animation);
  }

  drawParryGuard(player, animation) {
    const ctx = this.ctx, p = this.project(player.x, player.y), ready = animation.parryReady;
    const color = ready ? '#b8f2e0' : '#889f9b';
    const facing = Number.isFinite(animation.attackWorldFacing) ? animation.attackWorldFacing
      : player.parryAction?.angle ?? player.facing;
    this.floorRing(player.x, player.y, 23, color, { alpha: ready ? .3 : .15, lineWidth: 1.5 });
    ctx.save(); ctx.translate(p.x, p.y - 26 * this.scale);
    // Project the same committed world cone used by combat, retaining its true
    // boundaries through camera changes instead of squashing a screen-space arc.
    ctx.transform(this.a * this.scale, this.c * this.scale, this.b * this.scale, this.d * this.scale, 0, 0);
    ctx.strokeStyle = color; ctx.globalAlpha = ready ? .95 : .6; ctx.lineCap = 'round';
    ctx.lineWidth = ready ? 3 : 2;
    ctx.beginPath(); ctx.arc(0, 0, 32, facing - PARRY_HALF_ANGLE, facing + PARRY_HALF_ANGLE); ctx.stroke();
    if (ready) {
      ctx.globalAlpha = .45; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, 28, facing - PARRY_HALF_ANGLE, facing + PARRY_HALF_ANGLE); ctx.stroke();
    }
    ctx.restore();
  }

  drawWeapon(player, animation, pose, color, body) {
    if (!this.weapons) return;
    const ctx = this.ctx, scale = this.scale;
    const index = WEAPON_INDEX[player.weapon] || 0, cw = this.weapons.width / 2, ch = this.weapons.height / 2;
    const weaponSize = (player.weapon === 'staff' ? 66 : player.weapon === 'hammer' ? 58 : 49) * scale;
    const [gripU,gripV] = WEAPON_GRIPS[player.weapon] || WEAPON_GRIPS.sword;
    const flip = body.flip ?? animation.flip;
    const handX = (body.art ? (body.art.hand[0] - body.art.origin[0]) * body.pixelScale : (body.hand[0] - .5) * body.size) * (flip ? -1 : 1);
    const handY = body.art ? (body.art.hand[1] - body.art.origin[1]) * body.pixelScale + 4 : (body.hand[1] - body.anchor) * body.size;
    const bow = player.weapon === 'bow';
    ctx.save(); ctx.translate(handX * scale, handY * scale);
    // Rotate around the annotated grip, never around the image bounds or a floating offset.
    ctx.rotate(pose.angle + (bow ? 0 : Math.PI / 2));
    if (pose.flipX) ctx.scale(-1, 1);
    if (animation.state === 'dodge') ctx.scale(.8, .8);
    ctx.drawImage(this.weapons, index % 2 * cw, Math.floor(index / 2) * ch, cw, ch,
      -weaponSize * gripU, -weaponSize * gripV, weaponSize, weaponSize);
    if (pose.glow && !bow) {
      ctx.globalAlpha *= .7; ctx.strokeStyle = color; ctx.lineWidth = 2 * scale;
      ctx.beginPath(); ctx.moveTo(0, -weaponSize * .2); ctx.lineTo(0, -weaponSize * .6); ctx.stroke();
    }
    ctx.restore();
  }

  addObject(kind, value, x = value.x, y = value.y) {
    const index = this.drawList.length;
    const object = this.drawPool[index] || (this.drawPool[index] = {});
    object.kind = kind; object.value = value; object.x = x; object.y = y;
    // Cache projected depth once; sorting never allocates projection objects.
    object.depth = (x - this.centerX) * this.c + (y - this.centerY) * this.d;
    this.drawList.push(object);
  }

  healthBar(entity, size) {
    if (entity.hp >= entity.maxHp || entity.hp <= 0) return;
    const ctx = this.ctx, p = this.project(entity.x, entity.y), width = Math.max(32, size * this.scale * .62);
    const y = p.y - size * this.scale * .8;
    ctx.fillStyle = '#081510'; ctx.fillRect(p.x - width / 2 - 1, y - 1, width + 2, 5);
    ctx.fillStyle = '#e4b578'; ctx.fillRect(p.x - width / 2, y, width * Math.max(0, entity.hp / entity.maxHp), 3);
  }

  drawObject(object, state, animation) {
    const value = object.value, ctx = this.ctx;
    if (object.kind === 'wall') {
      this.sprite(value.name, object.x, object.y + 7, value.size);
    } else if (object.kind === 'exit') {
      this.sprite('exit', value.x, value.y, 154, { alpha: value.active ? 1 : .58 });
    } else if (object.kind === 'pickup') {
      if (value.type === 'loot') this.drawLoot(value);
      else this.sprite(value.type, value.x, value.y, value.type === 'salvage' || value.type === 'heal' ? 34 : 39, { bob: this.reducedMotion ? 0 : Math.sin(this.time * 4 + value.id) * 2 });
    } else if (object.kind === 'prop') {
      const sizes = { crate: 64, tree: 104, ore: 78, berries: 70, rock: 80, crystal: 80 };
      this.sprite(value.type, value.x, value.y, sizes[value.type] || 80, { flash: value.flash > 0, rotation: !this.reducedMotion && value.flash > 0 ? Math.sin(value.flash * 80) * .045 : 0 });
      if (Math.hypot(value.x - state.player.x, value.y - state.player.y) < 105 && value.requiredTier > state.player.weaponTier) {
        const p = this.project(value.x, value.y);
        ctx.font = '600 10px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = '#f2dfb2';
        ctx.fillText(TIERS[value.requiredTier - 1].name.toUpperCase(), p.x, p.y + 9);
      }
    } else if (object.kind === 'structure') {
      this.sprite(value.type, value.x, value.y, value.type === 'forge' ? 110 : 88);
      if (value.type === 'campfire') {
        this.floorRing(value.x, value.y, 30, '#e6a76e', { alpha: .08, fill: true });
        const p = this.project(value.x, value.y);
        const flicker = this.reducedMotion ? 1 : 1 + Math.sin(this.time * 9) * .12;
        ctx.save(); ctx.fillStyle = '#ffc77480'; ctx.beginPath(); ctx.ellipse(p.x, p.y - 25 * this.scale, 8 * this.scale * flicker, 14 * this.scale * flicker, 0, 0, TAU); ctx.fill(); ctx.restore();
      }
    } else if (object.kind === 'enemy' || object.kind === 'boss') {
      const boss = object.kind === 'boss', sleeping = value.state === 'sleeping';
      const pose = this.enemyAnimator?.sample(value, { boss, reducedMotion: this.reducedMotion })
        ?? enemyPose(value, { time: state.time, player: state.player, boss, reducedMotion: this.reducedMotion });
      const curled = value.state === 'curled' || value.state === 'rolling';
      const windup = value.state === 'windup';
      const size = boss ? 148 : value.type === 'shellback' ? 80 : value.type === 'stalker' ? 80 : 68;
      const art = ENEMY_ART[value.type], sheet = this.enemySheets?.[value.type];
      const frame = value.state === 'rolling' ? null : art?.frames[pose.bodyFrame];
      this.sprite(curled ? 'curled' : value.type, value.x, value.y, size, {
        flip: Math.cos(this.screenAngle(pose.worldFacing)) < -.05,
        flash: value.flash > .11, flashStrength: this.reducedMotion ? 1.25 : 1.65,
        alpha: sleeping ? .65 : 1, bob: pose.bob, grounded: true,
        centerPivot: value.state === 'rolling', rotation: pose.rotation,
        sx: pose.sx, sy: pose.sy, recoilX: pose.recoilX, recoilY: pose.recoilY,
        ...(frame && sheet ? { art: frame, sheet, pixelScale: art.pixelScale } : {}),
      });
      if (windup) {
        this.floorRing(value.x, value.y, boss ? 29 : 21, '#f3ab7a', { alpha: .25, lineWidth: 2 });
        this.floorRing(value.x, value.y, boss ? 29 : 21, '#ffd1a3', { alpha: .95, lineWidth: 2.5, progress: pose.progress });
      }
      if (value.flash > 0) this.drawEnemyImpact(value, size);
      if (this.enemyTelemetry) {
        const p = this.project(value.x, value.y), margin = size * this.scale;
        if (p.x + margin >= 0 && p.x - margin <= this.width && p.y + margin >= 0 && p.y - margin <= this.height)
          this.enemyTelemetry.push(`${value.id}:${value.type}:${pose.phase}:${frame && sheet ? pose.bodyFrame : '-'}:${pose.hitStrength > 0 ? 'hit' : ''}`);
      }
      if (boss && !sleeping && value.phase > 1) this.floorRing(value.x, value.y, 33, value.phase === 3 ? '#d6a5fa' : '#f0c277', { alpha: .65 });
      if (boss && sleeping) {
        const p = this.project(value.x, value.y); ctx.font = '600 10px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = '#d0c89e';
        ctx.fillText('WARDEN SLEEPS', p.x, p.y - size * this.scale * .72);
      }
      this.healthBar(value, size);
      if (!boss && value.state === 'staggered') {
        const p = this.project(value.x, value.y), cueScale = Math.max(.85, this.scale);
        ctx.save(); ctx.translate(p.x, p.y - size * this.scale * .8 - 10 * cueScale);
        ctx.fillStyle = '#b9fff2'; ctx.strokeStyle = '#061b18'; ctx.lineWidth = 2 * cueScale;
        for (let i = -1; i <= 1; i++) {
          ctx.beginPath(); ctx.arc(i * 7 * cueScale, 0, 2.2 * cueScale, 0, TAU); ctx.stroke(); ctx.fill();
        }
        ctx.restore();
      }
    } else if (object.kind === 'hero') this.drawHero(value, animation, state.profile?.activeCosmetic);
  }

  drawLoot(pickup) {
    const ctx = this.ctx, p = this.project(pickup.x, pickup.y), scale = this.scale;
    const items = pickup.loot.items, rarity = items.find(item => item.rarity)?.rarity;
    const color = ({ mythic: '#e0acfa', rare: '#96cefa', enchanted: '#a9dca1' })[rarity] || '#edcc8a';
    const bob = this.reducedMotion ? 0 : Math.sin(this.time * 4 + pickup.id) * 2;
    ctx.save(); ctx.translate(p.x, p.y - bob); ctx.scale(scale, scale);
    ctx.fillStyle = '#091811cc'; ctx.beginPath(); ctx.ellipse(0, 0, 13, 5, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#725637'; ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-5, -19); ctx.lineTo(5, -19); ctx.lineTo(10, -7); ctx.lineTo(7, -2); ctx.lineTo(-7, -2); ctx.lineTo(-10, -7); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-6, -16); ctx.lineTo(6, -16); ctx.stroke();
    if (items.some(item => item.kind === 'power')) {
      ctx.fillStyle = '#d4edf3'; ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(3, -9); ctx.lineTo(0, -5); ctx.lineTo(-3, -9); ctx.closePath(); ctx.fill();
    }
    if (items.length) { ctx.font = '600 10px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = color; ctx.fillText(`Lv${items[0].level}`, 0, -25); }
    ctx.restore();
  }

  drawEnemyImpact(value, size) {
    if (!Number.isFinite(value.hitAngle) || !['damage', 'shell'].includes(value.hitKind)) return;
    const ctx = this.ctx, p = this.project(value.x, value.y);
    const progress = Math.max(0, Math.min(1, 1 - value.flash / .16));
    const reach = (this.reducedMotion ? 8 : 6 + progress * 12) * this.scale;
    ctx.save(); ctx.translate(p.x, p.y - size * .45 * this.scale); ctx.rotate(this.screenAngle(value.hitAngle));
    ctx.globalAlpha = (1 - progress) * .85; ctx.strokeStyle = value.hitKind === 'shell' ? '#e9d18d' : '#fff0bc';
    ctx.lineCap = 'round'; ctx.lineWidth = 2 * this.scale; ctx.beginPath();
    for (let i = -1; i <= 1; i++) {
      ctx.moveTo(-5 * this.scale, i * 3 * this.scale);
      ctx.lineTo(-5 * this.scale - reach, i * (this.reducedMotion ? 6 : 5 + progress * 5) * this.scale);
    }
    ctx.stroke(); ctx.restore();
  }

  drawProjectile(projectile, player) {
    const ctx = this.ctx, p = this.project(projectile.x, projectile.y), tail = this.project(projectile.x - projectile.vx * .04, projectile.y - projectile.vy * .04);
    const enemy = projectile.owner === 'enemy';
    const lift = (Number.isFinite(projectile.lift) ? projectile.lift : 12) * this.scale;
    const color = projectile.color || (enemy ? projectile.kind === 'star' ? '#e7a2ed' : '#ffab7c' : TIERS[(projectile.tier || player.weaponTier) - 1].color);
    ctx.save(); ctx.lineCap = 'round'; ctx.strokeStyle = color; ctx.lineWidth = (projectile.kind === 'orb' || projectile.kind === 'fire' ? 5 : 2.5) * this.scale;
    ctx.beginPath(); ctx.moveTo(tail.x, tail.y - lift); ctx.lineTo(p.x, p.y - lift); ctx.stroke();
    if (projectile.kind !== 'arrow') {
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(p.x, p.y - lift, (enemy ? 5 : 4) * this.scale, 0, TAU); ctx.fill();
      ctx.globalAlpha = .2; ctx.beginPath(); ctx.arc(p.x, p.y - lift, 9 * this.scale, 0, TAU); ctx.fill();
    } else {
      const angle = Math.atan2(p.y - tail.y, p.x - tail.x);
      ctx.translate(p.x, p.y - lift); ctx.rotate(angle);
      ctx.beginPath(); ctx.moveTo(-6 * this.scale, -3 * this.scale); ctx.lineTo(1, 0); ctx.lineTo(-6 * this.scale, 3 * this.scale); ctx.stroke();
    }
    ctx.restore();
  }

  drawEffect(effect) {
    const ctx = this.ctx, p = this.project(effect.x, effect.y), life = Math.max(0, effect.ttl / effect.maxTtl), progress = 1 - life;
    if (effect.type === 'parry') {
      const color = '#b9fff2', radius = effect.r * (this.reducedMotion ? .65 : .35 + progress * .65);
      this.floorRing(effect.x, effect.y, radius, color, { alpha: life * .85, lineWidth: 3 });
      ctx.save(); ctx.translate(p.x, p.y - 26 * this.scale); ctx.rotate(this.screenAngle(effect.angle ?? 0));
      ctx.strokeStyle = color; ctx.globalAlpha = life; ctx.lineWidth = 2.5 * this.scale; ctx.lineCap = 'round';
      const reach = (this.reducedMotion ? 25 : 17 + progress * 17) * this.scale;
      ctx.beginPath();
      for (let i = -2; i <= 2; i++) {
        const angle = i * .35;
        ctx.moveTo(Math.cos(angle) * 10 * this.scale, Math.sin(angle) * 10 * this.scale);
        ctx.lineTo(Math.cos(angle) * reach, Math.sin(angle) * reach);
      }
      ctx.stroke(); ctx.restore();
      return;
    }
    const color = effect.type === 'blocked' ? '#bec8c0' : effect.type === 'heal' ? '#b2e9b0' : effect.type === 'focus' ? '#a4f1dc' : TIERS[(effect.tier || 1) - 1]?.color || '#f6dcaa';
    const ranged = effect.weapon === 'bow' || effect.weapon === 'staff';
    const stage = effect.comboStage || (effect.type === 'combo' ? 3 : 1);
    if (effect.type === 'ability' || effect.type === 'combo' || effect.type === 'focus') {
      const radius = effect.r * (.3 + progress * .7);
      this.floorRing(effect.x, effect.y, radius, color, { alpha: life * .75, lineWidth: effect.type === 'ability' ? 4 * life : 2 });
      if (effect.type === 'ability' && !this.reducedMotion) this.floorRing(effect.x, effect.y, radius * .8, color, { alpha: life * .3 });
    }
    ctx.save(); ctx.translate(p.x, p.y - 14 * this.scale); ctx.globalAlpha = life; ctx.strokeStyle = color; ctx.fillStyle = color;
    if (effect.type === 'slash' || effect.type === 'combo' && !ranged) {
      const angle = this.screenAngle(effect.angle);
      ctx.rotate(angle); ctx.scale(1, .7); ctx.lineCap = 'round';
      ctx.lineWidth = (stage === 3 ? 8 : stage === 2 ? 6.25 : 5) * life * this.scale;
      ctx.beginPath(); ctx.arc(0, 0, effect.r * this.scale * (.8 + progress * .3), -.95 + progress * .3, .95 + progress * .3); ctx.stroke();
      ctx.globalAlpha *= .4; ctx.lineWidth = 2 * this.scale;
      ctx.beginPath(); ctx.arc(0, 0, effect.r * this.scale * .78, -.8, .8); ctx.stroke();
    } else {
      const count = this.mobile ? 6 : 9;
      for (let i = 0; i < count; i++) {
        const angle = i / count * TAU + (effect.id || 0), radius = progress * effect.r * this.scale;
        const size = (2 * life + 1) * this.scale * (stage === 3 ? 1.3 : stage === 2 ? 1.12 : 1);
        ctx.fillRect(Math.cos(angle) * radius, Math.sin(angle) * radius * .6 - progress * 6 * this.scale, size, size);
      }
    }
    ctx.restore();
  }

  render(state, dt) {
    this.time += dt;
    this.introOffset += ((state.status === 'ready' ? 1 : 0) - this.introOffset) * Math.min(1, dt * 3);
    this.angle += (this.targetAngle - this.angle) * Math.min(1, dt * (this.reducedMotion ? 100 : 7));
    this.transform(state);
    this.enemyAnimator ??= new EnemyAnimator();
    this.enemyAnimator.beginFrame(state);
    this.enemyTelemetry ??= [];
    this.enemyTelemetry.length = 0;
    const ctx = this.ctx, player = state.player;
    const duration = (WEAPONS[player.weapon]?.cooldown || .32) * Math.max(.65, 1 - (player.weaponTier - 1) * .055 - (player.bonuses?.attackSpeed || 0));
    const animation = this.animator.update(player, dt, { screenFacing: this.screenAngle(player.facing), projectFacing: angle => this.screenAngle(angle), attackDuration: duration, reducedMotion: this.reducedMotion });
    const dataset = this.canvas.dataset;
    if (dataset.animationState !== animation.state) dataset.animationState = animation.state;
    if (dataset.animationFrame !== String(animation.frame)) dataset.animationFrame = String(animation.frame);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = BIOME_COLORS[state.levelIndex] || BIOME_COLORS[0]; ctx.fillRect(0, 0, this.width, this.height);
    if (!this.ground || !this.atlas) return;
    const worldW = state.map.cols * state.map.tileSize, worldH = state.map.rows * state.map.tileSize;
    ctx.save(); ctx.translate(this.width / 2, this.originY);
    ctx.transform(this.a * this.scale, this.c * this.scale, this.b * this.scale, this.d * this.scale, 0, 0); ctx.translate(-this.centerX, -this.centerY);
    if (state.levelIndex && this.terrains) {
      const index = state.levelIndex - 1, cw = this.terrains.width / 2, ch = this.terrains.height / 2;
      ctx.drawImage(this.terrains, index % 2 * cw, Math.floor(index / 2) * ch, cw, ch, -80, -60, worldW + 160, worldH + 120);
    } else ctx.drawImage(this.ground, -80, -60, worldW + 160, worldH + 120);
    ctx.restore();
    const exit = this.project(state.exit.x, state.exit.y);
    this.floorRing(state.exit.x, state.exit.y, 44, state.exit.active ? '#eed391' : '#90a78b', { alpha: state.exit.active ? .8 : .25 });
    for (const mark of state.telegraphs || []) this.drawTelegraph(mark);
    for (const structure of state.structures || []) if (structure.type === 'campfire' && Math.hypot(player.x - structure.x, player.y - structure.y) < 110) this.floorRing(structure.x, structure.y, 100, '#eac18b', { alpha: .12, lineWidth: 1 });
    if (this.mapCache !== state.map) {
      this.mapCache = state.map; this.wallCache = [];
      for (let y = 0; y < state.map.rows; y++) for (let x = 0; x < state.map.cols; x++) {
        if (state.map.tiles[y * state.map.cols + x]) this.wallCache.push({ x: (x + .5) * state.map.tileSize, y: (y + .5) * state.map.tileSize, name: (x * 7 + y) % 9 === 0 ? 'pillar' : 'tree', size: 110 + ((x + y) % 3) * 12 });
      }
    }
    this.drawList.length = 0;
    for (const wall of this.wallCache) this.addObject('wall', wall);
    this.addObject('exit', state.exit);
    for (const value of state.pickups) this.addObject('pickup', value);
    for (const value of state.destructibles) this.addObject('prop', value);
    for (const value of state.structures || []) this.addObject('structure', value);
    for (const value of state.enemies) this.addObject('enemy', value);
    if (state.boss && state.boss.hp > 0) this.addObject('boss', state.boss);
    this.addObject('hero', player);
    this.drawList.sort((a, b) => a.depth - b.depth);
    for (const object of this.drawList) this.drawObject(object, state, animation);
    const enemyPoses = this.enemyTelemetry.join('|');
    if (dataset.enemyPoses !== enemyPoses) dataset.enemyPoses = enemyPoses;
    for (const projectile of state.projectiles) this.drawProjectile(projectile, player);
    for (const effect of state.effects) this.drawEffect(effect);
    if (!this.shade) {
      this.shade = ctx.createLinearGradient(0, 0, 0, this.height);
      this.shade.addColorStop(0, '#07150ec0'); this.shade.addColorStop(.18, '#07150e00');
      this.shade.addColorStop(.8, '#07150e00'); this.shade.addColorStop(1, '#07150e99');
    }
    ctx.fillStyle = this.shade; ctx.fillRect(0, 0, this.width, this.height);
    if (state.exit.active) {
      ctx.font = '600 11px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = '#f3d390';
      ctx.fillText(this.mobile ? 'EXTRACT' : 'EXTRACT [E]', exit.x, exit.y + 22 * this.scale);
      if (exit.x < 55 || exit.x > this.width - 55 || exit.y < 100 || exit.y > this.height - 100) {
        const x = Math.max(55, Math.min(this.width - 55, exit.x));
        const y = Math.max(110, Math.min(this.height - (this.mobile ? 145 : 65), exit.y));
        ctx.fillStyle = '#0b1c16ee'; ctx.fillRect(x - 43, y - 19, 86, 38);
        ctx.strokeStyle = '#d8b66d'; ctx.strokeRect(x - 43, y - 19, 86, 38);
        ctx.fillStyle = '#f3d390'; ctx.fillText('WAYGATE', x, y - 2);
        ctx.save(); ctx.translate(x, y + 9); ctx.rotate(Math.atan2(exit.y - this.originY, exit.x - this.width / 2));
        ctx.beginPath(); ctx.moveTo(-7, -3); ctx.lineTo(7, 0); ctx.lineTo(-7, 3); ctx.fill(); ctx.restore();
      }
    }
  }
}
