import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DEFAULT_DATA_PATH = path.resolve(
  import.meta.dirname,
  '..',
  'data',
  'tracker.json'
);

const DEFAULT_GOALS = {
  dailyCalories: 2000,
  proteinG: 150,
  carbsG: 200,
  fatG: 65,
};

const VALID_MEALS = new Set(['breakfast', 'lunch', 'dinner', 'snack']);

export function todayDateString(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function currentTimeString(now = new Date()) {
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function shiftDate(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function toNumber(val, fallback = 0) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Expected non-negative number, got: ${val}`);
  }
  return Math.round(n * 10) / 10;
}

function normalizeDate(dateStr) {
  const value = (dateStr || todayDateString()).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Invalid date format "${value}". Expected YYYY-MM-DD.`);
  }
  return value;
}

function normalizeMeal(meal) {
  const value = (meal || 'snack').toLowerCase().trim();
  if (!VALID_MEALS.has(value)) {
    throw new Error(
      `Invalid meal "${meal}". Expected one of: breakfast, lunch, dinner, snack.`
    );
  }
  return value;
}

export function createStore(dataPath = DEFAULT_DATA_PATH) {
  function ensureFile() {
    const dir = path.dirname(dataPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(dataPath)) {
      const initial = { goals: { ...DEFAULT_GOALS }, entries: [] };
      fs.writeFileSync(dataPath, JSON.stringify(initial, null, 2), 'utf8');
    }
  }

  function readData() {
    ensureFile();
    const raw = fs.readFileSync(dataPath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      goals: { ...DEFAULT_GOALS, ...(parsed.goals || {}) },
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  }

  function writeData(data) {
    ensureFile();
    const tmpPath = `${dataPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, dataPath);
  }

  function getGoals() {
    return readData().goals;
  }

  function updateGoals(patch = {}) {
    const data = readData();
    const next = { ...data.goals };
    if (patch.dailyCalories !== undefined) {
      next.dailyCalories = toNumber(patch.dailyCalories);
    }
    if (patch.proteinG !== undefined) {
      next.proteinG = toNumber(patch.proteinG);
    }
    if (patch.carbsG !== undefined) {
      next.carbsG = toNumber(patch.carbsG);
    }
    if (patch.fatG !== undefined) {
      next.fatG = toNumber(patch.fatG);
    }
    data.goals = next;
    writeData(data);
    return next;
  }

  function getEntries(filters = {}) {
    const data = readData();
    let results = data.entries;

    if (filters.date) {
      const target = normalizeDate(filters.date);
      results = results.filter((e) => e.date === target);
    } else {
      if (filters.from) {
        const from = normalizeDate(filters.from);
        results = results.filter((e) => e.date >= from);
      }
      if (filters.to) {
        const to = normalizeDate(filters.to);
        results = results.filter((e) => e.date <= to);
      }
    }

    if (filters.meal) {
      const meal = normalizeMeal(filters.meal);
      results = results.filter((e) => e.meal === meal);
    }

    return [...results].sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      if (a.time !== b.time) return b.time.localeCompare(a.time);
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
  }

  function addEntry(input) {
    if (!input || !String(input.name || '').trim()) {
      throw new Error('Food name is required.');
    }
    if (input.calories === undefined || input.calories === null || input.calories === '') {
      throw new Error('Calories value is required.');
    }

    const now = new Date();
    const timestamp = now.toISOString();
    const entry = {
      id: crypto.randomUUID().slice(0, 8),
      date: normalizeDate(input.date),
      time: String(input.time || currentTimeString(now)).trim(),
      meal: normalizeMeal(input.meal),
      name: String(input.name).trim(),
      calories: toNumber(input.calories),
      protein: toNumber(input.protein, 0),
      carbs: toNumber(input.carbs, 0),
      fat: toNumber(input.fat, 0),
      notes: String(input.notes || '').trim(),
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    const data = readData();
    data.entries.push(entry);
    writeData(data);
    return entry;
  }

  function updateEntry(id, patch = {}) {
    const cleanId = String(id || '').trim();
    if (!cleanId) {
      throw new Error('Entry id is required.');
    }

    const data = readData();
    const index = data.entries.findIndex((e) => e.id === cleanId);
    if (index === -1) {
      throw new Error(`Entry "${cleanId}" not found.`);
    }

    const current = data.entries[index];
    const updated = { ...current };

    if (patch.name !== undefined) {
      const name = String(patch.name).trim();
      if (!name) throw new Error('Food name cannot be empty.');
      updated.name = name;
    }
    if (patch.calories !== undefined) updated.calories = toNumber(patch.calories);
    if (patch.protein !== undefined) updated.protein = toNumber(patch.protein, 0);
    if (patch.carbs !== undefined) updated.carbs = toNumber(patch.carbs, 0);
    if (patch.fat !== undefined) updated.fat = toNumber(patch.fat, 0);
    if (patch.date !== undefined) updated.date = normalizeDate(patch.date);
    if (patch.time !== undefined) updated.time = String(patch.time).trim();
    if (patch.meal !== undefined) updated.meal = normalizeMeal(patch.meal);
    if (patch.notes !== undefined) updated.notes = String(patch.notes).trim();

    updated.updatedAt = new Date().toISOString();
    data.entries[index] = updated;
    writeData(data);
    return updated;
  }

  function deleteEntry(id) {
    const cleanId = String(id || '').trim();
    if (!cleanId) {
      throw new Error('Entry id is required.');
    }

    const data = readData();
    const index = data.entries.findIndex((e) => e.id === cleanId);
    if (index === -1) {
      throw new Error(`Entry "${cleanId}" not found.`);
    }

    const [removed] = data.entries.splice(index, 1);
    writeData(data);
    return removed;
  }

  function getSummary({ date, days = 7 } = {}) {
    const targetDate = normalizeDate(date);
    const span = Math.max(1, Math.min(90, Number(days) || 7));
    const data = readData();
    const goals = data.goals;

    const dayEntries = data.entries.filter((e) => e.date === targetDate);
    const totals = dayEntries.reduce(
      (acc, e) => {
        acc.calories += e.calories;
        acc.protein += e.protein || 0;
        acc.carbs += e.carbs || 0;
        acc.fat += e.fat || 0;
        acc.byMeal[e.meal] = (acc.byMeal[e.meal] || 0) + e.calories;
        return acc;
      },
      {
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        byMeal: { breakfast: 0, lunch: 0, dinner: 0, snack: 0 },
      }
    );

    const round = (n) => Math.round(n * 10) / 10;
    totals.calories = round(totals.calories);
    totals.protein = round(totals.protein);
    totals.carbs = round(totals.carbs);
    totals.fat = round(totals.fat);

    const remainingCalories = round(goals.dailyCalories - totals.calories);
    const goalPercent =
      goals.dailyCalories > 0
        ? Math.round((totals.calories / goals.dailyCalories) * 100)
        : 0;

    const history = [];
    for (let i = span - 1; i >= 0; i--) {
      const d = shiftDate(targetDate, -i);
      const entriesForDay = data.entries.filter((e) => e.date === d);
      const dayCals = round(
        entriesForDay.reduce((sum, e) => sum + e.calories, 0)
      );
      history.push({
        date: d,
        calories: dayCals,
        entryCount: entriesForDay.length,
        goalMet: dayCals > 0 && dayCals <= goals.dailyCalories,
      });
    }

    const activeDays = history.filter((d) => d.entryCount > 0);
    const averageCalories =
      activeDays.length > 0
        ? round(
            activeDays.reduce((sum, d) => sum + d.calories, 0) /
              activeDays.length
          )
        : 0;

    return {
      date: targetDate,
      entryCount: dayEntries.length,
      goals,
      totals,
      remainingCalories,
      goalPercent,
      averageCalories,
      history,
    };
  }

  return {
    dataPath,
    getGoals,
    updateGoals,
    getEntries,
    addEntry,
    updateEntry,
    deleteEntry,
    getSummary,
  };
}
