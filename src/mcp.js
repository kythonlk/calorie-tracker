import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { createStore } from './store.js';

const SERVER_INFO = {
  name: 'calorie-tracker-gemini-connector',
  version: '1.0.0',
};

const PROTOCOL_VERSION = '2024-11-05';

export const TOOLS = [
  {
    name: 'view_entries',
    description:
      'View logged food entries. Filter by exact date (YYYY-MM-DD, defaults to today if no range is given), date range (from/to), or meal type.',
    inputSchema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: 'Filter by date in YYYY-MM-DD format (defaults to today when from/to are omitted).',
        },
        from: {
          type: 'string',
          description: 'Start date (YYYY-MM-DD) for range query.',
        },
        to: {
          type: 'string',
          description: 'End date (YYYY-MM-DD) for range query.',
        },
        meal: {
          type: 'string',
          enum: ['breakfast', 'lunch', 'dinner', 'snack'],
          description: 'Optional meal filter.',
        },
      },
    },
  },
  {
    name: 'log_food',
    description:
      'Log a new food or drink entry with calories and optional macros (protein, carbs, fat).',
    inputSchema: {
      type: 'object',
      required: ['name', 'calories'],
      properties: {
        name: { type: 'string', description: 'Food or meal description.' },
        calories: { type: 'number', description: 'Calories (kcal).' },
        meal: {
          type: 'string',
          enum: ['breakfast', 'lunch', 'dinner', 'snack'],
          description: 'Meal category (defaults to snack).',
        },
        protein: { type: 'number', description: 'Protein in grams.' },
        carbs: { type: 'number', description: 'Carbs in grams.' },
        fat: { type: 'number', description: 'Fat in grams.' },
        date: {
          type: 'string',
          description: 'Date in YYYY-MM-DD format (defaults to today).',
        },
        time: {
          type: 'string',
          description: 'Time in HH:MM format (defaults to current time).',
        },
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
        id: { type: 'string', description: 'The entry ID to update.' },
        name: { type: 'string' },
        calories: { type: 'number' },
        meal: {
          type: 'string',
          enum: ['breakfast', 'lunch', 'dinner', 'snack'],
        },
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
        id: { type: 'string', description: 'The entry ID to delete.' },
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
        date: {
          type: 'string',
          description: 'Target date in YYYY-MM-DD format (defaults to today).',
        },
        days: {
          type: 'number',
          description: 'Number of days of history to include (1-90, default 7).',
        },
      },
    },
  },
  {
    name: 'set_goals',
    description: 'Update daily calorie and macro targets.',
    inputSchema: {
      type: 'object',
      properties: {
        dailyCalories: { type: 'number', description: 'Daily calorie target.' },
        proteinG: { type: 'number', description: 'Daily protein target (g).' },
        carbsG: { type: 'number', description: 'Daily carbs target (g).' },
        fatG: { type: 'number', description: 'Daily fat target (g).' },
      },
    },
  },
];

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function textResult(data) {
  return {
    content: [
      {
        type: 'text',
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

export function createMcpHandler(store = createStore()) {
  function executeTool(name, args = {}) {
    switch (name) {
      case 'view_entries': {
        const filters = { ...args };
        if (!filters.date && !filters.from && !filters.to) {
          filters.date = undefined; // store.getEntries returns all if omitted; default to today for clarity
          const summary = store.getSummary();
          const entries = store.getEntries({
            date: summary.date,
            meal: args.meal,
          });
          return { date: summary.date, count: entries.length, entries };
        }
        const entries = store.getEntries(filters);
        return { count: entries.length, entries };
      }
      case 'log_food':
        return { logged: store.addEntry(args) };
      case 'update_food': {
        const { id, ...patch } = args;
        return { updated: store.updateEntry(id, patch) };
      }
      case 'delete_food':
        return { deleted: store.deleteEntry(args.id) };
      case 'get_summary':
        return store.getSummary({ date: args.date, days: args.days });
      case 'set_goals':
        return { goals: store.updateGoals(args) };
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  return function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return jsonRpcError(null, -32600, 'Invalid Request');
    }

    const { id, method, params } = msg;

    // Notifications (no id) do not receive a response
    if (id === undefined || id === null) {
      return null;
    }

    if (method === 'initialize') {
      return jsonRpcResult(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
    }

    if (method === 'ping') {
      return jsonRpcResult(id, {});
    }

    if (method === 'tools/list') {
      return jsonRpcResult(id, { tools: TOOLS });
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const output = executeTool(toolName, toolArgs);
        return jsonRpcResult(id, textResult(output));
      } catch (err) {
        return jsonRpcResult(id, {
          content: [{ type: 'text', text: `Error: ${err.message}` }],
          isError: true,
        });
      }
    }

    return jsonRpcError(id, -32601, `Method not found: ${method}`);
  };
}

function startStdioServer() {
  const handleMessage = createMcpHandler(createStore());
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      const errResp = jsonRpcError(null, -32700, 'Parse error');
      process.stdout.write(`${JSON.stringify(errResp)}\n`);
      return;
    }

    const response = handleMessage(parsed);
    if (response) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  });
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  startStdioServer();
}
