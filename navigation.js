'use strict';

const { Movements, goals } = require('mineflayer-pathfinder');
const mcData = require('minecraft-data');
const Vec3 = require('vec3');
const C = require('./config');
const { SCAFFOLD_NAMES } = require('./inventory');

const HAZARD_NAMES = [
  'lava', 'flowing_lava', 'fire', 'magma_block', 'cactus', 'wither_rose',
];

const DIG_SKIP = new Set([
  'air', 'cave_air', 'void_air',
  'water', 'flowing_water',
  'lava', 'flowing_lava',
  'bedrock',
]);

let _movementsCache = null;
let _cacheKey = null;

/* ─────────────────────────────────────────────
   FIXED MOVEMENTS (SAFE SWIM + NO FREEZE)
───────────────────────────────────────────── */
class SafeMovements extends Movements {

  getMoveDown(node, neighbors) {
    const block = this.getBlock(node, 0, -1, 0);
    if (!block) return;

    const cost = 1 + this.safeOrBreak(block, []);
    if (cost > 100) return;

    const Move = require('mineflayer-pathfinder/lib/move');

    const land = this.getLandingBlock(node, { x: 0, z: 0 });
    if (!land) return;

    neighbors.push(
      new Move(
        land.position.x,
        land.position.y,
        land.position.z,
        node.remainingBlocks,
        cost,
        []
      )
    );
  }

  getMoveUp(node, neighbors) {
    const blockAbove = this.getBlock(node, 0, 1, 0);
    if (!blockAbove) return;

    let cost = 1 + this.safeOrBreak(blockAbove, []);
    if (cost > 120) return;

    const Move = require('mineflayer-pathfinder/lib/move');

    neighbors.push(
      new Move(
        node.x,
        node.y + 1,
        node.z,
        node.remainingBlocks,
        cost,
        []
      )
    );
  }

  getMoveParkourForward(node, dir, neighbors) {
    const blockFront = this.getBlock(node, dir.x, -1, dir.z);
    if (!blockFront) return;

    if (!blockFront.safe) return;

    const cost = Math.SQRT2;

    const Move = require('mineflayer-pathfinder/lib/move');

    neighbors.push(
      new Move(
        node.x + dir.x,
        node.y,
        node.z + dir.z,
        node.remainingBlocks,
        cost,
        []
      )
    );
  }
}

/* ─────────────────────────────────────────────
   BUILD MOVEMENTS (FIXED CACHE + STABILITY)
───────────────────────────────────────────── */
function buildMovements(bot, opts = {}) {
  const aggressive = !!opts.aggressive;

  // ✅ FIX: stable cache key (NOT entity.id)
  const key = `${bot.username || 'bot'}:${bot.version}:${aggressive}`;

  if (_movementsCache && _cacheKey === key) {
    return _movementsCache;
  }

  const mcD = mcData(bot.version);

  const mv = new SafeMovements(bot);

  mv.canDig = aggressive ? C.canDig : false;
  mv.allow1by1towers = aggressive;
  mv.allowParkour = true;
  mv.allowSprinting = true;
  mv.allowFreeMotion = true;

  mv.maxDropDown = C.maxDropDown ?? 3;

  mv.digCost = 2;
  mv.placeCost = 3;
  mv.liquidCost = 1;

  mv.infiniteLiquidDropdownDistance = true;

  // ❌ FIX: prevent crash if Set doesn't exist
  if (mv.blocksToAvoid) {
    for (const name of HAZARD_NAMES) {
      const b = mcD.blocksByName[name];
      if (b) mv.blocksToAvoid.add(b.id);
    }
  }

  // scaffold safety
  if (aggressive && mv.scaffoldingBlocks instanceof Set) {
    mv.scaffoldingBlocks.clear();

    for (const name of SCAFFOLD_NAMES) {
      const b = bot.registry?.blocksByName?.[name];
      if (b) mv.scaffoldingBlocks.add(b.id);
    }
  }

  _movementsCache = mv;
  _cacheKey = key;

  return mv;
}

function invalidateMovementsCache() {
  _movementsCache = null;
  _cacheKey = null;
}

/* ─────────────────────────────────────────────
   METRICS
───────────────────────────────────────────── */
function getMetrics(bot, entity) {
  if (!bot?.entity || !entity?.position) {
    return { distance: Infinity, horizontal: Infinity, dy: 0, absDy: Infinity };
  }

  const bp = bot.entity.position;
  const tp = entity.position;

  const dx = tp.x - bp.x;
  const dz = tp.z - bp.z;
  const dy = tp.y - bp.y;

  return {
    distance: bp.distanceTo(tp),
    horizontal: Math.hypot(dx, dz),
    dy,
    absDy: Math.abs(dy),
  };
}

function canSeeEntity(bot, entity) {
  if (!bot || !entity) return false;
  try {
    return bot.canSeeEntity(entity);
  } catch {
    return false;
  }
}

/* ─────────────────────────────────────────────
   DIRECT CHASE (FIXED STABILITY)
───────────────────────────────────────────── */
function preferDirectChase(bot, entity) {
  if (!bot?.entity || !entity) return false;

  const m = getMetrics(bot, entity);

  if (m.distance > (C.directChaseMaxDist ?? 12)) return false;
  if (m.absDy > (C.directRangeV ?? 3)) return false;

  if (canSeeEntity(bot, entity)) return true;

  return m.distance <= (C.meleeRange ?? 3) + 5;
}

function preferDirectCombat(bot, entity) {
  return preferDirectChase(bot, entity);
}

/* ─────────────────────────────────────────────
   PATH HELPERS (FIXED NO FREEZE)
───────────────────────────────────────────── */
function setChaseGoal(bot, pos, range = C.followDist ?? 2) {
  try {
    bot.pathfinder.setMovements(buildMovements(bot, { aggressive: true }));
    bot.pathfinder.setGoal(
      new goals.GoalNear(pos.x, pos.y, pos.z, range),
      true
    );
  } catch (_) {}
}

function clearPath(bot) {
  try {
    bot.pathfinder.stop?.();
    bot.pathfinder.setGoal(null);
  } catch (_) {}
}

function isSolidBlock(block) {
  return !!block && !DIG_SKIP.has(block.name);
}

/* ─────────────────────────────────────────────
   EXPORTS
───────────────────────────────────────────── */
module.exports = {
  Vec3,
  buildMovements,
  invalidateMovementsCache,
  getMetrics,
  canSeeEntity,
  preferDirectChase,
  preferDirectCombat,
  setChaseGoal,
  clearPath,
  isSolidBlock,
  DIG_SKIP,
};