'use strict';

const C = Object.freeze({
  host    : 'localhost',
  port    : 50000,
  version : '1.20.1',
  auth    : 'offline',
  username: 'Hunter_Bot',
  targetName: 'mr_xyous',

  goalMoveThreshold : 0.6,
  repathFastMs      : 50,
  repathNormalMs    : 100,
  stuckMs           : 1200,
  recoveryMs        : 500,
  spiralStepMs      : 2200,

  meleeRange        : 3.2,
  bowRange          : 6,
  attackCooldownMs  : 620,
  critPeriodMs      : 1200,
  critHoldMs        : 110,

  followDist        : 1,
  maxDropDown       : 6,
  canDig            : true,
  predictionTicks   : 5,

  pillarHeightThreshold : 2.5,
  climbDoneThreshold    : 1.5,
  terrainCooldownMs     : 700,
  scavengeMaxDistance   : 12,
  scavengeBatch         : 32,
  scavengeReach         : 4.35,
  scavengeMinDistance   : 1.25,

  directRangeH      : 16,
  directRangeV      : 3.5,
  directChaseMaxDist: 52,
  simpleChaseRange  : 36,
  pathfinderMinDist : 9,

  pillarCenterTol   : 0.14,
  pillarAlignMaxTicks: 4,
  pillarLandMaxTicks : 5,
  barrierHorizontal : 6,
  barrierNoPathMs   : 1000,

  strafeSwitchTicks : 10,
  chaseJumpCooldownMs: 260,
  directJumpHeight  : 1.35,

  clutchScanDepth    : 6,
  clutchFallDistance : 4.2,
  clutchMinVelocityY : -0.45,

  eatBelowFood : 16,
  spiralStepBlocks : 20,
  spiralSteps      : 10,

  swimDurationMs   : 5000,
  jumpCooldownTicks: 8,
  watchdogMs       : 50,
  terrainCooldownMs: 2500,

  reconnectBaseMs : 10_000,
  reconnectMaxMs  : 300_000,
  reconnectMult   : 2,
});

module.exports = C;
