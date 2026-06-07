'use strict';

const TAGS = {
  INFO     : '\x1b[36m[INFO]     \x1b[0m',
  SPAWN    : '\x1b[32m[SPAWN]    \x1b[0m',
  TARGET   : '\x1b[33m[TARGET]   \x1b[0m',
  COMBAT   : '\x1b[31m[COMBAT]   \x1b[0m',
  SEARCH   : '\x1b[34m[SEARCH]   \x1b[0m',
  HEALTH   : '\x1b[33m[HEALTH]   \x1b[0m',
  ARMOR    : '\x1b[35m[ARMOR]    \x1b[0m',
  PATH     : '\x1b[34m[PATH]     \x1b[0m',
  CLIMB    : '\x1b[35m[CLIMB]    \x1b[0m',
  WARNING  : '\x1b[33m[WARNING]  \x1b[0m',
  ERROR    : '\x1b[31m[ERROR]    \x1b[0m',
  RECONNECT: '\x1b[33m[RECONNECT]\x1b[0m',
};

function log(tag, msg) {
  const ts = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const label = TAGS[tag] || `[${tag}]`;
  console.log(`${ts}  ${label}  ${msg}`);
}

function vecStr(v) {
  return v ? `(${Math.floor(v.x)},${Math.floor(v.y)},${Math.floor(v.z)})` : '(?)';
}

module.exports = { log, vecStr };
