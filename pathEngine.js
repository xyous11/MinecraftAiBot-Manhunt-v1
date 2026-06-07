'use strict';

const { Movements, goals } = require('mineflayer-pathfinder');
const mcData = require('minecraft-data');
const C = require('./config');
const { SCAFFOLD_NAMES } = require('./inventory');

const HAZARDS = [
  'lava', 'flowing_lava', 'fire', 'magma_block', 'cactus', 'wither_rose',
];

class PathEngine {
  constructor(getBot) {
    this._getBot = getBot;

    this._movements = null;
    this._lastGoalPos = null;

    this._lastGoalAt = 0;
    this._lastNoPathAt = 0;

    this._failedKey = '';
    this._lastTargetKey = '';

    this._repathCooldown = 0;
  }

  get bot() { return this._getBot(); }
  get lastNoPathAt() { return this._lastNoPathAt; }

  movements() {
    const bot = this.bot;
    if (!bot) return null;
    if (this._movements) return this._movements;

    const mcD = mcData(bot.version);
    const mv = new Movements(bot);

    mv.canDig = C.canDig;
    mv.allow1by1towers = true;
    mv.allowParkour = true;
    mv.allowSprinting = true;
    mv.maxDropDown = C.maxDropDown;

    const scaffoldSet =
      mv.scafoldingBlocks instanceof Set ? mv.scafoldingBlocks :
      mv.scaffoldingBlocks instanceof Set ? mv.scaffoldingBlocks : null;

    if (scaffoldSet) {
      scaffoldSet.clear?.();
      for (const name of SCAFFOLD_NAMES) {
        const b = bot.registry?.blocksByName?.[name];
        if (b) scaffoldSet.add(b.id);
      }
    }

    for (const name of HAZARDS) {
      const b = mcD.blocksByName[name];
      if (b) mv.blocksToAvoid.add(b.id);
    }

    mv.digCost = 2;
    mv.placeCost = 3;

    this._movements = mv;
    return mv;
  }

  clearGoal() {
    const bot = this.bot;
    if (!bot) return;

    try { bot.pathfinder.setGoal(null); } catch (_) {}

    this._lastGoalPos = null;
    this._lastGoalAt = 0;
  }

  onNoPath() {
    this._lastNoPathAt = Date.now();
    this._repathCooldown = Date.now() + 800;
  }

  forceRepath(reason) {
    this._failedKey = 'forced';
    this._lastGoalPos = null;
    this._lastGoalAt = 0;
    this._repathCooldown = Date.now() + 600;
  }

  tick(targetPos) {
    const bot = this.bot;
    if (!bot?.entity || !targetPos) return;

    const now = Date.now();

    const key =
      `${Math.floor(targetPos.x)}:${Math.floor(targetPos.y)}:${Math.floor(targetPos.z)}`;

    // ❌ block spam after failure
    if (this._failedKey === key && now < this._repathCooldown) return;

    const moved =
      !this._lastGoalPos ||
      this._lastGoalPos.distanceTo(targetPos) > (C.goalMoveThreshold ?? 1.2);

    const stale =
      now - this._lastGoalAt > (C.repathNormalMs ?? 1500);

    const fastRefresh =
      now - this._lastGoalAt > (C.repathFastMs ?? 600);

    const cooldownBlocked =
      now < this._repathCooldown;

    if (cooldownBlocked) return;

    if (moved || stale || fastRefresh) {
      try {
        const bot = this.bot;

        // ❗ IMPORTANT FIX: do NOT reset movements every tick
        if (!this._movements) {
          bot.pathfinder.setMovements(this.movements());
        }

        bot.pathfinder.setGoal(
          new goals.GoalNear(
            targetPos.x,
            targetPos.y,
            targetPos.z,
            (C.followDist ?? 2) + 0.5
          ),
          true
        );

        this._lastGoalPos = targetPos.clone?.() ?? targetPos;
        this._lastGoalAt = now;
        this._lastTargetKey = key;

      } catch (_) {
        this._repathCooldown = now + 1000;
      }
    }
  }

  markPathFailed(targetPos) {
    if (!targetPos) {
      this._failedKey = 'unknown';
      this._repathCooldown = Date.now() + 1200;
      return;
    }

    this._failedKey =
      `${Math.floor(targetPos.x)}:${Math.floor(targetPos.y)}:${Math.floor(targetPos.z)}`;

    this._repathCooldown = Date.now() + 1200;
    this.clearGoal();
  }
}

module.exports = { PathEngine };