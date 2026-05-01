const express = require('express');
const path = require('path');
const store = require('./store');
const { selectRecipes, getSwapCandidates } = require('./selection');
const { buildGroceryList } = require('./grocery');
const recipes = require('./recipes-data');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Trust proxy on cloud hosts (Render, etc.)
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// ── Home ────────────────────────────────────────────────────────────────────
app.get('/', (req, res) => {
  const recentPlans = store.getSavedPlans().slice(0, 5);
  res.render('home', { recentPlans });
});

// ── Step 1: Intake Questions ────────────────────────────────────────────────
app.get('/plan/new', (req, res) => {
  res.render('step1');
});

// ── Step 2: Generate & Review ───────────────────────────────────────────────
app.post('/plan/propose', (req, res) => {
  const body = req.body;
  const count = parseInt(body.count) || 7;
  const testRun = body.testRun === 'on';

  // Build days array
  const allDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const skippedDays = body.skippedDays
    ? (Array.isArray(body.skippedDays) ? body.skippedDays : [body.skippedDays])
    : [];
  const activeDays = allDays.filter(d => !skippedDays.includes(d));

  const days = [];
  for (let i = 0; i < Math.min(count, activeDays.length); i++) {
    const day = activeDays[i];
    const servings = parseInt(body[`servings_${day}`]) || 5;
    const constraint = body[`constraint_${day}`] || '';
    days.push({ day, servings, constraint });
  }

  const requests = (body.requests || '').split('\n').filter(Boolean);
  const sessionVetoes = body.vetoes ? body.vetoes.split(',').map(s => s.trim()).filter(Boolean) : [];

  // Select recipes
  const slots = selectRecipes({ count, days, requests, vetoes: sessionVetoes, testRun });

  // Add status to each slot
  const planSlots = slots.map(s => ({
    ...s,
    status: 'pending' // pending | approved | vetoed
  }));

  const plan = {
    slots: planSlots,
    testRun,
    requests,
    createdAt: new Date().toISOString(),
    weekLabel: `Week of ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`
  };

  store.saveCurrentPlan(plan);
  res.redirect('/plan/review');
});

app.get('/plan/review', (req, res) => {
  const plan = store.getCurrentPlan();
  if (!plan) return res.redirect('/plan/new');
  res.render('step2', { plan, recipes });
});

// ── API: Approve / Swap / Veto ──────────────────────────────────────────────
app.post('/api/approve', (req, res) => {
  const { slotIndex } = req.body;
  const plan = store.getCurrentPlan();
  if (!plan) return res.status(400).json({ error: 'No active plan' });

  plan.slots[slotIndex].status = 'approved';
  store.saveCurrentPlan(plan);
  res.json({ ok: true, slot: plan.slots[slotIndex] });
});

app.post('/api/swap', (req, res) => {
  const { slotIndex, newCode } = req.body;
  const plan = store.getCurrentPlan();
  if (!plan) return res.status(400).json({ error: 'No active plan' });

  const newRecipe = recipes.find(r => r.code === newCode);
  if (!newRecipe) return res.status(400).json({ error: 'Recipe not found' });

  plan.slots[slotIndex].recipe = newRecipe;
  plan.slots[slotIndex].status = 'approved';
  store.saveCurrentPlan(plan);
  res.json({ ok: true, slot: plan.slots[slotIndex] });
});

app.post('/api/veto', (req, res) => {
  const { slotIndex } = req.body;
  const plan = store.getCurrentPlan();
  if (!plan) return res.status(400).json({ error: 'No active plan' });

  const vetoedCode = plan.slots[slotIndex].recipe.code;
  store.addVeto(vetoedCode);

  // Auto-pick a replacement
  const candidates = getSwapCandidates(vetoedCode, plan.slots[slotIndex].recipe.proteinType);
  if (candidates.length > 0) {
    plan.slots[slotIndex].recipe = candidates[0];
    plan.slots[slotIndex].status = 'pending';
  }

  store.saveCurrentPlan(plan);
  res.json({ ok: true, slot: plan.slots[slotIndex], vetoedCode });
});

app.post('/api/get-swaps', (req, res) => {
  const { currentCode, proteinType } = req.body;
  const candidates = getSwapCandidates(currentCode, proteinType);
  res.json({ candidates: candidates.map(r => ({ code: r.code, title: r.title, proteinType: r.proteinType, cookTime: r.cookTime, description: r.description })) });
});

// ── Step 3: Finalize ────────────────────────────────────────────────────────
app.post('/plan/finalize', (req, res) => {
  const plan = store.getCurrentPlan();
  if (!plan) return res.redirect('/plan/new');

  // Log to history unless test run
  if (!plan.testRun) {
    const codes = plan.slots.filter(s => s.recipe).map(s => s.recipe.code);
    store.addToHistory(codes, plan.weekLabel);
  }

  // Build grocery list
  plan.grocery = buildGroceryList(plan.slots);

  // Save final plan
  store.saveFinalPlan(plan);
  store.clearCurrentPlan();

  res.redirect('/plan/final');
});

app.get('/plan/final', (req, res) => {
  // Load the most recent saved plan
  const plans = store.getSavedPlans();
  const plan = plans.length > 0 ? plans[0] : null;
  if (!plan) return res.redirect('/');
  res.render('step3', { plan });
});

// ── History ─────────────────────────────────────────────────────────────────
app.get('/history', (req, res) => {
  const history = store.getHistory();
  const vetoes = store.getVetoes();
  const savedPlans = store.getSavedPlans();
  const recipeMap = {};
  recipes.forEach(r => { recipeMap[r.code] = r; });
  res.render('history', { history, vetoes, savedPlans, recipeMap });
});

app.post('/api/remove-veto', (req, res) => {
  store.removeVeto(req.body.code);
  res.json({ ok: true });
});

// ── Start ───────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🍽️  Myers Dinner Planner running at http://localhost:${PORT}`);
});
