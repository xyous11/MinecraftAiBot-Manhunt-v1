'use strict';

const C       = require('./config');
const { log } = require('./logger');

const WEAPON_SCORES = new Map([
  ['netherite_sword', 100], ['diamond_sword', 90],  ['iron_sword', 80],
  ['stone_sword', 70],      ['wooden_sword', 60],   ['golden_sword', 50],
  ['netherite_axe', 45],    ['diamond_axe', 40],    ['iron_axe', 35],
  ['stone_axe', 30],        ['wooden_axe', 25],     ['golden_axe', 20],
]);

const ARMOR_TIERS = [
  ['netherite', 600], ['diamond', 500], ['iron', 400],
  ['chainmail', 300], ['golden', 200],  ['leather', 100],
];

const FOOD_SCORES = new Map([
  ['enchanted_golden_apple', 300], ['golden_apple', 200],
  ['cooked_beef', 80],    ['cooked_porkchop', 80], ['pumpkin_pie', 80],
  ['cooked_mutton', 60],  ['cooked_chicken', 60],  ['cooked_salmon', 60],
  ['bread', 50],          ['baked_potato', 50],
  ['apple', 40],          ['carrot', 30],           ['melon_slice', 20],
]);

const SCAFFOLD_NAMES = [
  'dirt', 'gravel', 'sand', 'cobblestone', 'stone', 'netherrack',
  'cobbled_deepslate', 'granite', 'diorite', 'andesite', 'tuff',
  'oak_planks', 'spruce_planks', 'birch_planks', 'jungle_planks',
  'acacia_planks', 'dark_oak_planks', 'mangrove_planks',
  'oak_log', 'spruce_log', 'birch_log', 'jungle_log',
  'acacia_log', 'dark_oak_log',
  'sandstone', 'red_sandstone', 'mossy_cobblestone', 'smooth_stone',
];

const SCAVENGE_SOURCE_NAMES = ['dirt', 'cobblestone'];
const SCAVENGE_SOURCE_SET   = new Set(SCAVENGE_SOURCE_NAMES);

function weaponScore(item) {
  if (!item) return -1;
  for (const [key, score] of WEAPON_SCORES) {
    if (item.name.includes(key)) return score;
  }
  return -1;
}

function isRangedWeapon(item) {
  return !!item && (item.name === 'bow' || item.name === 'crossbow');
}

function armorScore(item) {
  if (!item) return -1;
  for (const [prefix, score] of ARMOR_TIERS) {
    if (item.name.startsWith(prefix)) return score;
  }
  return -1;
}

function armorSlot(item) {
  if (!item) return null;
  const n = item.name;
  if (n.endsWith('_helmet'))     return 'head';
  if (n.endsWith('_chestplate')) return 'torso';
  if (n.endsWith('_leggings'))   return 'legs';
  if (n.endsWith('_boots'))      return 'feet';
  return null;
}

function foodScore(item) {
  return item ? (FOOD_SCORES.get(item.name) ?? -1) : -1;
}

function isNonGearItem(item) {
  if (!item) return false;
  return weaponScore(item) < 0 &&
    armorSlot(item) === null &&
    foodScore(item) < 0 &&
    !['sword','axe','pickaxe','shovel','hoe','bucket','potion','arrow',
      'bow','crossbow','totem','shield'].some(k => item.name.includes(k));
}

class InventoryManager {
  constructor(ctx) {
    this._ctx = ctx;
    this._eating = false;
  }

  get bot() { return this._ctx.bot(); }

  async _safeEquip(item, dest, timeoutMs = 2000) {
    if (!this.bot || !item) return false;
    try {
      await Promise.race([
        this.bot.equip(item, dest),
        new Promise((_, rej) => setTimeout(() => rej(new Error('equip timeout')), timeoutMs)),
      ]);
      return true;
    } catch (_) {
      return false;
    }
  }

  async equipBestWeapon() {
    const b = this.bot;
    if (!b) return;
    const candidates = b.inventory.items().filter(i => weaponScore(i) > -1);
    if (!candidates.length) return;
    candidates.sort((a, z) => weaponScore(z) - weaponScore(a));
    const best = candidates[0];
    if (b.heldItem && weaponScore(b.heldItem) >= weaponScore(best)) return;
    await this._safeEquip(best, 'hand');
    log('ARMOR', `Weapon: ${best.name}`);
  }

  async equipBow() {
    const b = this.bot;
    if (!b) return null;
    const bow = b.inventory.items().find(i => isRangedWeapon(i));
    if (!bow) return null;
    return (await this._safeEquip(bow, 'hand')) ? bow : null;
  }

  async updateArmor() {
    const b = this.bot;
    if (!b) return;
    for (const slot of ['head', 'torso', 'legs', 'feet']) {
      const candidates = b.inventory.items().filter(i => armorSlot(i) === slot);
      if (!candidates.length) continue;
      candidates.sort((a, z) => armorScore(z) - armorScore(a));
      const best = candidates[0];
      const worn = b.inventory.slots[b.getEquipmentDestSlot(slot)];
      if (worn && armorScore(worn) >= armorScore(best)) continue;
      await this._safeEquip(best, slot);
      log('ARMOR', `${slot}: ${best.name}`);
    }
  }

  async equipTotem() {
    const b = this.bot;
    if (!b) return;
    const totem = b.inventory.items().find(i => i.name === 'totem_of_undying');
    if (!totem) return;
    await this._safeEquip(totem, 'off-hand');
    log('ARMOR', 'Totem of undying in off-hand');
  }

  async tryEat() {
    const b = this.bot;
    if (!b || this._eating || b.food >= 20) return;
    if (b.food >= C.eatBelowFood) return;

    const foods = b.inventory.items().filter(i => foodScore(i) > -1);
    if (!foods.length) return;
    foods.sort((a, z) => foodScore(z) - foodScore(a));
    const food = foods[0];

    this._eating = true;
    log('HEALTH', `Eating ${food.name} (food=${b.food})`);
    try {
      await this._safeEquip(food, 'hand');
      await b.consume();
    } catch (_) {
    } finally {
      this._eating = false;
      this.equipBestWeapon().catch(() => {});
    }
  }

  countScaffoldBlocks() {
    const b = this.bot;
    if (!b) return 0;
    return b.inventory.items()
      .filter(i => SCAFFOLD_NAMES.includes(i.name))
      .reduce((sum, i) => sum + i.count, 0);
  }

  findScaffoldBlock() {
    const b = this.bot;
    if (!b) return null;
    for (const name of SCAFFOLD_NAMES) {
      const item = b.inventory.items().find(i => i.name === name);
      if (item) return item;
    }
    return b.inventory.items().find(i => isNonGearItem(i)) || null;
  }

  findByNames(names) {
    const b = this.bot;
    if (!b) return null;
    const set = new Set(names);
    return b.inventory.items().find(i => set.has(i.name)) || null;
  }

  hasArrows() {
    const b = this.bot;
    if (!b) return false;
    return b.inventory.items().some(i => i.name === 'arrow' || i.name.includes('_arrow'));
  }

  get isEating() { return this._eating; }
}

module.exports = {
  InventoryManager,
  weaponScore, isRangedWeapon, armorScore, armorSlot, foodScore,
  SCAFFOLD_NAMES, SCAVENGE_SOURCE_NAMES, SCAVENGE_SOURCE_SET,
};
