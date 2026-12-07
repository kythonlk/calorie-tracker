const KV_KEY = 'tracker_data_v1';

const DEFAULT_GOALS = {
  dailyCalories: 2000,
  proteinG: 150,
  carbsG: 200,
  fatG: 65,
};

const VALID_MEALS = new Set(['breakfast', 'lunch', 'dinner', 'snack']);

const MCP_TOOLS = [
  {
    name: 'view_entries',
    description:
      'View logged food entries. Filter by exact date (YYYY-MM-DD, defaults to today if no range is given), date range (from/to), or meal type.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Date in YYYY-MM-DD format.' },
        from: { type: 'string', description: 'Start date (YYYY-MM-DD).' },
        to: { type: 'string', description: 'End date (YYYY-MM-DD).' },
        meal: { type: 'string', enum: ['breakfast', 'lunch', 'dinner', 'snack'] },
      },
    },
  },
  {
    name: 'log_food',
    description: 'Log a new food or drink entry with calories and optional macros.',
    inputSchema: {
      type: 'object',
      required: ['name', 'calories'],
      properties: {
        name: { type: 'string', description: 'Food or meal description.' },
        calories: { type: 'number', description: 'Calories (kcal).' },
        meal: { type: 'string', enum: ['breakfast', 'lunch', 'dinner', 'snack'] },
        protein: { type: 'number', description: 'Protein in grams.' },
        carbs: { type: 'number', description: 'Carbs in grams.' },
        fat: { type: 'number', description: 'Fat in grams.' },
        date: { type: 'string', description: 'Date in YYYY-MM-DD format.' },
        time: { type: 'string', description: 'Time in HH:MM format.' },
        notes: { type: 'string', description: 'Optional notes.' },
      },
    },
  },
  {
    name: 'update_food',
    description: 'Update an existing calorie entry by its ID.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        calories: { type: 'number' },
        meal: { type: 'string', enum: ['breakfast', 'lunch', 'dinner', 'snack'] },
        protein: { type: 'number' },
        carbs: { type: 'number' },
        fat: { type: 'number' },
        date: { type: 'string' },
        time: { type: 'string' },
        notes: { type: 'string' },
      },
    },
  },
  {
    name: 'delete_food',
    description: 'Delete a logged food entry by its ID.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
      },
    },
  },
  {
    name: 'get_summary',
    description:
      'Get a calorie and macro summary for a date (defaults to today), remaining calories against daily goal, meal breakdown, and multi-day history.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Target date (YYYY-MM-DD).' },
        days: { type: 'number', description: 'History days (1-90, default 7).' },
      },
    },
  },
  {
    name: 'set_goals',
    description: 'Update daily calorie and macro targets.',
    inputSchema: {
      type: 'object',
      properties: {
        dailyCalories: { type: 'number' },
        proteinG: { type: 'number' },
        carbsG: { type: 'number' },
        fatG: { type: 'number' },
      },
    },
  },
];

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id',
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function todayStr(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function currentTimeStr(now = new Date()) {
  return now.toISOString().slice(11, 16);
}

function shiftDate(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function toNum(val, fallback = 0) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Expected non-negative number, got: ${val}`);
  }
  return Math.round(n * 10) / 10;
}

function normalizeDate(dateStr) {
  const v = (dateStr || todayStr()).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    throw new Error(`Invalid date format "${v}". Expected YYYY-MM-DD.`);
  }
  return v;
}

function normalizeMeal(meal) {
  const v = (meal || 'snack').toLowerCase().trim();
  if (!VALID_MEALS.has(v)) {
    throw new Error(`Invalid meal "${meal}". Expected breakfast, lunch, dinner, or snack.`);
  }
  return v;
}

async function readDb(kv) {
  const raw = await kv.get(KV_KEY, 'json');
  if (!raw || typeof raw !== 'object') {
    return { goals: { ...DEFAULT_GOALS }, entries: [] };
  }
  return {
    goals: { ...DEFAULT_GOALS, ...(raw.goals || {}) },
    entries: Array.isArray(raw.entries) ? raw.entries : [],
  };
}

async function writeDb(kv, data) {
  await kv.put(KV_KEY, JSON.stringify(data));
}

function filterEntries(entries, filters = {}) {
  let results = entries;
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

function computeSummary(db, { date, days = 7 } = {}) {
  const targetDate = normalizeDate(date);
  const span = Math.max(1, Math.min(90, Number(days) || 7));
  const goals = db.goals;
  const dayEntries = db.entries.filter((e) => e.date === targetDate);
  const round = (n) => Math.round(n * 10) / 10;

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
  totals.calories = round(totals.calories);
  totals.protein = round(totals.protein);
  totals.carbs = round(totals.carbs);
  totals.fat = round(totals.fat);

  const history = [];
  for (let i = span - 1; i >= 0; i--) {
    const d = shiftDate(targetDate, -i);
    const list = db.entries.filter((e) => e.date === d);
    const cals = round(list.reduce((s, e) => s + e.calories, 0));
    history.push({
      date: d,
      calories: cals,
      entryCount: list.length,
      goalMet: cals > 0 && cals <= goals.dailyCalories,
    });
  }

  const active = history.filter((d) => d.entryCount > 0);
  const averageCalories = active.length
    ? round(active.reduce((s, d) => s + d.calories, 0) / active.length)
    : 0;

  return {
    date: targetDate,
    entryCount: dayEntries.length,
    goals,
    totals,
    remainingCalories: round(goals.dailyCalories - totals.calories),
    goalPercent: goals.dailyCalories > 0 ? Math.round((totals.calories / goals.dailyCalories) * 100) : 0,
    averageCalories,
    history,
  };
}

async function addEntry(kv, input) {
  if (!input || !String(input.name || '').trim()) {
    throw new Error('Food name is required.');
  }
  if (input.calories === undefined || input.calories === null || input.calories === '') {
    throw new Error('Calories value is required.');
  }
  const now = new Date();
  const entry = {
    id: crypto.randomUUID().slice(0, 8),
    date: normalizeDate(input.date),
    time: String(input.time || currentTimeStr(now)).trim(),
    meal: normalizeMeal(input.meal),
    name: String(input.name).trim(),
    calories: toNum(input.calories),
    protein: toNum(input.protein, 0),
    carbs: toNum(input.carbs, 0),
    fat: toNum(input.fat, 0),
    notes: String(input.notes || '').trim(),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  const db = await readDb(kv);
  db.entries.push(entry);
  await writeDb(kv, db);
  return entry;
}

async function updateEntry(kv, id, patch = {}) {
  const cleanId = String(id || '').trim();
  if (!cleanId) throw new Error('Entry id is required.');
  const db = await readDb(kv);
  const idx = db.entries.findIndex((e) => e.id === cleanId);
  if (idx === -1) throw new Error(`Entry "${cleanId}" not found.`);

  const updated = { ...db.entries[idx] };
  if (patch.name !== undefined) {
    const name = String(patch.name).trim();
    if (!name) throw new Error('Food name cannot be empty.');
    updated.name = name;
  }
  if (patch.calories !== undefined) updated.calories = toNum(patch.calories);
  if (patch.protein !== undefined) updated.protein = toNum(patch.protein, 0);
  if (patch.carbs !== undefined) updated.carbs = toNum(patch.carbs, 0);
  if (patch.fat !== undefined) updated.fat = toNum(patch.fat, 0);
  if (patch.date !== undefined) updated.date = normalizeDate(patch.date);
  if (patch.time !== undefined) updated.time = String(patch.time).trim();
  if (patch.meal !== undefined) updated.meal = normalizeMeal(patch.meal);
  if (patch.notes !== undefined) updated.notes = String(patch.notes).trim();
  updated.updatedAt = new Date().toISOString();

  db.entries[idx] = updated;
  await writeDb(kv, db);
  return updated;
}

async function deleteEntry(kv, id) {
  const cleanId = String(id || '').trim();
  if (!cleanId) throw new Error('Entry id is required.');
  const db = await readDb(kv);
  const idx = db.entries.findIndex((e) => e.id === cleanId);
  if (idx === -1) throw new Error(`Entry "${cleanId}" not found.`);
  const [removed] = db.entries.splice(idx, 1);
  await writeDb(kv, db);
  return removed;
}

async function updateGoals(kv, patch = {}) {
  const db = await readDb(kv);
  const next = { ...db.goals };
  if (patch.dailyCalories !== undefined) next.dailyCalories = toNum(patch.dailyCalories);
  if (patch.proteinG !== undefined) next.proteinG = toNum(patch.proteinG);
  if (patch.carbsG !== undefined) next.carbsG = toNum(patch.carbsG);
  if (patch.fatG !== undefined) next.fatG = toNum(patch.fatG);
  db.goals = next;
  await writeDb(kv, db);
  return next;
}

async function executeMcpTool(kv, name, args = {}) {
  switch (name) {
    case 'view_entries': {
      const db = await readDb(kv);
      const filters = { ...args };
      if (!filters.date && !filters.from && !filters.to) {
        filters.date = todayStr();
      }
      const entries = filterEntries(db.entries, filters);
      return { date: filters.date || null, count: entries.length, entries };
    }
    case 'log_food':
      return { logged: await addEntry(kv, args) };
    case 'update_food': {
      const { id, ...patch } = args;
      return { updated: await updateEntry(kv, id, patch) };
    }
    case 'delete_food':
      return { deleted: await deleteEntry(kv, args.id) };
    case 'get_summary': {
      const db = await readDb(kv);
      return computeSummary(db, { date: args.date, days: args.days });
    }
    case 'set_goals':
      return { goals: await updateGoals(kv, args) };
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleMcpRpc(kv, msg) {
  if (!msg || typeof msg !== 'object') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const { id, method, params } = msg;
  if (id === undefined || id === null) return null;

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'calorie-tracker-gemini-connector', version: '1.0.0' },
      },
    };
  }
  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }
  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  }
  if (method === 'tools/call') {
    try {
      const output = await executeMcpTool(kv, params?.name, params?.arguments || {});
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(output, null, 2) }] },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `Error: ${err.message}` }],
          isError: true,
        },
      };
    }
  }
  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    try {
      if (pathname === '/mcp') {
        if (method === 'GET') {
          const accept = request.headers.get('accept') || '';
          if (accept.includes('text/event-stream')) {
            return new Response('Method Not Allowed', {
              status: 405,
              headers: { Allow: 'POST', ...CORS_HEADERS },
            });
          }
          return jsonResponse({
            name: 'calorie-tracker-gemini-connector',
            transport: 'streamable-http',
            endpoint: `${url.origin}/mcp`,
            tools: MCP_TOOLS.map((t) => t.name),
          });
        }
        if (method === 'POST') {
          const body = await request.json();
          if (Array.isArray(body)) {
            const responses = (
              await Promise.all(body.map((m) => handleMcpRpc(env.CALORIE_KV, m)))
            ).filter(Boolean);
            return responses.length
              ? jsonResponse(responses)
              : new Response(null, { status: 202, headers: CORS_HEADERS });
          }
          const rpcResponse = await handleMcpRpc(env.CALORIE_KV, body);
          return rpcResponse
            ? jsonResponse(rpcResponse)
            : new Response(null, { status: 202, headers: CORS_HEADERS });
        }
      }

      if (method === 'GET' && pathname === '/api/health') {
        return jsonResponse({
          ok: true,
          runtime: 'cloudflare-workers',
          geminiApiKeyConfigured: Boolean(env.GEMINI_API_KEY),
        });
      }

      if (method === 'GET' && pathname === '/api/connector') {
        return jsonResponse({
          mcp: {
            transport: 'streamable-http',
            apiKeyRequired: false,
            url: `${url.origin}/mcp`,
            configSnippet: {
              mcpServers: {
                'calorie-tracker': {
                  url: `${url.origin}/mcp`,
                },
              },
            },
            tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
          },
          inAppAiEstimator: {
            apiKeyRequired: true,
            configured: Boolean(env.GEMINI_API_KEY),
            envVar: 'GEMINI_API_KEY',
          },
        });
      }

      if (method === 'GET' && pathname === '/api/entries') {
        const db = await readDb(env.CALORIE_KV);
        const entries = filterEntries(db.entries, {
          date: url.searchParams.get('date') || undefined,
          from: url.searchParams.get('from') || undefined,
          to: url.searchParams.get('to') || undefined,
          meal: url.searchParams.get('meal') || undefined,
        });
        return jsonResponse({ entries });
      }

      if (method === 'POST' && pathname === '/api/entries') {
        const body = await request.json();
        return jsonResponse({ entry: await addEntry(env.CALORIE_KV, body) }, 201);
      }

      const entryMatch = pathname.match(/^\/api\/entries\/([^/]+)$/);
      if (entryMatch) {
        const id = decodeURIComponent(entryMatch[1]);
        if (method === 'PATCH') {
          const body = await request.json();
          return jsonResponse({ entry: await updateEntry(env.CALORIE_KV, id, body) });
        }
        if (method === 'DELETE') {
          return jsonResponse({ deleted: await deleteEntry(env.CALORIE_KV, id) });
        }
      }

      if (method === 'GET' && pathname === '/api/summary') {
        const db = await readDb(env.CALORIE_KV);
        return jsonResponse(
          computeSummary(db, {
            date: url.searchParams.get('date') || undefined,
            days: url.searchParams.get('days') || 7,
          })
        );
      }

      if (method === 'GET' && pathname === '/api/goals') {
        const db = await readDb(env.CALORIE_KV);
        return jsonResponse({ goals: db.goals });
      }

      if (method === 'PUT' && pathname === '/api/goals') {
        const body = await request.json();
        return jsonResponse({ goals: await updateGoals(env.CALORIE_KV, body) });
      }

      if (method === 'POST' && pathname === '/api/gemini/estimate') {
        if (!env.GEMINI_API_KEY) {
          return jsonResponse(
            {
              error:
                'GEMINI_API_KEY is not set. You do NOT need an API key for the MCP Connector URL; only the optional in-app estimator uses GEMINI_API_KEY.',
            },
            400
          );
        }
        const body = await request.json();
        const description = String(body.description || '').trim();
        if (!description) {
          return jsonResponse({ error: 'Food description is required.' }, 400);
        }
        const prompt = [
          'Estimate nutrition for the following food description.',
          'Respond ONLY with valid JSON matching this exact schema:',
          '{"name": string, "calories": number, "protein": number, "carbs": number, "fat": number, "meal": "breakfast"|"lunch"|"dinner"|"snack"}',
          `Food: ${description}`,
        ].join('\n');
        const geminiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { responseMimeType: 'application/json' },
            }),
          }
        );
        if (!geminiRes.ok) {
          throw new Error(`Gemini API error (${geminiRes.status})`);
        }
        const data = await geminiRes.json();
        const estimate = JSON.parse(data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
        return jsonResponse({ estimate });
      }

      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return jsonResponse({ error: 'Not found' }, 404);
    } catch (err) {
      const status = /not found/i.test(err.message) ? 404 : 400;
      return jsonResponse({ error: err.message }, status);
    }
  },
};
