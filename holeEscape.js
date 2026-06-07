'use strict';

/**
 * HOLE ESCAPE SYSTEM
 * ==================
 * 
 * Detects when bot is in a hole/pit and automatically
 * mines dirt to create an escape route.
 * 
 * This runs BEFORE pathfinding attempts, allowing the bot to
 * break out of confined spaces efficiently.
 */

const Vec3 = require('vec3');
const C = require('./config');
const { log } = require('./logger');

const DIRT_TYPES = [
  'dirt', 'grass_block', 'coarse_dirt', 'rooted_dirt',
  'mud', 'clay',
];

class HoleEscapeSystem {
  constructor(getBot, getInventory) {
    this._getBot = getBot;
    this._getInventory = getInventory;
    
    this.inHole = false;
    this.holeDetectedAt = 0;
    this.escapeBlockPos = null;
    this.mining = false;
    this.nextMineAt = 0;
  }

  get bot() { return this._getBot(); }
  get inventory() { return this._getInventory(); }

  /**
   * Main detector - call once per tick from brain
   * Returns: { inHole, shouldMine, escapeBlockPos }
   */
  tick(targetPos) {
    const bot = this.bot;
    if (!bot?.entity || !targetPos) {
      return { inHole: false, shouldMine: false };
    }

    const botPos = bot.entity.position;

    // Detect if bot is in a confined hole
    this.inHole = this._detectHole(botPos);

    if (this.inHole) {
      // Find the best block to mine for escape
      this.escapeBlockPos = this._findEscapeBlock(botPos, targetPos);

      // Execute mining
      if (this.escapeBlockPos && !this.mining) {
        this._mineEscapeBlock();
      }

      return {
        inHole: true,
        shouldMine: !!this.escapeBlockPos,
        escapeBlockPos: this.escapeBlockPos,
      };
    }

    this.escapeBlockPos = null;
    return { inHole: false, shouldMine: false };
  }

  /**
   * Detect if bot is stuck in a hole
   * A hole is: surrounded by dirt/blocks with limited exit paths
   */
  _detectHole(botPos) {
    const bot = this.bot;

    // Check if there's an opening above
    const above = bot.blockAt(botPos.offset(0, 1, 0));
    const wayUp = !above || above.name === 'air' || above.name === 'cave_air';

    if (!wayUp) {
      // Blocked above - might be in a cave/chamber
      const solidCount = this._countSolidBlocksAround(botPos, 2);
      return solidCount >= 5; // More than 5 solid blocks nearby = hole
    }

    // Check if there's a natural path forward
    const forward = botPos.clone().offset(0, 0, 1);
    const forwardBlock = bot.blockAt(forward);

    if (!forwardBlock || forwardBlock.name === 'air') {
      return false; // Can move forward normally
    }

    // Surrounded by blocks = hole
    const solidCount = this._countSolidBlocksAround(botPos, 1.5);
    return solidCount >= 4;
  }

  /**
   * Count solid blocks around position
   */
  _countSolidBlocksAround(pos, radius) {
    const bot = this.bot;
    let count = 0;

    const checks = [
      { x: 1, y: 0, z: 0 },
      { x: -1, y: 0, z: 0 },
      { x: 0, y: 0, z: 1 },
      { x: 0, y: 0, z: -1 },
      { x: 1, y: 0, z: 1 },
      { x: -1, y: 0, z: 1 },
      { x: 1, y: 0, z: -1 },
      { x: -1, y: 0, z: -1 },
    ];

    for (const check of checks) {
      const checkPos = pos.offset(check.x, check.y, check.z);
      const block = bot.blockAt(checkPos);

      if (block && this._isDirtBlock(block.name)) {
        count++;
      }
    }

    return count;
  }

  /**
   * Find the best block to mine for escape
   * Priority: toward target, upward direction, soft blocks
   */
  _findEscapeBlock(botPos, targetPos) {
    const bot = this.bot;

    // Direction toward target
    const toTarget = targetPos.clone().subtract(botPos).normalize();

    // Scan in direction of target, preferring upward + forward
    const candidates = [];

    const scanBlocks = [
      { x: toTarget.x, y: 1, z: toTarget.z }, // Up-forward toward target
      { x: toTarget.x, y: 0, z: toTarget.z }, // Forward toward target
      { x: 0, y: 1, z: 0 }, // Straight up
      { x: toTarget.x * 0.7, y: 1, z: toTarget.z * 0.7 }, // Angled up-forward
      { x: -toTarget.z, y: 1, z: toTarget.x }, // Up-perpendicular
    ];

    for (const offset of scanBlocks) {
      const checkPos = botPos
        .clone()
        .offset(Math.round(offset.x), Math.round(offset.y), Math.round(offset.z));

      const block = bot.blockAt(checkPos);

      if (block && this._isDirtBlock(block.name)) {
        candidates.push({
          pos: block.position,
          name: block.name,
          priority: this._getMinePriority(block.position, botPos, toTarget),
        });
      }
    }

    // Sort by priority and return best
    if (candidates.length > 0) {
      candidates.sort((a, b) => b.priority - a.priority);
      return candidates[0].pos;
    }

    return null;
  }

  /**
   * Calculate mining priority (higher = better)
   */
  _getMinePriority(blockPos, botPos, targetDir) {
    // Prefer upward blocks
    const vertical = blockPos.y - botPos.y;
    const upBonus = vertical > 0 ? vertical * 10 : 0;

    // Prefer blocks in direction of target
    const toBlock = blockPos.clone().subtract(botPos).normalize();
    const alignment = toBlock.dot(targetDir);
    const dirBonus = Math.max(0, alignment) * 5;

    // Prefer closer blocks
    const dist = botPos.distanceTo(blockPos);
    const distBonus = Math.max(0, 3 - dist) * 2;

    return upBonus + dirBonus + distBonus;
  }

  /**
   * Check if this is a breakable dirt block
   */
  _isDirtBlock(name) {
    return DIRT_TYPES.includes(name);
  }

  /**
   * Execute mining
   */
  async _mineEscapeBlock() {
    const bot = this.bot;
    if (!bot?.entity || !this.escapeBlockPos) return;

    const now = Date.now();
    if (now < this.nextMineAt) return;

    try {
      const block = bot.blockAt(this.escapeBlockPos);

      if (!block || !this._isDirtBlock(block.name)) {
        // Block is gone, find another
        this.escapeBlockPos = null;
        return;
      }

      this.mining = true;
      this.nextMineAt = now + 600; // Mine every 600ms (aggressive)

      log('HOLE', `Mining escape block at ${this.escapeBlockPos}`);

      await bot.dig(block, true).catch(() => {});
    } catch (e) {
      log('HOLE', `Mine error: ${e.message}`);
    } finally {
      this.mining = false;
    }
  }

  reset() {
    this.inHole = false;
    this.holeDetectedAt = 0;
    this.escapeBlockPos = null;
    this.mining = false;
  }
}

/**
 * ENHANCED BRAIN INTEGRATION
 * 
 * In brain.js constructor, add:
 * 
 *   const { HoleEscapeSystem } = require('./holeEscape');
 *   this.holeEscape = new HoleEscapeSystem(
 *     () => this.bot,
 *     () => this.inventory
 *   );
 * 
 * In brain.js tick(), add at START (before pathfinding):
 * 
 *   const holeStatus = this.holeEscape.tick(this.target?.position);
 *   if (holeStatus.inHole) {
 *     log('BRAIN', '🕳️  IN HOLE - Mining escape block');
 *     // Skip normal pathfinding, let mining happen
 *     this.move.clearControls();
 *     this.path.clearGoal();
 *     return; // Exit tick early, only mine
 *   }
 */

module.exports = { HoleEscapeSystem, DIRT_TYPES };
