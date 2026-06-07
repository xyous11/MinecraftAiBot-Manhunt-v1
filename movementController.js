'use strict';

const Vec3 = require('vec3');
const C = require('./config');
const { log } = require('./logger');
const { getMetrics } = require('./navigation');

class MovementController {
  constructor(getBot, getTarget, getVelocity) {
    this._getBot = getBot;
    this._getTarget = getTarget;
    this._getVelocity = getVelocity;

    this._tick = 0;
    this._strafeDir = 1;
    this._nextFlip = 0;
    this._nextJumpAt = 0;
  }

  get bot() { return this._getBot(); }
  get target() { return this._getTarget(); }
  get velocity() { return this._getVelocity(); }

  clearControls() {
    const b = this.bot;
    if (!b) return;

    for (const k of ['forward', 'back', 'left', 'right', 'sprint', 'jump', 'sneak']) {
      try { b.setControlState(k, false); } catch (_) {}
    }
  }

  onPhysicsTick() {
    const b = this.bot;
    if (!b?.entity) return;

    // lightweight safety (no blocking logic here)
    if (b.entity.velocity?.y < -1.2) {
      // could trigger recovery in brain later
    }
  }

  tick() {
    const b = this.bot;
    const t = this.target;
    if (!b?.entity || !t?.position) return;

    const m = getMetrics(b, t);
    const aim = t.position.clone().offset(0, 1.62, 0);

    // SAFE look
    try { b.lookAt(aim, true); } catch (_) {}

    // strafe flip
    this._tick++;
    if (this._tick >= this._nextFlip) {
      this._strafeDir *= -1;
      this._nextFlip = this._tick + (C.strafeSwitchTicks ?? 10);
    }

    const tooClose = m.distance < 1.6;
    const forward = m.distance > 2.2 || m.absDy > 0.6;

    try {
      b.setControlState('forward', forward);
      b.setControlState('back', false);
      b.setControlState('left', this._strafeDir < 0);
      b.setControlState('right', this._strafeDir > 0);
      b.setControlState('sprint', forward && m.distance > 3.2);

      if (!tooClose && b.entity.onGround) {
        if (this._tick >= this._nextJumpAt) {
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

  async openDoor(pos) {
    const b = this.bot;
    if (!b?.entity || !pos) return false;

    try {
      const door = b.blockAt(pos);
      if (!door || !door.name.includes('door')) return false;

      b.lookAt(door.position.offset(0.5, 0.5, 0.5), true);

      await new Promise(r => setTimeout(r, 60));
      b.activateBlock(door); // أفضل من clickBlock

      return true;
    } catch {
      return false;
    }
  }

  async parkourJump() {
    const b = this.bot;
    if (!b?.entity) return false;

    try {
      b.setControlState('sprint', true);
      b.setControlState('jump', true);

      await new Promise(r => setTimeout(r, 180));

      b.setControlState('jump', false);

      setTimeout(() => {
        try { b.setControlState('sprint', false); } catch (_) {}
      }, 400);

      return true;
    } catch {
      return false;
    }
  }

  async swim() {
    const b = this.bot;
    const t = this.target;
    if (!b?.entity || !t?.position) return;

    const start = Date.now();
    const max = C.swimDurationMs ?? 4000;

    while (Date.now() - start < max) {
      if (!isInWater(b)) break;

      const aim = t.position.clone().offset(0, 1.2, 0);

      try { b.lookAt(aim, true); } catch (_) {}

      b.setControlState('forward', true);
      b.setControlState('sprint', true);
      b.setControlState('jump', true);

      await new Promise(r => setTimeout(r, 80));
    }

    this.clearControls();
  }
}

function isInWater(b) {
  if (!b?.entity) return false;

  try {
    if (b.entity.isInWater) return true;

    const p = b.entity.position;
    const block = b.blockAt(p);

    return block?.name === 'water' || block?.name === 'flowing_water';
  } catch {
    return false;
  }
}

module.exports = { MovementController };