// Recipe selection algorithm
const recipes = require('./recipes-data');
const store = require('./store');

// Cuisine classification to avoid back-to-back same-region meals
const CUISINE_MAP = {
  P01: 'mexican', P02: 'asian', P03: 'mediterranean', P04: 'asian',
  P05: 'mexican', P06: 'mediterranean', P07: 'american', P08: 'asian',
  P09: 'american', P10: 'mexican', P11: 'asian', P12: 'american',
  P13: 'mediterranean', P14: 'mexican', P15: 'american', P16: 'asian',
  P17: 'mediterranean', P18: 'latin', P19: 'american', P20: 'american',
  B01: 'asian', B02: 'mexican', B03: 'asian', B04: 'american',
  B05: 'american', B06: 'latin', B07: 'asian', B08: 'mexican',
  K01: 'american', K02: 'american', K03: 'asian', K04: 'mexican',
  K05: 'american', K06: 'american', K07: 'latin',
  V01: 'mexican', V02: 'asian', V03: 'mexican', V04: 'american',
  V05: 'asian', V06: 'mediterranean', V07: 'mediterranean', V08: 'asian',
  V09: 'mediterranean', V10: 'american'
};

function getCuisine(code) {
  return CUISINE_MAP[code] || 'american';
}

// Shuffle helper
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Select recipes for the week.
 * @param {Object} opts
 * @param {number} opts.count - number of dinners to plan
 * @param {Object[]} opts.days - array of { day, servings, constraint } per slot
 * @param {string[]} opts.requests - user requests/preferences
 * @param {string[]} opts.vetoes - recipe codes user vetoed this session
 * @param {boolean} opts.testRun - if true, don't use history
 * @returns {Object[]} selected recipes with day assignments
 */
function selectRecipes(opts) {
  const { count, days, requests = [], vetoes = [] } = opts;

  // Get recent codes (14-day hard block, 30-day soft avoid)
  const recent14 = new Set(store.getRecentCodes(14));
  const recent30 = new Set(store.getRecentCodes(30));
  const vetoSet = new Set([...store.getVetoes(), ...vetoes]);

  // Filter eligible recipes
  let eligible = recipes.filter(r => {
    if (r.status === 'treat') return false; // never auto-select treats
    if (vetoSet.has(r.code)) return false;
    if (recent14.has(r.code)) return false; // hard 14-day block
    return true;
  });

  // Separate by protein type
  const byType = { poultry: [], beef: [], pork: [], vegetarian: [] };
  eligible.forEach(r => {
    if (byType[r.proteinType]) byType[r.proteinType].push(r);
  });

  // Shuffle each pool
  Object.keys(byType).forEach(k => { byType[k] = shuffle(byType[k]); });

  // Target distribution: 60% poultry, 20% veg, 20% beef/pork
  const poultryCount = Math.round(count * 0.6);
  const vegCount = Math.max(1, Math.round(count * 0.2));
  const meatCount = count - poultryCount - vegCount;

  // Build selection with preference for non-30-day-repeat
  function pick(pool, n) {
    // Prefer recipes not in 30-day history
    const fresh = pool.filter(r => !recent30.has(r.code));
    const stale = pool.filter(r => recent30.has(r.code));
    const ordered = [...fresh, ...stale];
    return ordered.slice(0, n);
  }

  let selected = [];
  selected.push(...pick(byType.poultry, poultryCount));
  selected.push(...pick(byType.vegetarian, vegCount));

  // Split beef/pork roughly evenly
  const beefCount = Math.ceil(meatCount / 2);
  const porkCount = meatCount - beefCount;
  selected.push(...pick(byType.beef, beefCount));
  selected.push(...pick(byType.pork, porkCount));

  // If we don't have enough, fill from any remaining
  if (selected.length < count) {
    const usedCodes = new Set(selected.map(r => r.code));
    const remaining = eligible.filter(r => !usedCodes.has(r.code));
    const need = count - selected.length;
    selected.push(...shuffle(remaining).slice(0, need));
  }

  // Trim to count
  selected = selected.slice(0, count);

  // Match constraints to days, then reorder for cuisine diversity
  const result = matchToSlots(selected, days);
  return result;
}

/**
 * Match selected recipes to day slots based on constraints,
 * then reorder to avoid consecutive same-cuisine meals.
 */
function matchToSlots(selected, days) {
  const assigned = [];
  const unassigned = [...selected];

  // First pass: match constrained days
  for (const day of days) {
    if (!day.constraint) continue;
    const c = day.constraint.toLowerCase();
    let bestIdx = -1;

    if (c.includes('quick') || c.includes('20 min') || c.includes('fast')) {
      bestIdx = unassigned.findIndex(r => r.cookTime <= 25);
    } else if (c.includes('slow cooker') || c.includes('crockpot')) {
      bestIdx = unassigned.findIndex(r => r.flags.slowCooker);
    } else if (c.includes('instant pot') || c.includes('pressure')) {
      bestIdx = unassigned.findIndex(r => r.flags.instantPot);
    } else if (c.includes('grill')) {
      bestIdx = unassigned.findIndex(r => r.flags.grillable);
    }

    if (bestIdx >= 0) {
      assigned.push({ ...day, recipe: unassigned.splice(bestIdx, 1)[0] });
    }
  }

  // Second pass: fill remaining days
  const assignedDays = new Set(assigned.map(a => a.day));
  for (const day of days) {
    if (assignedDays.has(day.day)) continue;
    if (unassigned.length === 0) break;
    assigned.push({ ...day, recipe: unassigned.shift() });
  }

  // Sort by day order
  const dayOrder = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  assigned.sort((a, b) => dayOrder.indexOf(a.day) - dayOrder.indexOf(b.day));

  // Reorder recipes across slots to avoid consecutive same-cuisine meals
  // (keep day/servings/constraints fixed, shuffle recipe assignments)
  spreadCuisines(assigned);

  return assigned;
}

/**
 * Swap recipe assignments between slots to avoid back-to-back same cuisine.
 * Keeps day metadata fixed, only moves recipe references.
 * Slots with constraints are locked and will not have their recipe swapped.
 */
function spreadCuisines(slots) {
  if (slots.length <= 2) return;

  const locked = new Set();
  slots.forEach((s, i) => { if (s.constraint) locked.add(i); });

  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
    for (let i = 1; i < slots.length; i++) {
      const prevCuisine = getCuisine(slots[i - 1].recipe.code);
      const curCuisine = getCuisine(slots[i].recipe.code);
      if (prevCuisine !== curCuisine) continue;
      if (locked.has(i)) continue; // don't move constrained slots

      let swapped = false;
      for (let j = i + 1; j < slots.length; j++) {
        if (locked.has(j)) continue;
        const jCuisine = getCuisine(slots[j].recipe.code);
        if (jCuisine === curCuisine) continue;
        const jPrev = j > 0 ? getCuisine(slots[j - 1].recipe.code) : null;
        const jNext = j < slots.length - 1 ? getCuisine(slots[j + 1].recipe.code) : null;
        if (curCuisine !== jPrev && curCuisine !== jNext) {
          const tmp = slots[i].recipe;
          slots[i].recipe = slots[j].recipe;
          slots[j].recipe = tmp;
          swapped = true;
          improved = true;
          break;
        }
      }
      if (!swapped) {
        for (let j = 0; j < i - 1; j++) {
          if (locked.has(j)) continue;
          const jCuisine = getCuisine(slots[j].recipe.code);
          if (jCuisine === curCuisine) continue;
          const jPrev = j > 0 ? getCuisine(slots[j - 1].recipe.code) : null;
          const jNext = j < slots.length - 1 ? getCuisine(slots[j + 1].recipe.code) : null;
          if (curCuisine !== jPrev && curCuisine !== jNext) {
            const tmp = slots[i].recipe;
            slots[i].recipe = slots[j].recipe;
            slots[j].recipe = tmp;
            improved = true;
            break;
          }
        }
      }
    }
    if (!improved) break;
  }
}

/**
 * Get swap candidates for a recipe slot
 */
function getSwapCandidates(currentCode, proteinType) {
  const recent14 = new Set(store.getRecentCodes(14));
  const vetoSet = new Set(store.getVetoes());

  // Get current plan codes to avoid duplicates within the week
  const plan = store.getCurrentPlan();
  const planCodes = new Set();
  if (plan && plan.slots) {
    plan.slots.forEach(s => { if (s.recipe) planCodes.add(s.recipe.code); });
  }

  return recipes.filter(r => {
    if (r.code === currentCode) return false;
    if (r.status === 'treat') return false;
    if (vetoSet.has(r.code)) return false;
    if (recent14.has(r.code)) return false;
    if (planCodes.has(r.code)) return false;
    return true;
  }).sort((a, b) => {
    // Prefer same protein type, then by kid-friendly
    if (a.proteinType === proteinType && b.proteinType !== proteinType) return -1;
    if (b.proteinType === proteinType && a.proteinType !== proteinType) return 1;
    if (a.flags.kidFriendly && !b.flags.kidFriendly) return -1;
    if (b.flags.kidFriendly && !a.flags.kidFriendly) return 1;
    return 0;
  }).slice(0, 10);
}

module.exports = { selectRecipes, getSwapCandidates };
