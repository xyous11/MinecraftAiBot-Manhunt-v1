'use strict';

const C = require('./config');
const { OWNERS } = require('./authority');

class CombatManager {
  constructor(ctx) {
    this._ctx = ctx;

    this._manualReady = true;
    this._manualCooldownUntil = 0;

    this._lastCritAt = 0;

    this._shooting = false;
    this._lastBowAt = 0;
  }

  get bot() { return this._ctx.bot(); }
  get target() { return this._ctx.target(); }
  get inventory() { return this._ctx.inventory(); }

  // Brain compatibility layer
  engage(owner = OWNERS.COMBAT) {
    this.tick(owner);
  }

  tick(owner = OWNERS.COMBAT) {
    const b = this.bot;
    const t = this.target;
    if (!b?.entity || !t?.position) return;

    const now = Date.now();
    const dist = b.entity.position.distanceTo(t.position);

    // 🎯 always face target (no PvP plugin conflict)
    try {
      b.lookAt(t.position.offset(0, 1.62, 0), true);
    } catch (_) {}

    // ─────────────────────────────
    // ⚔️ MELEE SYSTEM
    // ─────────────────────────────
    if (dist <= C.meleeRange) {
      if (this._manualReady && now >= this._manualCooldownUntil) {
        try {
          b.attack(t);

          this._manualReady = false;
          this._manualCooldownUntil = now + C.attackCooldownMs;

          setTimeout(() => {
            this._manualReady = true;
          }, C.attackCooldownMs);

        } catch (_) {}
      }
    }

    // ─────────────────────────────
    // 💥 CRIT SYSTEM (FIXED)
    // ─────────────────────────────
    if (owner === OWNERS.COMBAT &&
        dist <= C.meleeRange + 1 &&
        b.entity.onGround) {

      const canCrit = (now - this._lastCritAt) > C.critPeriodMs;

      if (canCrit) {
        this._lastCritAt = now;
      }

      try {
        // short jump pulse only (NO stuck state)
        b.setControlState('jump', !b.entity.onGround);
      } catch (_) {}
    } else {
      try {
        b.setControlState('jump', false);
      } catch (_) {}
    }

    // ─────────────────────────────
    // 🏹 BOW SYSTEM
    // ─────────────────────────────
    if (dist > C.bowRange &&
        !this._shooting &&
        now - this._lastBowAt > 2200) {

      this._lastBowAt = now;
      this.tryShotAtTarget().catch(() => {});
    }
  }

  stop() {
    const b = this.bot;
    if (!b) return;

    try { b.pvp?.stop?.(); } catch (_) {}
    try { b.deactivateItem?.(); } catch (_) {}

    try {
      b.setControlState('jump', false);
    } catch (_) {}
  }

  async tryShotAtTarget() {
    const b = this.bot;
    const t = this.target;
    if (!b?.entity || !t?.position || this._shooting) return;

    const dist = b.entity.position.distanceTo(t.position);
    if (dist <= C.bowRange) return;

    const bow = b.inventory.items().find(i =>
      i.name === 'bow' || i.name === 'crossbow'
    );

    if (!bow) return;
    if (bow.name === 'bow' && !this.inventory.hasArrows()) return;

    this._shooting = true;

    try {
      await this.inventory.equipBow();
      await b.lookAt(t.position.offset(0, 1.62, 0), true);

      b.activateItem();

      await new Promise(r =>
        setTimeout(r, bow.name === 'crossbow' ? 1100 : 850)
      );

      b.deactivateItem();

    } catch (_) {}

    this._shooting = false;

    try {
      this.inventory.equipBestWeapon();
    } catch (_) {}
  }

  get isShooting() {
    return this._shooting;
  }
}

module.exports = { CombatManager };