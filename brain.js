'use strict';

const Vec3 = require('vec3');
const C = require('./config');
const { log } = require('./logger');
const { OWNERS } = require('./authority');
const { PathEngine } = require('./pathEngine');
const {
  PLANS,
  evaluatePlan,
  computeInterceptPoint,
  scanTerrain
} = require('./buildPlanner');
const { MovementController } = require('./movementController');
const { FastClimb } = require('./climbing');
const { preferDirectCombat } = require('./navigation');

const STUCK_TICKS = 50;
const RECOVERY_MS = 1500;
const TERRAIN_DEFER_MS = C.terrainCooldownMs ?? 2500;

class Brain {
  constructor(ctx) {
    this._ctx = ctx;

    this.owner = OWNERS.IDLE;
    this._prevOwner = OWNERS.IDLE;

    this.target = null;
    this._lastPos = null;
    this._lastPosTime = 0;
    this.velocity = null;

    this._stuckKey = '';
    this._stuckSince = 0;

    this._recoveryUntil = 0;
    this._buildDeferUntil = 0;
    this._lastPlanEval = 0;

    this._currentPlan = PLANS.NONE;

    this.path = new PathEngine(() => this.bot);

    this.move = new MovementController(
      () => this.bot,
      () => this.target,
      () => this.velocity
    );

    this.climb = new FastClimb({
      bot: () => this.bot,
      target: () => this.target,
      inventory: () => this.inventory,
      getPlan: () => this._currentPlan,
      preferDirect: () => !!this.target && this._preferDirect(),
    });
  }

  get bot() { return this._ctx.bot(); }
  get inventory() { return this._ctx.inventory(); }
  get combat() { return this._ctx.combat(); }
  get search() { return this._ctx.search(); }

  stop() {
    this.move.clearControls();
    this.path.clearGoal();
    this.climb.abort();
    this.combat.stop?.();
    this.owner = OWNERS.IDLE;
    this.target = null;
  }

  onPhysicsTick() {
    this.move.onPhysicsTick();
  }

  tick() {
    const b = this.bot;
    if (!b?.entity) return;

    const now = Date.now();

    if (this._ctx.isEating()) return;

    const found = this.search.findTarget();
    if (found) this._trackTarget(found);

    // 🔥 recovery override
    if (now < this._recoveryUntil) {
      this._setOwner(OWNERS.RECOVERY);
      this._runRecovery();
      return;
    }

    if (!this.target) {
      this._setOwner(OWNERS.SEARCH);
      this._runSearch();
      return;
    }

    if (b.food < C.eatBelowFood) {
      this.inventory.tryEat().catch(() => {});
    }

    // 🧠 plan update (slower = more stable)
    if (now - this._lastPlanEval > 300) {
      this._lastPlanEval = now;

      this._currentPlan = evaluatePlan(b, this.target, {
        velocity: this.velocity,
        lastNoPathAt: this.path.lastNoPathAt,
      });
    }

    // ⚡ stuck check (FIXED)
    if (this._checkStuck(now)) {
      this._enterRecovery(now);
      return;
    }

    const next = this._decideOwner(now);
    this._setOwner(next);
    this._runOwner(next);
  }

  // ────────────────────────────────
  // DECISION ENGINE (FIXED PRIORITY)
  // ────────────────────────────────
  _decideOwner(now) {
    const b = this.bot;
    const t = this.target;
    if (!b || !t) return OWNERS.SEARCH;

    const plan = this._currentPlan;

    if (_isInWater(b)) return OWNERS.SWIMMING;

    if (plan === PLANS.DOOR) return OWNERS.DOOR;

    if (this._preferDirect()) return OWNERS.COMBAT;

    if (plan === PLANS.JUMP) return OWNERS.PARKOUR;

    // 🧱 climbing lock (IMPORTANT FIX)
    if (
      (plan === PLANS.PILLAR ||
       plan === PLANS.BRIDGE ||
       plan === PLANS.STAIR) &&
      now > this._buildDeferUntil
    ) {
      return OWNERS.CLIMBING;
    }

    if (plan === PLANS.INTERCEPT) return OWNERS.INTERCEPT;

    return OWNERS.PATHFINDING;
  }

  // ────────────────────────────────
  _runOwner(owner) {
    const b = this.bot;

    switch (owner) {

      case OWNERS.COMBAT:
        this.path.clearGoal();
        this.move.tick();
        this.combat.engage?.();
        break;

      case OWNERS.PATHFINDING:
        this.move.clearControls();
        this.path.tick(
          this._predictedPos() ?? this.target.position
        );
        break;

      case OWNERS.INTERCEPT:
        this.move.clearControls();
        this.path.tick(
          computeInterceptPoint(b, this.target, this.velocity)
            ?? this.target.position
        );
        break;

      case OWNERS.CLIMBING:
        this.path.clearGoal();

        const still = this.climb.tick(this._currentPlan);
        if (!still) {
          this._buildDeferUntil = Date.now() + TERRAIN_DEFER_MS;
          this._setOwner(OWNERS.PATHFINDING);
        }
        break;

      case OWNERS.PARKOUR:
        this.path.clearGoal();
        this.move.parkourJump().catch(() => {});
        break;

      case OWNERS.SWIMMING:
        this.path.clearGoal();
        this.move.swim().catch(() => {});
        break;

      case OWNERS.SEARCH:
        this._runSearch();
        break;

      case OWNERS.RECOVERY:
        this._runRecovery();
        break;
    }
  }

  // ────────────────────────────────
  _runSearch() {
    if (!this._lastPos) return;
    this.search.tickSpiral(this._lastPos, pos => {
      this.path.tick(pos, { range: 3 });
    });
  }

  _runRecovery() {
    const b = this.bot;
    if (!b) return;

    this.climb.abort();
    this.path.clearGoal();

    // 🔥 safe escape movement
    try {
      b.setControlState('forward', true);
      b.setControlState('sprint', true);
      b.setControlState('jump', b.entity.onGround);
    } catch {}
  }

  _enterRecovery(now) {
    this._recoveryUntil = now + RECOVERY_MS;
    this.path.forceRepath('stuck');
    log('BRAIN', 'RECOVERY triggered');
  }

  _setOwner(next) {
    if (this.owner === next) return;

    this._prevOwner = this.owner;
    this.owner = next;

    log('BRAIN', `${this._prevOwner} → ${next}`);
  }

  // ────────────────────────────────
  _trackTarget(entity) {
    const now = Date.now();

    if (this._lastPos && this.target) {
      const dt = (now - this._lastPosTime) / 1000;

      if (dt > 0 && dt < 1.5) {
        this.velocity = entity.position
          .clone()
          .subtract(this._lastPos)
          .scaled(1 / (dt * 20));
      }
    }

    this._lastPos = entity.position.clone();
    this._lastPosTime = now;
    this.target = entity;
  }

  _predictedPos() {
    if (!this.target?.position) return null;
    if (!this.velocity) return this.target.position.clone();

    const t = C.predictionTicks ?? 6;

    return this.target.position.clone().offset(
      this.velocity.x * t,
      this.velocity.y * t,
      this.velocity.z * t
    );
  }

  // ────────────────────────────────
  _preferDirect() {
    return preferDirectCombat(this.bot, this.target);
  }

  // ────────────────────────────────
  _checkStuck(now) {
    const b = this.bot;
    if (!b?.entity || !this.target) return false;

    // 🔥 FIX: ignore Y (pillar/climb safe)
    const p = b.entity.position;
    const key = `${Math.floor(p.x)}:${Math.floor(p.z)}`;

    if (key !== this._stuckKey) {
      this._stuckKey = key;
      this._stuckSince = now;
      return false;
    }

    return (now - this._stuckSince) > STUCK_TICKS * 60;
  }
}

// ────────────────────────────────
function _isInWater(b) {
  if (!b?.entity) return false;
  if (b.entity.isInWater) return true;

  const pos = b.entity.position;
  const eye = b.blockAt(pos.offset(0, 1, 0));
  const feet = b.blockAt(pos.offset(0, 0.1, 0));

  const isWater = n => n === 'water' || n === 'flowing_water';

  return (eye && isWater(eye.name)) || (feet && isWater(feet.name));
}

module.exports = { Brain };