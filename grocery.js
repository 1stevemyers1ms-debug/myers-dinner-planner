// Grocery list consolidation with H-E-B department grouping

const PANTRY_STAPLES = new Set([
  'olive oil', 'avocado oil', 'salt', 'pepper', 'black pepper',
  'garlic powder', 'onion powder', 'cumin', 'ground cumin',
  'chili powder', 'paprika', 'smoked paprika',
  'italian seasoning', 'dried oregano', 'dried thyme', 'dried rosemary',
  'gf tamari', 'tamari', 'soy sauce', 'rice vinegar',
  'honey', 'maple syrup', 'cornstarch',
  'jasmine rice', 'long-grain white rice', 'white rice', 'rice',
  'chicken broth', 'vegetable broth'
]);

// H-E-B Dripping Springs aisle map (best-effort)
const HEB_AISLES = {
  'pantry': 'Aisle 3-4',
  'spice': 'Aisle 4',
  'canned': 'Aisle 5',
  'condiment': 'Aisle 6',
  'gf-specialty': 'Aisle 9 (Health Market)',
  'frozen': 'Frozen (Aisle 12-13)',
  'produce': 'Produce Section',
  'protein': 'Meat Department',
  'dairy': 'Dairy Section'
};

/**
 * Build consolidated grocery list from plan slots
 * @param {Object[]} slots - array of { recipe, servings }
 * @param {boolean} includePantry - whether to include pantry staples
 * @returns {Object} grouped grocery list
 */
function buildGroceryList(slots, includePantry = false) {
  const items = {};

  for (const slot of slots) {
    if (!slot.recipe || !slot.recipe.ingredients) continue;
    const scale = (slot.servings || 5) / (slot.recipe.defaultServings || 5);

    for (const ing of slot.recipe.ingredients) {
      if (!includePantry && ing.pantryStaple) continue;
      if (!includePantry && PANTRY_STAPLES.has(ing.name.toLowerCase())) continue;

      const key = normalizeIngredient(ing.name);
      if (!items[key]) {
        items[key] = {
          name: ing.name,
          qty: 0,
          unit: ing.unit,
          dept: ing.dept || 'pantry',
          optional: ing.optional || false,
          recipes: []
        };
      }
      items[key].qty += (ing.qty || 0) * scale;
      items[key].recipes.push(slot.recipe.title);
      // If any recipe has it as required, mark required
      if (!ing.optional) items[key].optional = false;
    }
  }

  // Round quantities nicely
  Object.values(items).forEach(item => {
    item.qty = niceRound(item.qty, item.unit);
    item.recipes = [...new Set(item.recipes)];
  });

  // Group by department
  return groupByDept(items);
}

function normalizeIngredient(name) {
  return name.toLowerCase()
    .replace(/\s*\(.*?\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function niceRound(qty, unit) {
  if (['count', 'clove', 'cloves'].includes(unit)) return Math.ceil(qty);
  if (['lb', 'lbs'].includes(unit)) return Math.ceil(qty * 4) / 4; // quarter-pound
  if (['cup', 'cups'].includes(unit)) return Math.ceil(qty * 4) / 4;
  if (['tbsp', 'tsp'].includes(unit)) return Math.ceil(qty * 2) / 2;
  if (['oz'].includes(unit)) return Math.ceil(qty);
  if (['can', 'cans'].includes(unit)) return Math.ceil(qty);
  return Math.round(qty * 100) / 100;
}

function groupByDept(items) {
  const deptNames = {
    'produce': 'Produce',
    'protein': 'Protein (Meat & Plant-Based)',
    'dairy': 'Refrigerated (Dairy & Dairy-Free)',
    'pantry': 'Pantry & Dry Goods',
    'spice': 'Spices & Seasonings',
    'canned': 'Canned & Jarred',
    'condiment': 'Condiments & Sauces',
    'gf-specialty': 'GF/DF Specialty',
    'frozen': 'Frozen'
  };

  const groups = {};
  Object.values(items).forEach(item => {
    const dept = item.dept || 'pantry';
    const label = deptNames[dept] || dept;
    if (!groups[label]) {
      groups[label] = { aisle: HEB_AISLES[dept] || 'Unknown', items: [] };
    }
    groups[label].items.push(item);
  });

  // Sort items within each group
  Object.values(groups).forEach(g => {
    g.items.sort((a, b) => a.name.localeCompare(b.name));
  });

  return groups;
}

module.exports = { buildGroceryList };
