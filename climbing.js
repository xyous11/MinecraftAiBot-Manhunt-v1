'use strict';

const Vec3 = require('vec3');
const C = require('./config');
const { log } = require('./logger');
const { isSolidBlock, registryBlockIds } = require('./navigation');
const { PLANS } = require('./plans');
const { climbSeparation, climbDone } = require('./terrain');
const { SCAVENGE_SOURCE_NAMES, SCAVENGE_SOURCE_SET } = require('./inventory');

class FastClimb {
  constructor(ctx) {
    this._ctx = ctx;

    this.active = false;
    this.phase = 'idle';

    this._alignTicks = 0;
    this._landTicks = 0;
    this._failStreak = 0;

    this._belowPos = null;
    this._placeWait = 0;

    this._nextMineAt = 0;
    this._mining = false;
  }

  get bot() { return this._ctx.bot(); }
  get target() { return this._ctx.target(); }
  get inventory() { return this._ctx.inventory(); }

  abort() {
    this.active = false;
    this.phase = 'idle';
    this._clearControls();
  }

  tick(plan) {
    const b = this.bot;
    const t = this.target;

    if (!b?.entity || !t) {
      this.abort();
      return false;
    }

    if (!plan || plan === PLANS.NONE || plan === PLANS.JUMP) {
      this.abort();
      return false;
    }

    if (!this.active) this._start();

    const sep = climbSeparation(b, t);
    if (climbDone(sep)) {
      this.abort();
      return false;
    }

    // ─────────────────────────────
    // Scaffold check
    // ─────────────────────────────
    let scaffold = this.inventory.findScaffoldBlock();

    if (!scaffold) {
      if (this.inventory.countScaffoldBlocks() > 0) {
        this._equipScaffold();
      } else {
        this._mineOne();
      }
      return true;
    }

    this._scaffold = scaffold;

    // ─────────────────────────────
    // BRIDGE MODE (safe)
    // ─────────────────────────────
    if (
      plan === PLANS.BRIDGE &&
      sep.horizontal > C.climbDoneThreshold &&
      Math.abs(sep.dy) <= 3
    ) {
      return this._tickBridge(b, t);
    }

    // ─────────────────────────────
    // STATE MACHINE
    // ─────────────────────────────
    switch (this.phase) {

      case 'align':
        return this._tickAlign(b);

      case 'jump':
        return this._tickJump(b);

      case 'place':
        return this._tickPlace(b);

      case 'land':
        return this._tickLand(b);

      default:
        this.phase = 'align';
        return true;
    }
  }

  _start() {
    this.active = true;
    this.phase = 'align';
    this._alignTicks = 0;
    this._landTicks = 0;
    this._failStreak = 0;
  }

  _equipScaffold() {
    const item = this.inventory.findScaffoldBlock();
    if (!item) return;
    this.bot.equip(item, 'hand').catch(() => {});
  }

  /* ─────────────────────────────
     ALIGN
  ───────────────────────────── */
  _tickAlign(b) {
    const pos = b.entity.position;

    const tx = Math.floor(pos.x) + 0.5;
    const tz = Math.floor(pos.z) + 0.5;

    const dx = tx - pos.x;
    const dz = tz - pos.z;

    if (Math.abs(dx) < C.pillarCenterTol &&
        Math.abs(dz) < C.pillarCenterTol) {
      this.phase = 'jump';
      this._alignTicks = 0;
      return true;
    }

    this._alignTicks++;

    try {
      b.setControlState('forward', Math.abs(dx) < 0.2 ? true : false);
      b.setControlState('sprint', true);
    } catch {}

    if (this._alignTicks > C.pillarAlignMaxTicks) {
      this.phase = 'jump';
    }

    return true;
  }

  /* ─────────────────────────────
     JUMP
  ───────────────────────────── */
  _tickJump(b) {
    try {
      b.setControlState('jump', true);
    } catch {}

    this._belowPos = b.entity.position.floored().offset(0, -1, 0);

    const below = b.blockAt(this._belowPos);

    if (!isSolidBlock(below)) {
      this._fail();
      return true;
    }

    this.phase = 'place';
    this._placeWait = 0;

    return true;
  }

  /* ─────────────────────────────
     PLACE BLOCK (FIXED)
  ───────────────────────────── */
  _tickPlace(b) {
    this._placeWait++;

    const below = b.blockAt(this._belowPos);
    if (!isSolidBlock(below)) {
      this._fail();
      return true;
    }

    if (this._placeWait < 2) return true;

    try {
      // ✅ FIX: correct mineflayer placement
      const face = new Vec3(0, 1, 0);

      b.placeBlock(below, face).catch(() => {});
    } catch {}

    try {
      b.setControlState('jump', false);
    } catch {}

    this.phase = 'land';
    this._landTicks = 0;

    return true;
  }

  /* ─────────────────────────────
     LAND
  ───────────────────────────── */
  _tickLand(b) {
    this._landTicks++;

    const under = b.blockAt(
      b.entity.position.floored().offset(0, -1, 0)
    );

    if (b.entity.onGround && isSolidBlock(under)) {
      this.phase = 'align';
      this._failStreak = 0;
      return true;
    }

    if (this._landTicks > C.pillarLandMaxTicks) {
      this._fail();
      this.phase = 'align';
    }

    return true;
  }

  /* ─────────────────────────────
     BRIDGE MODE (FIXED SAFE)
  ───────────────────────────── */
  _tickBridge(b, t) {
    try {
      b.lookAt(t.position.offset(0, 1.6, 0), true);
      b.setControlState('forward', true);
      b.setControlState('sprint', true);
    } catch {}

    const feet = b.entity.position.floored();
    const below = b.blockAt(feet.offset(0, -1, 0));
    const support = b.blockAt(feet.offset(0, -2, 0));

    if (!isSolidBlock(below) && isSolidBlock(support) && this._scaffold) {
      try {
        b.placeBlock(support, new Vec3(0, 1, 0)).catch(() => {});
      } catch {}
    }

    return true;
  }

  /* ─────────────────────────────
     FAIL HANDLING (FIXED)
  ───────────────────────────── */
  _fail() {
    this._failStreak++;
    this.phase = 'align';

    if (this._failStreak >= 6) {
      log('CLIMB', 'Too many fails → aborting climb');
      this.abort();
    }
  }

  _mineOne() {
    if (this._mining || Date.now() < this._nextMineAt) return;

    this._nextMineAt = Date.now() + 1500;

    const b = this.bot;
    if (!b?.entity) return;

    try {
      const ids = registryBlockIds(b, SCAVENGE_SOURCE_NAMES);
      if (!ids.length) return;

      const blocks = b.findBlocks({
        matching: ids,
        maxDistance: C.scavengeMaxDistance,
        count: 3,
        point: b.entity.position,
      });

      for (const pos of blocks || []) {
        const block = b.blockAt(pos);
        if (!block || !SCAVENGE_SOURCE_SET.has(block.name)) continue;

        this._mining = true;

        b.dig(block, true)
          .catch(() => {})
          .finally(() => {
            this._mining = false;
          });

        break;
      }
    } catch {}
  }

  _clearControls() {
    const b = this.bot;
    if (!b) return;

    for (const k of ['forward','back','left','right','jump','sprint','sneak']) {
      try { b.setControlState(k, false); } catch {}
    }
  }
}

module.exports = { FastClimb };