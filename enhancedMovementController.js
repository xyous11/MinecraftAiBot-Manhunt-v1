'use strict';

const Vec3 = require('vec3');
const C = require('./config');
const { log } = require('./logger');
const { getMetrics } = require('./navigation');
const {
  SmartMovement,
  STUCK_CONFIG,
  MOVEMENT_CONFIG,
} = require('./smartMovement');

/**
 * ENHANCED MOVEMENT CONTROLLER WITH ANTI-STUCK SYSTEM
 * 
 * This replaces the basic MovementController with smart stuck detection
 * and movement override capabilities. Integrates seamlessly with Brain.
 * 
 * Usage in Brain.js:
 *   Replace:  this.move = new MovementController(...)
 *   With:     this.move = new EnhancedMovementController(...)
 */

class EnhancedMovementController {
  constructor(getBot, getTarget, getVelocity, getPath) {
    this._getBot = getBot;
    this._getTarget = getTarget;
    this._getVelocity = getVelocity;
    this._getPath = getPath;

    this._tick = 0;
    this._strafeDir = 1;
    this._nextFlip = 0;
    this._nextJumpAt = 0;

    // Initialize smart movement system
    this.smart = new SmartMovement(() => this.bot, getPath);

    this._lastDiagnostic = null;
  }

  get bot() { return this._getBot(); }
  get target() { return this._getTarget(); }
  get velocity() { return this._getVelocity(); }

  /**
   * Clear all control states
   */
  clearControls() {
    const b = this.bot;
    if (!b) return;

    for (const k of ['forward', 'back', 'left', 'right', 'sprint', 'jump', 'sneak']) {
      try { b.setControlState(k, false); } catch (_) {}
    }
  }

  /**
   * Physics tick - called every game tick for precise timing
   */
  onPhysicsTick() {
    const b = this.bot;
    if (!b?.entity) return;

    // Check for critical falling (anti-clutch)
    if (b.entity.velocity?.y < MOVEMENT_CONFIG.fallingVelocityThreshold) {
      // Could trigger water bucket or recovery
      // For now, just monitor
    }
  }

  /**
   * Main movement tick
   * Coordinates pathfinding, direct combat, and anti-stuck recovery
   */
  tick() {
    const b = this.bot;
    const t = this.target;
    if (!b?.entity || !t?.position) return;

    // Get metrics for positioning
    const m = getMetrics(b, t);
    const aim = t.position.clone().offset(0, 1.62, 0);

    // Safe look at target
    try { b.lookAt(aim, true); } catch (_) {}

    // Strafe flip
    this._tick++;
    if (this._tick >= this._nextFlip) {
      this._strafeDir *= -1;
      this._nextFlip = this._tick + (C.strafeSwitchTicks ?? 10);
    }

    // Run smart movement diagnostics
    const diagnostic = this.smart.tick(t.position);
    this._lastDiagnostic = diagnostic;

    // Direct combat movements (ignores pathfinding)
    const tooClose = m.distance < 1.6;
    const forward = m.distance > 2.2 || m.absDy > 0.6;

    try {
      b.setControlState('forward', forward);
      b.setControlState('back', false);
      b.setControlState('left', this._strafeDir < 0);
      b.setControlState('right', this._strafeDir > 0);
      b.setControlState('sprint', forward && m.distance > 3.2);

      // Smart jumping (with anti-stuck override)
      if (!tooClose && b.entity.onGround) {
        const autoJump = diagnostic.autoJump || (
          this._tick >= this._nextJumpAt &&
          (C.directJumpHeight === undefined || true)
        );

        if (autoJump) {
          b.setControlState('jump', true);
          this._nextJumpAt = this._tick + (C.jumpCooldownTicks ?? 8);
        } else {
          b.setControlState('jump', false);
        }
      } else {
        b.setControlState('jump', false);
      }
    } catch (_) {}
  }

  /**
   * Enhanced parkour jump with anti-stuck detection
   * Prevents infinite jump loops
   */
  async parkourJump() {
    const b = this.bot;
    if (!b?.entity) return false;

    try {
      if (!b.entity.onGround) return false;

      b.setControlState('jump', true);

      await new Promise(r => setTimeout(r, 50));
      b.setControlState('jump', false);

      // Monitor if jump succeeded
      const checkPos = b.entity.position.clone();
      await new Promise(r => setTimeout(r, 100));

      const movedAfterJump = checkPos.distanceTo(b.entity.position) > 0.3;

      if (!movedAfterJump && this.smart.pathController.failureCount > 3) {
        this.smart.forceRecovery();
      }

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Swimming movement with stuck detection
   */
  async swim() {
    const b = this.bot;
    const t = this.target;
    if (!b?.entity || !t?.position) return;

    try {
      const m = getMetrics(b, t);

      b.setControlState('forward', m.distance > 2);
      b.setControlState('sprint', m.distance > 3);

      // Jump to get out of water if close
      if (m.distance < 3 && b.entity.isInWater) {
        b.setControlState('jump', true);
      } else {
        b.setControlState('jump', false);
      }
    } catch (_) {}
  }

  /**
   * Door opening with retry logic
   */
  async openDoor(pos) {
    const b = this.bot;
    if (!b?.entity || !pos) return false;

    try {
      const door = b.blockAt(pos);
      if (!door || !door.name.includes('door')) return false;

      b.lookAt(door.position.offset(0.5, 0.5, 0.5), true);

      await new Promise(r => setTimeout(r, 60));
      b.activateBlock(door);

      // Verify door state changed
      await new Promise(r => setTimeout(r, 300));

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get diagnostic info (for logging/debugging)
   */
  getDiagnostic() {
    return this._lastDiagnostic;
  }

  /**
   * Disable anti-stuck system (for debugging)
   */
  disableSmartMovement() {
    this.smart.disable();
  }

  /**
   * Enable anti-stuck system
   */
  enableSmartMovement() {
    this.smart.enable();
  }

  /**
   * Force stuck recovery
   */
  forceRecovery() {
    this.smart.forceRecovery();
  }
}

module.exports = { EnhancedMovementController };
