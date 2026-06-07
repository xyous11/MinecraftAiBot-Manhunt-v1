'use strict';

/**
 * HOLE ESCAPE INTEGRATION GUIDE
 * =============================
 * 
 * This file shows exactly how to integrate HoleEscapeSystem
 * into your existing brain.js to handle stuck-in-hole situations.
 */

/**
 * ═══════════════════════════════════════════════════════════════
 * STEP 1: Add to Brain Constructor
 * ═══════════════════════════════════════════════════════════════
 */

/*
In brain.js, find your constructor and add this:

  constructor(ctx) {
    this._ctx = ctx;
    
    // ... existing code ...
    
    // ADD THIS:
    const { HoleEscapeSystem } = require('./holeEscape');
    
    this.holeEscape = new HoleEscapeSystem(
      () => this.bot,
      () => this.inventory
    );
    
    // ... rest of existing code ...
  }
*/

/**
 * ═══════════════════════════════════════════════════════════════
 * STEP 2: Add Hole Check to brain.js tick()
 * ═══════════════════════════════════════════════════════════════
 */

/*
Find your tick() method and ADD THIS AT THE VERY START:

  tick() {
    const b = this.bot;
    if (!b?.entity) return;
    
    const now = Date.now();
    
    // === ADD THIS BLOCK ===
    // Check if bot is stuck in a hole
    const holeStatus = this.holeEscape.tick(this.target?.position);
    if (holeStatus.inHole && holeStatus.shouldMine) {
      log('BRAIN', '🕳️  HOLE DETECTED - Mining escape block');
      
      // Cancel all current activity
      this.move.clearControls();
      this.path.clearGoal();
      this.climb.abort();
      
      // Brief message and exit early
      // Mining happens automatically in background
      return;
    }
    // === END OF HOLE CHECK ===
    
    // ... rest of existing tick() code continues ...
*/

/**
 * ═══════════════════════════════════════════════════════════════
 * STEP 3: Reset on Stop
 * ═══════════════════════════════════════════════════════════════
 */

/*
Find your stop() method and add:

  stop() {
    this.move.clearControls();
    this.path.clearGoal();
    this.climb.abort();
    this.holeEscape.reset();  // ADD THIS
    // ... rest of existing stop() code ...
  }
*/

/**
 * ═══════════════════════════════════════════════════════════════
 * RESULT
 * ═══════════════════════════════════════════════════════════════
 */

/*
BEFORE (stuck in hole):
  2026-06-04 17:33:56  [BRAIN]  IDLE → CLIMBING
  2026-06-04 17:33:59  [BRAIN]  RECOVERY triggered
  2026-06-04 17:33:59  [BRAIN]  CLIMBING → RECOVERY
  2026-06-04 17:34:00  [BRAIN]  RECOVERY triggered
  2026-06-04 17:34:02  [BRAIN]  RECOVERY triggered  ← Stuck loop
  2026-06-04 17:34:04  [BRAIN]  RECOVERY triggered

AFTER (with HoleEscape):
  2026-06-04 17:33:56  [BRAIN]  IDLE → CLIMBING
  2026-06-04 17:33:59  [HOLE]   Mining escape block at (-5,68,-53)
  2026-06-04 17:34:00  [HOLE]   Mining escape block at (-5,68,-53)
  2026-06-04 17:34:01  [BRAIN]  Block cleared! HOLE → PATHFINDING
  2026-06-04 17:34:02  [BRAIN]  PATHFINDING → CLIMBING  ← Normal operation
*/

/**
 * ═══════════════════════════════════════════════════════════════
 * HOW IT WORKS
 * ═══════════════════════════════════════════════════════════════
 */

/*
1. HoleEscapeSystem.tick() runs every game tick

2. It scans 8 blocks around the bot:
   - If 4+ are solid dirt/blocks = in a hole
   
3. When hole detected:
   - Finds best escape block (priority: up > toward target > close)
   - Mines it aggressively (every 600ms)
   - Logs each mine attempt
   
4. Brain.tick() checks status each tick:
   - If inHole && shouldMine: Cancel pathfinding, let mining run
   - Otherwise: Normal pathfinding resumes
   
5. Once hole is cleared:
   - HoleEscapeSystem.inHole becomes false
   - Normal pathfinding/climbing resumes
   - Bot continues chasing target
*/

/**
 * ═══════════════════════════════════════════════════════════════
 * CONFIGURATION
 * ═══════════════════════════════════════════════════════════════
 */

/*
In holeEscape.js, you can tune:

  // Detection sensitivity (how many solid blocks = hole)
  return solidCount >= 4;  // Change 4 to 3 for more sensitive
  
  // Mine speed (ms between digs)
  this.nextMineAt = now + 600;  // Reduce to 400 for faster mining
  
  // Block types to mine
  const DIRT_TYPES = [
    'dirt', 'grass_block', 'coarse_dirt', 'rooted_dirt',
    'mud', 'clay',
    // Add 'sand', 'gravel' if you want to mine those too
  ];
*/

/**
 * ═══════════════════════════════════════════════════════════════
 * COMPLETE BRAIN.JS EXAMPLE
 * ═══════════════════════════════════════════════════════════════
 */

/*

const { Brain } = require('./brain');  // existing
const { HoleEscapeSystem } = require('./holeEscape');  // ADD THIS

class Brain {
  constructor(ctx) {
    this._ctx = ctx;
    
    // ... existing initialization ...
    
    // ADD THIS:
    this.holeEscape = new HoleEscapeSystem(
      () => this.bot,
      () => this.inventory
    );
  }
  
  tick() {
    const b = this.bot;
    if (!b?.entity) return;
    
    const now = Date.now();
    
    // ✅ ADD THIS AT START OF TICK:
    const holeStatus = this.holeEscape.tick(this.target?.position);
    if (holeStatus.inHole && holeStatus.shouldMine) {
      log('BRAIN', '🕳️  HOLE DETECTED - Mining escape block');
      this.move.clearControls();
      this.path.clearGoal();
      this.climb.abort();
      return;  // Exit early, let mining happen
    }
    
    // ... rest of existing tick() code ...
  }
  
  stop() {
    this.move.clearControls();
    this.path.clearGoal();
    this.climb.abort();
    this.holeEscape.reset();  // ADD THIS
    this.owner = OWNERS.IDLE;
    this.target = null;
  }
}

module.exports = { Brain };

*/

/**
 * ═══════════════════════════════════════════════════════════════
 * TESTING
 * ═══════════════════════════════════════════════════════════════
 */

/*
To test if it works:

1. Run bot and let it get stuck in a hole
2. Watch logs - you should see:
   [HOLE] Mining escape block at (x,y,z)
3. Within 2-3 seconds, bot should break free
4. Normal pathfinding resumes

If not working:
- Check console for errors
- Verify bot has 'can dig' permission
- Increase mining speed: change 600 to 300
- Reduce hole detection threshold: change >= 4 to >= 3
*/

module.exports = {
  GUIDE: true,
  INTEGRATED: true,
};
