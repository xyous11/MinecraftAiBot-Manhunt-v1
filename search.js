'use strict';

const C = require('./config');
const { log, vecStr } = require('./logger');
const { buildSpiralWaypoints } = require('./navigation');

/**
 * Search — tick-driven spiral (no setInterval).
 */
class SearchManager {
  constructor(ctx) {
    this._ctx = ctx;
    this._waypoints = [];
    this._wpIndex = 0;
    this._active = false;
    this._nextStepAt = 0;
    this._origin = null;
  }

  get bot() { return this._ctx.bot(); }

  findTarget() {
    const b = this.bot;
    if (!b) return null;
    for (const e of Object.values(b.entities)) {
      if (e.type === 'player' && e.username === C.targetName) return e;
    }
    return null;
  }

  startSpiral(origin) {
    this._waypoints = buildSpiralWaypoints(origin);
    this._wpIndex = 0;
    this._origin = origin.clone();
    this._active = true;
    this._nextStepAt = Date.now() + 400;
    log('SEARCH', `Spiral from ${vecStr(origin)} — ${this._waypoints.length} waypoints`);
  }

  stopSpiral() {
    this._active = false;
    this._waypoints = [];
    this._wpIndex = 0;
  }

  /** Called from brain each tick while owner === SEARCH */
  tickSpiral(lastPos, setGoalFn) {
    if (!this._active) {
      if (lastPos) this.startSpiral(lastPos);
      else return;
    }

    const b = this.bot;
    if (!b) return;

    const now = Date.now();
    if (now < this._nextStepAt) {
      if (this._wpIndex === 0 && this._origin) {
        setGoalFn(this._origin);
      }
      return;
    }

    if (this._wpIndex >= this._waypoints.length) {
      log('SEARCH', 'Spiral exhausted');
      this.stopSpiral();
      return;
    }

    const wp = this._waypoints[this._wpIndex++];
    this._nextStepAt = now + C.spiralStepMs;
    log('SEARCH', `Waypoint ${this._wpIndex}/${this._waypoints.length}`);
    setGoalFn(wp);
  }
}

module.exports = { SearchManager };
