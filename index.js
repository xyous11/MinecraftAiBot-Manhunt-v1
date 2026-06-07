'use strict';

/**
 * MANHUNT BOT v5 — single brain loop (physicsTick)
 * ONE authority: PATHFINDING | COMBAT | CLIMBING | RECOVERY | SEARCH
 */

const mineflayer = require('mineflayer');
const { pathfinder } = require('mineflayer-pathfinder');
const pvpPlugin = require('mineflayer-pvp').plugin;

const C = require('./config');
const { log, vecStr } = require('./logger');
const { InventoryManager } = require('./inventory');
const { CombatManager } = require('./combat');
const { SearchManager } = require('./search');
const { Brain } = require('./brain');

let _reconnectAttempt = 0;
let _reconnectTimer = null;
let _reconnectPending = false;

let bot = null;
let inventory = null;
let combat = null;
let search = null;
let brain = null;

function makeInventoryCtx() {
  return { bot: () => bot };
}

function makeCombatCtx() {
  return {
    bot: () => bot,
    target: () => brain?.target ?? null,
    inventory: () => inventory,
  };
}

function makeBrainCtx() {
  return {
    bot: () => bot,
    inventory: () => inventory,
    combat: () => combat,
    search: () => search,
    isEating: () => inventory?.isEating ?? false,
    isShooting: () => combat?.isShooting ?? false,
  };
}

function makeSearchCtx() {
  return { bot: () => bot };
}

function cleanupBotSession({ keepReconnectTimer = false } = {}) {
  brain?.stop();
  search?.stopSpiral();
  combat?.stop();

  if (bot) {
    bot.removeAllListeners('physicsTick');
    bot.removeAllListeners('playerJoined');
    bot.removeAllListeners('playerLeft');
    bot.removeAllListeners('entityGone');
    bot.removeAllListeners('playerCollect');
    bot.removeAllListeners('path_update');
    bot.removeAllListeners('chat');
    bot.removeAllListeners('stoppedAttacking');
  }

  if (!keepReconnectTimer) {
    clearTimeout(_reconnectTimer);
    _reconnectTimer = null;
    _reconnectPending = false;
  }

  bot = null;
  inventory = null;
  combat = null;
  search = null;
  brain = null;
}

function scheduleReconnect(reason) {
  if (_reconnectPending) return;
  _reconnectPending = true;
  cleanupBotSession({ keepReconnectTimer: true });

  _reconnectAttempt++;
  const delay = Math.min(
    C.reconnectBaseMs * Math.pow(C.reconnectMult, _reconnectAttempt - 1),
    C.reconnectMaxMs,
  );
  log('RECONNECT', `"${reason}" — retry #${_reconnectAttempt} in ${(delay / 1000).toFixed(0)}s`);

  _reconnectTimer = setTimeout(() => {
    _reconnectTimer = null;
    _reconnectPending = false;
    createBot();
  }, delay);
}

function createBot() {
  log('INFO', `Connecting → ${C.host}:${C.port}`);

  bot = mineflayer.createBot({
    host: C.host,
    port: C.port,
    version: C.version,
    auth: C.auth,
    username: C.username,
    hideErrors: true,
    checkTimeoutInterval: 60_000,
  });

  bot.loadPlugin(pathfinder);
  bot.loadPlugin(pvpPlugin);

  // Increase max listeners for block update events to prevent memory leak warnings
  bot.world?.setMaxListeners(50);
  if (bot.world?.blockStateUpdate) {
    bot.world.blockStateUpdate.setMaxListeners?.(50);
  }

  inventory = new InventoryManager(makeInventoryCtx());
  search = new SearchManager(makeSearchCtx());
  combat = new CombatManager(makeCombatCtx());
  brain = new Brain(makeBrainCtx());

  bot.on('error', err => scheduleReconnect(err.message));
  bot.on('end', reason => scheduleReconnect(reason || 'end'));
  bot.on('kicked', reason => {
    let r = reason;
    try { r = JSON.parse(reason).text || JSON.parse(reason).translate || reason; } catch (_) {}
    scheduleReconnect(`kicked: ${r}`);
  });

  bot.once('spawn', () => {
    _reconnectAttempt = 0;
    log('SPAWN', `Spawned at ${vecStr(bot.entity.position)} | HP:${bot.health} Food:${bot.food}`);

    inventory.equipBestWeapon().catch(() => {});
    inventory.updateArmor().catch(() => {});
    inventory.equipTotem().catch(() => {});

    const e = search.findTarget();
    if (e) {
      brain._trackTarget(e);
      log('TARGET', `Acquired ${C.targetName} at ${vecStr(e.position)}`);
    }
  });

  bot.on('respawn', () => {
    log('SPAWN', `Respawned — HP:${bot.health}`);
    combat.stop();
    brain.stop();
    inventory.equipBestWeapon().catch(() => {});
    inventory.updateArmor().catch(() => {});
    inventory.equipTotem().catch(() => {});
  });

  bot.on('death', () => {
    log('WARNING', 'Bot died');
    combat.stop();
    brain.stop();
  });

  bot.on('stoppedAttacking', () => combat.onPvpStopped());

  bot.on('physicsTick', () => {
    if (!bot) return;
    brain.tick();
  });

  bot.on('playerJoined', p => {
    if (p.username === C.targetName) log('TARGET', `${C.targetName} joined`);
  });

  bot.on('playerLeft', p => {
    if (p.username !== C.targetName) return;
    log('TARGET', `${C.targetName} left`);
    brain.target = null;
    combat.stop();
    brain.stop();
    search.stopSpiral();
  });

  bot.on('entityGone', e => {
    if (e !== brain?.target) return;
    log('TARGET', 'Entity unloaded — re-scan');
    const again = search.findTarget();
    if (again) brain._trackTarget(again);
    else brain.target = null;
  });

  bot.on('playerCollect', c => {
    if (c.username !== bot.username) return;
    setTimeout(() => {
      inventory.equipBestWeapon().catch(() => {});
      inventory.updateArmor().catch(() => {});
      inventory.equipTotem().catch(() => {});
    }, 150);
  });

  bot.on('path_update', r => {
    if (r.status === 'noPath') brain.onNoPath();
  });

  bot.on('chat', (u, m) => log('INFO', `<${u}> ${m}`));
}

process.on('uncaughtException', err => log('ERROR', `Uncaught: ${err.message}`));
process.on('unhandledRejection', r => log('ERROR', `Rejection: ${r instanceof Error ? r.message : r}`));
process.on('SIGINT', () => { cleanupBotSession(); if (bot) bot.quit(); process.exit(0); });
process.on('SIGTERM', () => { cleanupBotSession(); if (bot) bot.quit(); process.exit(0); });

log('INFO', '══════════════════════════════════════════════════════');
log('INFO', ' MANHUNT BOT v5 — SINGLE BRAIN (physicsTick)');
log('INFO', `  Target  : ${C.targetName}`);
log('INFO', `  Server  : ${C.host}:${C.port}`);
log('INFO', '══════════════════════════════════════════════════════');

createBot();
