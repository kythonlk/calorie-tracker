const state = {
  date: todayStr(),
  summary: null,
  entries: [],
  connector: null,
  staticMode: false,
};

const STORAGE_KEY = 'calorie-tracker-v1';
const DEFAULT_GOALS = {
  dailyCalories: 2000,
  proteinG: 150,
  carbsG: 200,
  fatG: 65,
};

function readLocalDb() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { goals: { ...DEFAULT_GOALS }, entries: [] };
    const parsed = JSON.parse(raw);
    return {
      goals: { ...DEFAULT_GOALS, ...(parsed.goals || {}) },
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  } catch {
    return { goals: { ...DEFAULT_GOALS }, entries: [] };
  }
}

function writeLocalDb(db) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

function localSummary(date, days = 7) {
  const db = readLocalDb();
  const goals = db.goals;
  const dayEntries = db.entries.filter((e) => e.date === date);
  const round = (n) => Math.round(n * 10) / 10;
  const totals = dayEntries.reduce(
    (acc, e) => {
      acc.calories += Number(e.calories) || 0;
      acc.protein += Number(e.protein) || 0;
      acc.carbs += Number(e.carbs) || 0;
      acc.fat += Number(e.fat) || 0;
      acc.byMeal[e.meal] = (acc.byMeal[e.meal] || 0) + (Number(e.calories) || 0);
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
  totals.calories = round(totals.calories);
  totals.protein = round(totals.protein);
  totals.carbs = round(totals.carbs);
  totals.fat = round(totals.fat);

  const history = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = shiftDate(date, -i);
    const list = db.entries.filter((e) => e.date === d);
    history.push({
      date: d,
      calories: round(list.reduce((s, e) => s + (Number(e.calories) || 0), 0)),
      entryCount: list.length,
    });
  }
  const active = history.filter((d) => d.entryCount > 0);
  const averageCalories = active.length
    ? round(active.reduce((s, d) => s + d.calories, 0) / active.length)
    : 0;

  return {
    date,
    entryCount: dayEntries.length,
    goals,
    totals,
    remainingCalories: round(goals.dailyCalories - totals.calories),
    goalPercent: goals.dailyCalories > 0 ? Math.round((totals.calories / goals.dailyCalories) * 100) : 0,
    averageCalories,
    history,
  };
}

function handleStaticApi(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const parsed = new URL(url, window.location.href);
  const pathname = parsed.pathname.replace(/^.*(?=\/api\/)/, '');
  const body = options.body ? JSON.parse(options.body) : {};
  const db = readLocalDb();

  if (method === 'GET' && pathname === '/api/summary') {
    return localSummary(parsed.searchParams.get('date') || todayStr(), Number(parsed.searchParams.get('days')) || 7);
  }
  if (method === 'GET' && pathname === '/api/entries') {
    const date = parsed.searchParams.get('date');
    return { entries: db.entries.filter((e) => !date || e.date === date) };
  }
  if (method === 'POST' && pathname === '/api/entries') {
    const now = new Date();
    const entry = {
      id: Math.random().toString(36).slice(2, 10),
      date: body.date || todayStr(),
      time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      meal: body.meal || 'snack',
      name: String(body.name || '').trim(),
      calories: Number(body.calories) || 0,
      protein: Number(body.protein) || 0,
      carbs: Number(body.carbs) || 0,
      fat: Number(body.fat) || 0,
      notes: String(body.notes || '').trim(),
    };
    db.entries.unshift(entry);
    writeLocalDb(db);
    return { entry };
  }
  if (pathname.startsWith('/api/entries/')) {
    const id = decodeURIComponent(pathname.split('/').pop());
    const idx = db.entries.findIndex((e) => e.id === id);
    if (idx === -1) throw new Error('Entry not found');
    if (method === 'PATCH') {
      db.entries[idx] = { ...db.entries[idx], ...body };
      writeLocalDb(db);
      return { entry: db.entries[idx] };
    }
    if (method === 'DELETE') {
      const [deleted] = db.entries.splice(idx, 1);
      writeLocalDb(db);
      return { deleted };
    }
  }
  if (method === 'PUT' && pathname === '/api/goals') {
    db.goals = { ...db.goals, ...body };
    writeLocalDb(db);
    return { goals: db.goals };
  }
  if (method === 'GET' && pathname === '/api/connector') {
    return {
      mcp: {
        apiKeyRequired: false,
        configSnippet: {
          mcpServers: {
            'calorie-tracker': {
              command: 'node',
              args: ['/path/to/calorie-tracker/src/mcp.js'],
            },
          },
        },
        tools: [
          { name: 'view_entries', description: 'View logged food entries by date or meal.' },
          { name: 'log_food', description: 'Log a new food entry with calories and macros.' },
          { name: 'update_food', description: 'Update an existing food entry by ID.' },
          { name: 'delete_food', description: 'Delete a food entry by ID.' },
          { name: 'get_summary', description: 'Get daily & 7-day calorie/macro summary.' },
          { name: 'set_goals', description: 'Update daily calorie and macro goals.' },
        ],
      },
      inAppAiEstimator: { apiKeyRequired: true, configured: false },
    };
  }
  if (method === 'POST' && pathname === '/api/gemini/estimate') {
    throw new Error('Static GitHub Pages mode: run locally (npm start) with GEMINI_API_KEY for AI estimation, or use the Gemini MCP Connector locally with no API key.');
  }
  throw new Error('Unsupported static route');
}

function todayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftDate(dateStr, delta) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => el.classList.add('hidden'), 2800);
}

async function detectBackend() {
  try {
    const res = await fetch('./api/health');
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) {
      state.staticMode = true;
    }
  } catch {
    state.staticMode = true;
  }
}

async function api(url, options = {}) {
  if (state.staticMode) {
    return handleStaticApi(url, options);
  }
  const res = await fetch(`.${url}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Request failed');
  }
  return data;
}

async function loadData() {
  const [summary, entriesRes] = await Promise.all([
    api(`/api/summary?date=${encodeURIComponent(state.date)}&days=7`),
    api(`/api/entries?date=${encodeURIComponent(state.date)}`),
  ]);
  state.summary = summary;
  state.entries = entriesRes.entries;
  renderSummary();
  renderEntries();
  renderTrend();
}

async function loadConnector() {
  const data = await api('/api/connector');
  state.connector = data;

  document.getElementById('mcp-config-code').textContent = JSON.stringify(
    data.mcp.configSnippet,
    null,
    2
  );

  const toolsList = document.getElementById('mcp-tools-list');
  toolsList.innerHTML = '';
  for (const t of data.mcp.tools) {
    const li = document.createElement('li');
    li.innerHTML = `<strong>${escapeHtml(t.name)}</strong>: ${escapeHtml(t.description)}`;
    toolsList.appendChild(li);
  }

  const badge = document.getElementById('api-key-badge');
  const status = document.getElementById('api-key-status');
  const aiHint = document.getElementById('ai-hint');

  if (data.inAppAiEstimator.configured) {
    badge.textContent = 'Configured';
    badge.className = 'badge badge-green';
    status.textContent = 'GEMINI_API_KEY is configured. In-app AI estimation is ready.';
    aiHint.textContent = 'GEMINI_API_KEY active — click Estimate to auto-fill calories & macros.';
  } else {
    badge.textContent = 'Not Set (Optional)';
    badge.className = 'badge badge-neutral';
    status.textContent =
      'GEMINI_API_KEY is not set. You still have full Gemini access via the MCP Connector with zero API key.';
    aiHint.textContent =
      'Optional: set GEMINI_API_KEY in .env to enable in-app estimation (not needed for MCP Connector).';
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderSummary() {
  const s = state.summary;
  if (!s) return;

  document.getElementById('total-calories').textContent = s.totals.calories;
  document.getElementById('goal-calories').textContent = s.goals.dailyCalories;

  const remEl = document.getElementById('remaining-calories');
  if (s.remainingCalories >= 0) {
    remEl.textContent = `${s.remainingCalories} kcal remaining`;
    remEl.classList.remove('over');
  } else {
    remEl.textContent = `${Math.abs(s.remainingCalories)} kcal over goal`;
    remEl.classList.add('over');
  }

  const fillEl = document.getElementById('calorie-progress');
  fillEl.style.width = `${Math.min(100, s.goalPercent)}%`;
  fillEl.classList.toggle('over', s.remainingCalories < 0);

  updateMacro('protein', s.totals.protein, s.goals.proteinG);
  updateMacro('carbs', s.totals.carbs, s.goals.carbsG);
  updateMacro('fat', s.totals.fat, s.goals.fatG);

  const mealsEl = document.getElementById('meal-breakdown');
  mealsEl.innerHTML = ['breakfast', 'lunch', 'dinner', 'snack']
    .map(
      (m) =>
        `<span class="meal-pill">${m}: <strong>${s.totals.byMeal[m] || 0}</strong> kcal</span>`
    )
    .join('');
}

function updateMacro(name, val, goal) {
  document.getElementById(`${name}-val`).textContent = `${val} / ${goal}g`;
  const pct = goal > 0 ? Math.min(100, Math.round((val / goal) * 100)) : 0;
  document.getElementById(`${name}-bar`).style.width = `${pct}%`;
}

function renderEntries() {
  const list = document.getElementById('entries-list');
  document.getElementById('entry-count').textContent = `${state.entries.length} entries`;

  if (state.entries.length === 0) {
    list.innerHTML = `<p class="muted">No food logged for ${escapeHtml(state.date)} yet.</p>`;
    return;
  }

  list.innerHTML = '';
  for (const e of state.entries) {
    const item = document.createElement('div');
    item.className = 'entry-item';
    item.innerHTML = `
      <div>
        <div class="entry-title">${escapeHtml(e.name)}</div>
        <div class="entry-meta">
          ${escapeHtml(e.meal)} · ${escapeHtml(e.time || '')} · P ${e.protein}g / C ${e.carbs}g / F ${e.fat}g
          ${e.notes ? `· ${escapeHtml(e.notes)}` : ''}
        </div>
      </div>
      <div class="entry-right">
        <span class="entry-kcal">${e.calories} kcal</span>
        <button class="btn btn-ghost btn-sm" data-edit="${escapeHtml(e.id)}">Edit</button>
        <button class="btn btn-ghost btn-sm" data-delete="${escapeHtml(e.id)}">✕</button>
      </div>
    `;
    list.appendChild(item);
  }
}

function renderTrend() {
  const s = state.summary;
  if (!s) return;
  document.getElementById('avg-calories').textContent = `Avg: ${s.averageCalories} kcal/day`;

  const chart = document.getElementById('trend-chart');
  chart.innerHTML = '';
  const maxVal = Math.max(
    s.goals.dailyCalories,
    ...s.history.map((d) => d.calories),
    100
  );

  for (const day of s.history) {
    const heightPct = Math.round((day.calories / maxVal) * 100);
    const over = day.calories > s.goals.dailyCalories;
    const col = document.createElement('div');
    col.className = 'trend-col';
    col.innerHTML = `
      <span class="trend-kcal">${day.calories || ''}</span>
      <div class="trend-bar-wrap" title="${day.date}: ${day.calories} kcal">
        <div class="trend-bar ${over ? 'over' : ''}" style="height: ${heightPct}%"></div>
      </div>
      <span class="trend-day">${day.date.slice(5)}</span>
    `;
    chart.appendChild(col);
  }
}

function resetForm() {
  document.getElementById('editing-id').value = '';
  document.getElementById('food-form').reset();
  document.getElementById('form-title').textContent = 'Log Food';
  document.getElementById('submit-food-btn').textContent = 'Add Entry';
  document.getElementById('cancel-edit-btn').classList.add('hidden');
}

function startEdit(entry) {
  document.getElementById('editing-id').value = entry.id;
  document.getElementById('food-name').value = entry.name;
  document.getElementById('food-calories').value = entry.calories;
  document.getElementById('food-meal').value = entry.meal;
  document.getElementById('food-protein').value = entry.protein || '';
  document.getElementById('food-carbs').value = entry.carbs || '';
  document.getElementById('food-fat').value = entry.fat || '';
  document.getElementById('food-notes').value = entry.notes || '';
  document.getElementById('form-title').textContent = 'Edit Entry';
  document.getElementById('submit-food-btn').textContent = 'Save Changes';
  document.getElementById('cancel-edit-btn').classList.remove('hidden');
}

function setupEvents() {
  const datePicker = document.getElementById('date-picker');
  datePicker.value = state.date;

  datePicker.addEventListener('change', () => {
    state.date = datePicker.value || todayStr();
    loadData();
  });

  document.getElementById('prev-day').addEventListener('click', () => {
    state.date = shiftDate(state.date, -1);
    datePicker.value = state.date;
    loadData();
  });

  document.getElementById('next-day').addEventListener('click', () => {
    state.date = shiftDate(state.date, 1);
    datePicker.value = state.date;
    loadData();
  });

  document.getElementById('today-btn').addEventListener('click', () => {
    state.date = todayStr();
    datePicker.value = state.date;
    loadData();
  });

  document.getElementById('toggle-connector').addEventListener('click', () => {
    document.getElementById('connector-panel').classList.toggle('hidden');
  });

  document.getElementById('close-connector').addEventListener('click', () => {
    document.getElementById('connector-panel').classList.add('hidden');
  });

  document.getElementById('copy-mcp-config').addEventListener('click', async () => {
    const code = document.getElementById('mcp-config-code').textContent;
    await navigator.clipboard.writeText(code);
    showToast('MCP config copied to clipboard');
  });

  document.getElementById('cancel-edit-btn').addEventListener('click', resetForm);

  document.getElementById('food-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const editingId = document.getElementById('editing-id').value;
    const payload = {
      name: document.getElementById('food-name').value,
      calories: Number(document.getElementById('food-calories').value),
      meal: document.getElementById('food-meal').value,
      protein: Number(document.getElementById('food-protein').value || 0),
      carbs: Number(document.getElementById('food-carbs').value || 0),
      fat: Number(document.getElementById('food-fat').value || 0),
      notes: document.getElementById('food-notes').value,
      date: state.date,
    };

    try {
      if (editingId) {
        await api(`/api/entries/${encodeURIComponent(editingId)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        showToast('Entry updated');
      } else {
        await api('/api/entries', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('Food logged');
      }
      resetForm();
      await loadData();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('entries-list').addEventListener('click', async (ev) => {
    const editId = ev.target.getAttribute('data-edit');
    if (editId) {
      const entry = state.entries.find((e) => e.id === editId);
      if (entry) startEdit(entry);
      return;
    }

    const delId = ev.target.getAttribute('data-delete');
    if (delId) {
      try {
        await api(`/api/entries/${encodeURIComponent(delId)}`, {
          method: 'DELETE',
        });
        showToast('Entry deleted');
        await loadData();
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  document.getElementById('edit-goals-btn').addEventListener('click', () => {
    const g = state.summary?.goals;
    if (!g) return;
    document.getElementById('goal-input-calories').value = g.dailyCalories;
    document.getElementById('goal-input-protein').value = g.proteinG;
    document.getElementById('goal-input-carbs').value = g.carbsG;
    document.getElementById('goal-input-fat').value = g.fatG;
    document.getElementById('goals-modal').classList.remove('hidden');
  });

  document.getElementById('close-goals-btn').addEventListener('click', () => {
    document.getElementById('goals-modal').classList.add('hidden');
  });

  document.getElementById('goals-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await api('/api/goals', {
        method: 'PUT',
        body: JSON.stringify({
          dailyCalories: Number(document.getElementById('goal-input-calories').value),
          proteinG: Number(document.getElementById('goal-input-protein').value),
          carbsG: Number(document.getElementById('goal-input-carbs').value),
          fatG: Number(document.getElementById('goal-input-fat').value),
        }),
      });
      document.getElementById('goals-modal').classList.add('hidden');
      showToast('Goals saved');
      await loadData();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('ai-estimate-btn').addEventListener('click', async () => {
    const desc = document.getElementById('ai-description').value.trim();
    if (!desc) {
      showToast('Enter a food description first');
      return;
    }
    try {
      const res = await api('/api/gemini/estimate', {
        method: 'POST',
        body: JSON.stringify({ description: desc }),
      });
      const est = res.estimate;
      document.getElementById('food-name').value = est.name || desc;
      document.getElementById('food-calories').value = est.calories ?? '';
      document.getElementById('food-meal').value = est.meal || 'snack';
      document.getElementById('food-protein').value = est.protein ?? 0;
      document.getElementById('food-carbs').value = est.carbs ?? 0;
      document.getElementById('food-fat').value = est.fat ?? 0;
      showToast('Estimated! Review and click Add Entry.');
    } catch (err) {
      showToast(err.message);
    }
  });
}

setupEvents();
detectBackend()
  .then(() => Promise.all([loadData(), loadConnector()]))
  .catch((err) => showToast(err.message));
