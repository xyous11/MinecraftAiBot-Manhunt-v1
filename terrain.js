'use strict';

const C = require('./config');

function climbSeparation(bot, target) {
  if (!bot?.entity || !target) return { horizontal: Infinity, dy: Infinity };
  const bp = bot.entity.position;
  const tp = target.position;
  return {
    horizontal: Math.hypot(tp.x - bp.x, tp.z - bp.z),
    dy: tp.y - bp.y,
  };
}

function climbDone(sep) {
  return sep.horizontal <= C.climbDoneThreshold && sep.dy <= C.climbDoneThreshold;
}

module.exports = { climbSeparation, climbDone };
