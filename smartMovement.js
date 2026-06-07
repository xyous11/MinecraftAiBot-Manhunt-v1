'use strict';

const Vec3 = require('vec3');
const C = require('./config');
const { log } = require('./logger');

/**
 * SMART ANTI-STUCK SYSTEM FOR MINEFLAYER BOT
 * 
 * Provides:
 * 1. Stuck detection (position + velocity tracking)
 * 2. Smart movement overrides (auto-jump, obstacle avoidance)
 * 3. Path recalculation triggers
 * 4. Real-time obstacle detection
 * 5. Position history tracking to prevent loops
 */

/* ─────────────────────────────────────────────
   CONSTANTS
───────────────────────────────────────────── */
const STUCK_CONFIG = {
  detectionTicksThreshold: 40,  // ticks without meaningful movement = stuck
  velocityThreshold: 0.05,       // minimum velocity to consider moving
  positionDeltaThreshold: 0.1,   // block-level change threshold
  stuckHistorySize: 5,           // track last N positions to detect loops
  recoveryDurationMs: 1200,      // duration of recovery state
  repathDelayMs: 300,            // delay before forcing repath after stuck
};

const MOVEMENT_CONFIG = {
  autoJumpHeight: 1.25,          // height to auto-jump (1.5 blocks)
  obstacleCheckDistance: 2.5,    // how far ahead to check for obstacles
  smallHeightThreshold: 1.5,     // consider as "small jump" vs "wall"
  wallCheckDistance: 0.4,        // proximity to wall before triggering escape
  fallingVelocityThreshold: -0.6, // velocity to consider "falling too fast"
};

/* ─────────────────────────────────────────────
   STUCK DETECTOR
   Tracks position history, velocity, and detects
   when bot is truly stuck vs just standing still.
───────────────────────────────────────────── */
class StuckDetector {
  constructor() {
    this.positionHistory = [];
    this.lastRecordedPos = null;
    this.lastRecordedTime = Date.now();
    this.stuckTickCounter = 0;
    this.isStuck = false;
    this.lastStuckTime = 0;
    this.loopDetected = false;
    this.lastLoopCheckTime = 0;
  }

  tick(botPos, velocity) {
    const now = Date.now();
    const dt = (now - this.lastRecordedTime) / 1000;

    if (!botPos) return { stuck: false, looping: false };

    // Record position periodically
    if (!this.lastRecordedPos || dt > 0.15) {
      this._recordPosition(botPos, now);
    }

    // Calculate movement amount
    const moved = this._calculateMovement();

    // Update stuck counter
    if (moved < STUCK_CONFIG.positionDeltaThreshold) {
      this.stuckTickCounter++;
    } else {
      this.stuckTickCounter = Math.max(0, this.stuckTickCounter - 2);
    }

    const prevStuck = this.isStuck;

    // Determine stuck state
    this.isStuck =
      this.stuckTickCounter >= STUCK_CONFIG.detectionTicksThreshold;

    if (this.isStuck && !prevStuck) {
      this.lastStuckTime = now;
      log('STUCK', `Position stuck for ${this.stuckTickCounter} ticks`);
    }

    // Check for position loops (prevented infinite path attempts)
    if (now - this.lastLoopCheckTime > 500) {
      this.loopDetected = this._detectPositionLoop();
      this.lastLoopCheckTime = now;
    }

    return {
      stuck: this.isStuck,
      looping: this.loopDetected,
      stuckDuration: now - this.lastStuckTime,
      ticksStuck: this.stuckTickCounter,
      movement: moved,
    };
  }

  _recordPosition(pos, now) {
    const rounded = pos.floor();
    this.positionHistory.push({
      x: rounded.x,
      y: rounded.y,
      z: rounded.z,
      time: now,
    });

    // Keep only recent history
    if (this.positionHistory.length > STUCK_CONFIG.stuckHistorySize) {
      this.positionHistory.shift();
    }

    this.lastRecordedPos = rounded;
    this.lastRecordedTime = now;
  }

  _calculateMovement() {
    if (!this.lastRecordedPos || this.positionHistory.length < 2) {
      return STUCK_CONFIG.positionDeltaThreshold + 1;
    }

    const prev = this.positionHistory[this.positionHistory.length - 2];
    const curr = this.positionHistory[this.positionHistory.length - 1];

    const dx = Math.abs(curr.x - prev.x);
    const dy = Math.abs(curr.y - prev.y);
    const dz = Math.abs(curr.z - prev.z);

    return Math.hypot(dx, dz) + (dy > 0 ? 0.5 : 0);
  }

  _detectPositionLoop() {
    if (this.positionHistory.length < 3) return false;

    const recent = this.positionHistory[this.positionHistory.length - 1];
    const older = this.positionHistory[0];

    // If we're back at a position from earlier, we're looping
    const distance = Math.hypot(
      recent.x - older.x,
      recent.z - older.z
    );

    return distance < 1.5 && this.positionHistory.length >= 3;
  }

  reset() {
    this.positionHistory = [];
    this.stuckTickCounter = 0;
    this.isStuck = false;
    this.loopDetected = false;
  }
}

/* ─────────────────────────────────────────────
   MOVEMENT OVERRIDE CONTROLLER
   Detects obstacles and auto-corrects movement
   to prevent freezing on walls/small blocks
───────────────────────────────────────────── */
class MovementOverride {
  constructor(getBot) {
    this._getBot = getBot;
    this.shouldAutoJump = false;
    this.shouldEscapeWall = false;
    this.wallDirection = null;
  }

  get bot() { return this._getBot(); }

  tick(botPos, targetPos) {
    const bot = this.bot;
    if (!bot?.entity || !botPos || !targetPos) {
      this.shouldAutoJump = false;
      this.shouldEscapeWall = false;
      return { autoJump: false, escapeWall: false };
    }

    this.shouldAutoJump = false;
    this.shouldEscapeWall = false;
    this.wallDirection = null;

    // Check for obstacles directly ahead
    const direction = targetPos.clone().subtract(botPos).normalize();
    const obstacles = this._scanObstacles(bot, botPos, direction);

    if (obstacles.smallBlockAhead) {
      this.shouldAutoJump = true;
    }

    if (obstacles.wallAhead) {
      this.shouldEscapeWall = true;
      this.wallDirection = obstacles.wallNormal;
    }

    return {
      autoJump: this.shouldAutoJump,
      escapeWall: this.shouldEscapeWall,
      wallDirection: this.wallDirection,
    };
  }

  _scanObstacles(bot, pos, direction) {
    const checkDist = MOVEMENT_CONFIG.obstacleCheckDistance;
    const checkPoints = [
      { offset: 0, height: 0.1 },   // feet
      { offset: 0, height: 1.0 },   // middle
      { offset: 0, height: 1.6 },   // head
    ];

    let smallBlockAhead = false;
    let wallAhead = false;
    let wallNormal = null;

    for (const check of checkPoints) {
      const scanPos = pos.clone().offset(
        direction.x * checkDist,
        check.height - 1.62,
        direction.z * checkDist
      );

      const block = bot.blockAt(scanPos);

      if (block && block.material.solid) {
        // Check if this is a "small block" we can jump over
        const blockHeight = block.position.y + block.shape[5] - pos.y;

        if (blockHeight > 0.1 && blockHeight <= MOVEMENT_CONFIG.autoJumpHeight) {
          smallBlockAhead = true;
        } else {
          wallAhead = true;
          wallNormal = direction.clone().scaled(-1);
        }
      }
    }

    return { smallBlockAhead, wallAhead, wallNormal };
  }

  async executeAutoJump(bot) {
    if (!bot?.entity || !bot.entity.onGround) return false;

    try {
      bot.setControlState('jump', true);
      await new Promise(r => setTimeout(r, 50));
      bot.setControlState('jump', false);
      return true;
    } catch {
      return false;
    }
  }

  async executeWallEscape(bot, wallDir) {
    if (!bot?.entity || !wallDir) return false;

    try {
      // Strafe perpendicular to wall
      const perp = new Vec3(-wallDir.z, 0, wallDir.x).normalize();

      bot.setControlState('forward', false);
      bot.setControlState('back', true);
      bot.setControlState('left', perp.x > 0);
      bot.setControlState('right', perp.x < 0);

      await new Promise(r => setTimeout(r, 150));

      bot.setControlState('back', false);
      bot.setControlState('left', false);
      bot.setControlState('right', false);

      return true;
    } catch {
      return false;
    }
  }
}

/* ─────────────────────────────────────────────
   PATH CONTROLLER
   Manages pathfinding cooldowns and recovery
   triggers to prevent spam
───────────────────────────────────────────── */
class PathController {
  constructor(getPath) {
    this._getPath = getPath;
    this.recalcRequested = false;
    this.lastRecalcTime = 0;
    this.recalcCooldown = 0;
    this.failureCount = 0;
    this.lastFailureTime = 0;
  }

  get pathEngine() { return this._getPath(); }

  tick(stuckInfo) {
    const now = Date.now();

    if (now < this.recalcCooldown) return false;

    // If truly stuck or looping, force recalculation
    if (stuckInfo.stuck || stuckInfo.looping) {
      if (now - this.lastRecalcTime > STUCK_CONFIG.repathDelayMs) {
        this.recalcRequested = true;
        this.failureCount++;
        this.lastFailureTime = now;

        log(
          'PATH',
          `Recalc triggered (stuck=${stuckInfo.stuck}, loop=${stuckInfo.looping})`
        );

        // Adaptive cooldown based on failure count
        const baseCooldown = 400;
        this.recalcCooldown = now + (baseCooldown * Math.min(this.failureCount, 3));
        this.lastRecalcTime = now;

        return true;
      }
    }

    return false;
  }

  reset() {
    this.recalcRequested = false;
    this.failureCount = 0;
    this.recalcCooldown = 0;
  }
}

/* ─────────────────────────────────────────────
   MAIN SMART MOVEMENT SYSTEM
   Integrates all components for complete
   movement stability and anti-stuck behavior
───────────────────────────────────────────── */
class SmartMovement {
  constructor(getBot, getPath) {
    this._getBot = getBot;
    this._getPath = getPath;

    this.stuckDetector = new StuckDetector();
    this.movementOverride = new MovementOverride(() => this.bot);
    this.pathController = new PathController(getPath);

    this.enabled = true;
    this.isRecovering = false;
    this.recoveryStartTime = 0;
  }

  get bot() { return this._getBot(); }

  /**
   * Main tick - call once per game tick
   * Returns diagnostic info for logging/debugging
   */
  tick(targetPos) {
    const bot = this.bot;
    if (!bot?.entity || !this.enabled) {
      return { stuck: false, active: false };
    }

    const now = Date.now();
    const botPos = bot.entity.position;

    // Update stuck detection
    const stuckInfo = this.stuckDetector.tick(botPos, bot.entity.velocity);

    // Check if we should exit recovery
    if (this.isRecovering && now - this.recoveryStartTime > STUCK_CONFIG.recoveryDurationMs) {
      this.isRecovering = false;
      this.pathController.reset();
      log('RECOVERY', 'Recovery complete');
    }

    // Check for new stuck condition
    if (stuckInfo.stuck && !this.isRecovering) {
      this.isRecovering = true;
      this.recoveryStartTime = now;
      log('STUCK', 'Entering recovery mode');
    }

    // Trigger path recalculation if needed
    if (this.pathController.tick(stuckInfo)) {
      this._getPath().forceRepath('stuck');
    }

    // Movement override checks
    const override = this.movementOverride.tick(botPos, targetPos);

    return {
      stuck: stuckInfo.stuck,
      looping: stuckInfo.looping,
      recovering: this.isRecovering,
      autoJump: override.autoJump,
      escapeWall: override.escapeWall,
      ticksStuck: stuckInfo.ticksStuck,
      failureCount: this.pathController.failureCount,
      active: true,
    };
  }

  /**
   * Execute movement override if active
   * Call during movement tick if override is needed
   */
  async executeOverride(diagnostic) {
    const bot = this.bot;
    if (!bot?.entity || !this.enabled) return false;

    try {
      if (diagnostic.autoJump) {
        return await this.movementOverride.executeAutoJump(bot);
      }

      if (diagnostic.escapeWall && this.movementOverride.wallDirection) {
        return await this.movementOverride.executeWallEscape(
          bot,
          this.movementOverride.wallDirection
        );
      }
    } catch (e) {
      log('MOVEMENT', `Override error: ${e.message}`);
    }

    return false;
  }

  /**
   * Force immediate stuck recovery
   * Use when bot is in critical situation
   */
  forceRecovery() {
    this.isRecovering = true;
    this.recoveryStartTime = Date.now();
    this.stuckDetector.reset();
    this.pathController.reset();
    log('MOVEMENT', 'Force recovery triggered');
  }

  /**
   * Reset all state
   */
  reset() {
    this.stuckDetector.reset();
    this.pathController.reset();
    this.isRecovering = false;
    this.recoveryStartTime = 0;
  }

  /**
   * Disable smart movement (for debugging)
   */
  disable() {
    this.enabled = false;
    this.reset();
  }

  /**
   * Enable smart movement
   */
  enable() {
    this.enabled = true;
  }
}

/* ─────────────────────────────────────────────
   HELPER: Integration function
   Use this to hook into existing PathEngine
───────────────────────────────────────────── */
function createSmartMovement(getBot, getPath) {
  return new SmartMovement(getBot, getPath);
}

module.exports = {
  SmartMovement,
  StuckDetector,
  MovementOverride,
  PathController,
  createSmartMovement,
  STUCK_CONFIG,
  MOVEMENT_CONFIG,
};
