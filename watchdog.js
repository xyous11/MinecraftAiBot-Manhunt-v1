'use strict';

const C = require('./config');
const { log, vecStr } = require('./logger');
const { STATES, setState } = require('./stateMachine');
const { Brain } = require('./brain');

class Watchdog {
  constructor(ctx) {
    // ctx: { bot, search, combat, inventory, isEating }
    // all values are getter functions () => instance
    this._ctx   = ctx;
    this._id    = null;
    this._brain = null;
  }

  get bot()       { return this._ctx.bot(); }
  get inventory() { return this._ctx.inventory(); }

  start() {
    if (this._id) return;

    // Build Brain ctx by going straight to this._ctx —
    // do NOT route through Watchdog getters here, it creates
    // an indirection that resolves to the Watchdog object
    // instead of the underlying CombatManager on some paths.
    const _ctx = this._ctx;
    this._brain = new Brain({
      bot      : () => _ctx.bot(),
      inventory: () => _ctx.inventory(),
      combat   : () => _ctx.combat(),
      search   : () => _ctx.search(),
      isEating : () => _ctx.isEating?.() ?? false,
    });

    this._id = setInterval(() => this._tick(), C.watchdogMs);
    log('INFO', 'Watchdog (Brain v2) started');
  }

  stop() {
    clearInterval(this._id);
    this._id    = null;
    this._brain?.stop();
    this._brain = null;
  }

  onPhysicsTick() { this._brain?.onPhysicsTick(); }
  onNoPath()      { this._brain?.onNoPath(); }

  get target()   { return this._brain?.target  ?? null; }
  get lastPos()  { return this._brain?._lastPos ?? null; }
  get velocity() { return this._brain?.velocity ?? null; }

  acquireTarget(entity) {
    if (!this._brain) return;
    this._brain._trackTarget(entity);
    log('TARGET', `🎯 Acquired ${C.targetName} at ${vecStr(entity.position)}`);
    setState(STATES.ENGAGING);
  }

  clearTarget() {
    if (!this._brain) return;
    this._brain.target   = null;
    this._brain._lastPos = null;
    this._brain.velocity = null;
    setState(STATES.SEARCHING);
  }

  _tick() {
    const b = this.bot;
    if (!b || !this._brain) return;

    const hadTarget = !!this._brain.target;
    this._brain.tick();
    const hasTarget = !!this._brain.target;

    if (hasTarget) {
      setState(STATES.ENGAGING);
    } else if (hadTarget && !hasTarget) {
      log('TARGET', `Lost ${C.targetName} — searching`);
      setState(STATES.SEARCHING);
    }

    if (b.food < C.eatBelowFood) {
      this.inventory.tryEat().catch(() => {});
    }
  }
}

module.exports = { Watchdog };
