'use strict';

const Vec3 = require('vec3');
const { getMetrics, canSeeEntity, isSolidBlock, preferDirectCombat } = require('./navigation');
const C = require('./config');

const PLANS = Object.freeze({
  NONE       : 'NONE',
  JUMP       : 'JUMP',
  SWIM       : 'SWIM',
  DOOR       : 'DOOR',
  PILLAR     : 'PILLAR',
  BRIDGE     : 'BRIDGE',
  STAIR      : 'STAIR',
  INTERCEPT  : 'INTERCEPT',
  RECOVER    : 'RECOVER',
});

function scanTerrain(bot, target) {
  if (!bot?.world || !target) return { type: 'clear', waterBlocks: 0, gapStart: null, doorPos: null };

  const bp = bot.entity.position;
  const tp = target.position;
  const dx = tp.x - bp.x;
  const dz = tp.z - bp.z;
  const horiz = Math.hypot(dx, dz);
  if (horiz < 0.5) return { type: 'clear', waterBlocks: 0, gapStart: null, doorPos: null };

  const steps = Math.min(Math.ceil(horiz), 24);
  let waterBlocks = 0;
  let airGapStart = null;
  let doorPos = null;

  for (let i = 1; i <= steps; i++) {
    const frac = i / steps;
    const x = Math.floor(bp.x + dx * frac);
    const y = Math.floor(bp.y + (tp.y - bp.y) * frac);
    const z = Math.floor(bp.z + dz * frac);

    const floor  = bot.blockAt(new Vec3(x, y - 1, z));
    const feet   = bot.blockAt(new Vec3(x, y,     z));
    const head   = bot.blockAt(new Vec3(x, y + 1, z));

    if (feet && (feet.name === 'water' || feet.name === 'flowing_water')) {
      waterBlocks++;
    }

    if (feet && feet.name.endsWith('_door') && !doorPos) {
      doorPos = feet.position.clone();
    }

    if (!isSolidBlock(floor) && !waterBlocks && !airGapStart) {
      airGapStart = new Vec3(x, y, z);
    }
  }

  if (waterBlocks >= 2)   return { type: 'water', waterBlocks, gapStart: null, doorPos };
  if (doorPos)            return { type: 'door',  waterBlocks: 0, gapStart: null, doorPos };
  if (airGapStart)        return { type: 'gap',   waterBlocks: 0, gapStart: airGapStart, doorPos };
  return                         { type: 'clear', waterBlocks: 0, gapStart: null, doorPos };
}

function computeInterceptPoint(bot, target, velocity) {
  if (!bot || !target || !velocity) return null;

  const speed = Math.hypot(velocity.x, velocity.z);
  if (speed < 0.05) return null;

  const bp = bot.entity.position;
  const tp = target.position;

  const candidates = [1, 1.5, 2, 2.5, 3].map(t => ({
    t,
    pos: new Vec3(
      tp.x + velocity.x * t * 20,
      tp.y + velocity.y * t * 20,
      tp.z + velocity.z * t * 20,
    ),
  }));

  let best = null;
  let bestScore = Infinity;

  for (const { t, pos } of candidates) {
    const botDist  = bp.distanceTo(pos);
    const targDist = tp.distanceTo(pos);
    const botTimeS = botDist / 5.0;
    const advantage = t - botTimeS;

    if (advantage > 0.2 && botDist < bestScore) {
      bestScore = botDist;
      best = pos;
    }
  }

  return best;
}

function evaluatePlan(bot, target, ctx = {}) {
  if (!bot || !target) return PLANS.NONE;

  const m        = getMetrics(bot, target);
  const velocity = ctx.velocity || null;
  const lastNoPathAt = ctx.lastNoPathAt || 0;

  if (m.distance <= C.meleeRange + 1.5) return PLANS.NONE;

  const terrain = scanTerrain(bot, target);

  if (terrain.type === 'water')  return PLANS.SWIM;
  if (terrain.type === 'door')   return PLANS.DOOR;
  if (terrain.type === 'gap' && m.horizontal <= 5) return PLANS.BRIDGE;

  if (m.dy >= C.pillarHeightThreshold) {
    if (m.dy <= 2.5 && m.horizontal <= 4) return PLANS.JUMP;
    return PLANS.PILLAR;
  }

  if (m.dy <= -3 && m.horizontal <= 6)  return PLANS.STAIR;
  if (m.dy > 1.0 && m.dy < C.pillarHeightThreshold && m.horizontal <= 4) return PLANS.JUMP;

  if (velocity && m.distance > C.meleeRange + 4) {
    const intercept = computeInterceptPoint(bot, target, velocity);
    if (intercept) {
      const directDist    = bot.entity.position.distanceTo(target.position);
      const interceptDist = bot.entity.position.distanceTo(intercept);
      if (interceptDist < directDist * 0.85) return PLANS.INTERCEPT;
    }
  }

  const recentNoPath = (Date.now() - lastNoPathAt) <= C.barrierNoPathMs;
  if (recentNoPath && m.dy >= C.pillarHeightThreshold) return PLANS.PILLAR;
  if (recentNoPath && terrain.type === 'gap')          return PLANS.BRIDGE;

  return PLANS.NONE;
}

module.exports = { PLANS, evaluatePlan, computeInterceptPoint, scanTerrain };
