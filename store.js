// JSON file persistence for meal history, vetoes, and current plan
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readJSON(file, fallback) {
  const fp = path.join(DATA_DIR, file);
  if (!fs.existsSync(fp)) return fallback;
  try { return JSON.parse(fs.readFileSync(fp, 'utf8')); }
  catch { return fallback; }
}

function writeJSON(file, data) {
  ensureDir();
  fs.writeFileSync(path.join(DATA_DIR, file), JSON.stringify(data, null, 2));
}

// ── Meal history (rolling 30 days) ──────────────────────────────────────────
function getHistory() {
  const hist = readJSON('history.json', []);
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  return hist.filter(h => h.ts >= cutoff);
}

function addToHistory(codes, weekLabel) {
  const hist = readJSON('history.json', []);
  const ts = Date.now();
  codes.forEach(code => hist.push({ code, ts, week: weekLabel }));
  // keep last 90 days max
  const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
  writeJSON('history.json', hist.filter(h => h.ts >= cutoff));
}

function getRecentCodes(days = 30) {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  return getHistory().filter(h => h.ts >= cutoff).map(h => h.code);
}

// ── Vetoes ──────────────────────────────────────────────────────────────────
function getVetoes() { return readJSON('vetoes.json', []); }
function addVeto(code) {
  const v = getVetoes();
  if (!v.includes(code)) { v.push(code); writeJSON('vetoes.json', v); }
}
function removeVeto(code) {
  writeJSON('vetoes.json', getVetoes().filter(c => c !== code));
}

// ── Current plan (in-progress session) ──────────────────────────────────────
function getCurrentPlan() { return readJSON('current-plan.json', null); }
function saveCurrentPlan(plan) { writeJSON('current-plan.json', plan); }
function clearCurrentPlan() {
  const fp = path.join(DATA_DIR, 'current-plan.json');
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
}

// ── Saved final plans ───────────────────────────────────────────────────────
function getSavedPlans() { return readJSON('saved-plans.json', []); }
function saveFinalPlan(plan) {
  const plans = getSavedPlans();
  plans.unshift(plan);
  if (plans.length > 12) plans.length = 12; // keep last 12 weeks
  writeJSON('saved-plans.json', plans);
}

module.exports = {
  getHistory, addToHistory, getRecentCodes,
  getVetoes, addVeto, removeVeto,
  getCurrentPlan, saveCurrentPlan, clearCurrentPlan,
  getSavedPlans, saveFinalPlan
};
