'use strict';
const {Movements, goals} = require('mineflayer-pathfinder');
const mcData = require('minecraft-data');
const Vec3 = require('vec3');
const C = require('./config');
const {SCAFFOLD_NAMES} = require('./inventory');
const HAZARD_NAMES = ['lava', 'flowing_lava', 'fire', 'magma_block', 'cactus', 'wither_rose'];
const DIG_SKIP = new Set(['air', 'cave_air', 'void_air', 'water', 'flowing_water', 'lava', 'flowing_lava', 'bedrock']);
let _movementsCache = null;
let _movementsBotId = null;
function buildMovements(bot, opts = {}) {
  const aggressive = !!opts.aggressive;
  const key = `${bot.entity?.id}:${aggressive}`;
  if (_movementsCache && _movementsBotId === key) return _movementsCache;
  const mcD = mcData(bot.version);
  const mv = new Movements(bot);
  mv.canDig = aggressive ? C.canDig : false;
  mv.allow1by1towers = aggressive;
  mv.allowFreeMotion = true;
  mv.allowParkour = true;
  mv.allowSprinting = true;
  mv.maxDropDown = C.maxDropDown;
  const scaffoldSet = mv.scafoldingBlocks instanceof Set ? mv.scafoldingBlocks : mv.scaffoldingBlocks instanceof Set ? mv.scaffoldingBlocks : null;
  if (scaffoldSet && aggressive) {
    scaffoldSet.clear();
    for (const name of SCAFFOLD_NAMES) {
      const b = bot.registry?.blocksByName?.[name];
      if (b) scaffoldSet.add(b.id);
    }
  }
  for (const name of HAZARD_NAMES) {
    const b = mcD.blocksByName[name];
    if (b) mv.blocksToAvoid.add(b.id);
  }
  _movementsCache = mv;
  _movementsBotId = key;
  return mv;
}
function invalidateMovementsCache() {
  _movementsCache = null;
  _movementsBotId = null;
}
function getMetrics(bot, entity) {
  if (!bot?.entity || !entity?.position) {
    return {
      distance: Infinity,
      horizontal: Infinity,
      dy: 0,
      absDy: Infinity
    };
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
    absDy: Math.abs(dy)
  };
}
function canSeeEntity(bot, entity) {
  if (!bot || !entity) return false;
  try {
    return bot.canSeeEntity(entity);
  } catch (_) {
    return false;
  }
}
function isLocalServer() {
  return ['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(String(C.host).toLowerCase());
}
function predictPos(target, velocity) {
  if (!target?.position) return null;
  const p = target.position;
  if (!velocity) return p.clone();
  return p.offset(velocity.x * C.predictionTicks * 0.05, velocity.y * C.predictionTicks * 0.05, velocity.z * C.predictionTicks * 0.05);
}
function preferDirectChase(bot, entity) {
  if (!bot?.entity || !entity) return false;
  const m = getMetrics(bot, entity);
  if (m.distance > C.directChaseMaxDist) return false;
  if (m.absDy > C.directRangeV + 2) return false;
  if (canSeeEntity(bot, entity)) return true;
  if (m.horizontal <= C.directRangeH && m.absDy <= C.directRangeV) return true;
  if (isLocalServer() && m.horizontal <= C.simpleChaseRange) return true;
  return m.distance <= C.meleeRange + 6;
}
function preferDirectCombat(bot, entity) {
  return preferDirectChase(bot, entity);
}
function needsPathfinder(bot, entity, lastNoPathAt) {
  if (!bot?.entity || !entity) return false;
  const m = getMetrics(bot, entity);
  if (preferDirectChase(bot, entity)) return false;
  if (m.dy >= C.pillarHeightThreshold && m.horizontal <= C.barrierHorizontal) return false;
  if (Date.now() - lastNoPathAt < 350) return true;
  return m.distance >= C.pathfinderMinDist || !canSeeEntity(bot, entity);
}
function setChaseGoal(bot, pos, range = C.followDist) {
  try {
    bot.pathfinder.setMovements(buildMovements(bot, {
      aggressive: true
    }));
    bot.pathfinder.setGoal(new goals.GoalNear(pos.x, pos.y, pos.z, range), true);
  } catch (_) {}
}
function clearPath(bot) {
  try {
    bot.pathfinder.setGoal(null);
  } catch (_) {}
}
function isSolidBlock(block) {
  return !!block && !DIG_SKIP.has(block.name) && block.boundingBox !== 'empty';
}
function registryBlockIds(bot, names) {
  if (!bot?.registry?.blocksByName) return [];
  return names.map(n => bot.registry.blocksByName[n]).filter(b => b && Number.isInteger(b.id)).map(b => b.id);
}
function buildSpiralWaypoints(origin, stepBlocks = C.spiralStepBlocks, count = C.spiralSteps) {
  const pts = [];
  let x = 0, z = 0, dx = 1, dz = 0, seg = 1, segCount = 0, turns = 0;
  for (let i = 0; i < count; i++) {
    x += dx * stepBlocks;
    z += dz * stepBlocks;
    pts.push(origin.offset(x, 0, z));
    segCount++;
    if (segCount === seg) {
      segCount = 0;
      [dx, dz] = [-dz, dx];
      if (++turns % 2 === 0) seg++;
    }
  }
  return pts;
}
module.exports = {
  Vec3,
  buildMovements,
  invalidateMovementsCache,
  getMetrics,
  canSeeEntity,
  predictPos,
  preferDirectChase,
  preferDirectCombat,
  needsPathfinder,
  setChaseGoal,
  clearPath,
  isSolidBlock,
  registryBlockIds,
  buildSpiralWaypoints,
  DIG_SKIP
};
