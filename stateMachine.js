'use strict';

const { log } = require('./logger');

/**
 * ─────────────────────────────────────────────────────────
 *  STATE MACHINE
 *
 *  Single enum of valid states. Transitions are logged.
 *  Every module reads from this; only this module writes.
 *
 *  Valid transitions:
 *    IDLE → SEARCHING → ENGAGING → CLIMBING → ENGAGING
 *                    ↑_____________/         \→ SEARCHING
 *                                              → RECOVERY → any
 * ─────────────────────────────────────────────────────────
 */

const STATES = Object.freeze({
  IDLE      : 'IDLE',
  SEARCHING : 'SEARCHING',
  ENGAGING  : 'ENGAGING',
  CLIMBING  : 'CLIMBING',
  RECOVERY  : 'RECOVERY',
});

let _current = STATES.IDLE;

function getState() { return _current; }

function setState(next) {
  if (_current === next) return;
  log('COMBAT', `State: ${_current} → ${next}`);
  _current = next;
}

function resetState() {
  _current = STATES.IDLE;
}

module.exports = { STATES, getState, setState, resetState };
