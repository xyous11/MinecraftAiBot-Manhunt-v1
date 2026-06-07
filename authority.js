'use strict';

/** Single movement owner — only one active at a time. */
const OWNERS = Object.freeze({
  IDLE        : 'IDLE',
  SEARCH      : 'SEARCH',
  PATHFINDING : 'PATHFINDING',
  COMBAT      : 'COMBAT',
  CLIMBING    : 'CLIMBING',
  RECOVERY    : 'RECOVERY',
  SWIMMING    : 'SWIMMING',
  PARKOUR     : 'PARKOUR',
  DOOR        : 'DOOR',
  INTERCEPT   : 'INTERCEPT',
});

module.exports = { OWNERS };
