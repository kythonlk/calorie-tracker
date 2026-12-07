import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStore } from './store.js';
import { createMcpHandler, TOOLS as MCP_TOOLS } from './mcp.js';

const DEFAULT_PUBLIC_DIR = path.resolve(import.meta.dirname, '..', 'public');
const MCP_SCRIPT_PATH = path.resolve(import.meta.dirname, 'mcp.js');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function loadLocalEnv() {
  const envPath = path.resolve(import.meta.dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error('Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body.'));
      }
    });
    req.on('error', reject);
  });
}

async function estimateMealWithGemini(description, apiKey) {
  const prompt = [
    'Estimate nutrition for the following food description.',
    'Respond ONLY with valid JSON matching this exact schema:',
    '{"name": string, "calories": number, "protein": number, "carbs": number, "fat": number, "meal": "breakfast"|"lunch"|"dinner"|"snack"}',
    `Food: ${description}`,
  ].join('\n');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Gemini API error (${response.status}): ${text.slice(0, 200)}`);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini API returned an empty response.');
  }
  return JSON.parse(rawText);
}

export function createServerHandler({
  store = createStore(),
  publicDir = DEFAULT_PUBLIC_DIR,
  getApiKey = () => process.env.GEMINI_API_KEY || '',
} = {}) {
  const handleMcp = createMcpHandler(store);

  function serveStatic(reqPath, res) {
    const safePath = reqPath === '/' ? '/index.html' : reqPath;
    const resolved = path.resolve(publicDir, `.${safePath}`);
    if (!resolved.startsWith(publicDir)) {
      sendJson(res, 403, { error: 'Forbidden' });
      return;
    }
    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    const ext = path.extname(resolved);
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const content = fs.readFileSync(resolved);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.length,
    });
    res.end(content);
  }

  return async function handleRequest(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;
      const method = (req.method || 'GET').toUpperCase();

      if (method === 'POST' && pathname === '/mcp') {
        const body = await readJsonBody(req);
        const rpcResponse = handleMcp(body);
        if (rpcResponse === null) {
          res.writeHead(202);
          res.end();
          return;
        }
        sendJson(res, 200, rpcResponse);
        return;
      }

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          geminiApiKeyConfigured: Boolean(getApiKey()),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/connector') {
        const mcpConfigSnippet = {
          mcpServers: {
            'calorie-tracker': {
              command: process.execPath,
              args: [MCP_SCRIPT_PATH],
            },
          },
        };
        sendJson(res, 200, {
          mcp: {
            transport: 'stdio',
            apiKeyRequired: false,
            command: `${process.execPath} ${MCP_SCRIPT_PATH}`,
            configSnippet: mcpConfigSnippet,
            tools: MCP_TOOLS.map((t) => ({
              name: t.name,
              description: t.description,
            })),
          },
          inAppAiEstimator: {
            apiKeyRequired: true,
            configured: Boolean(getApiKey()),
            envVar: 'GEMINI_API_KEY',
          },
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/entries') {
        const entries = store.getEntries({
          date: url.searchParams.get('date') || undefined,
          from: url.searchParams.get('from') || undefined,
          to: url.searchParams.get('to') || undefined,
          meal: url.searchParams.get('meal') || undefined,
        });
        sendJson(res, 200, { entries });
        return;
      }

      if (method === 'POST' && pathname === '/api/entries') {
        const body = await readJsonBody(req);
        const entry = store.addEntry(body);
        sendJson(res, 201, { entry });
        return;
      }

      const entryMatch = pathname.match(/^\/api\/entries\/([^/]+)$/);
      if (entryMatch) {
        const id = decodeURIComponent(entryMatch[1]);
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const entry = store.updateEntry(id, body);
          sendJson(res, 200, { entry });
          return;
        }
        if (method === 'DELETE') {
          const deleted = store.deleteEntry(id);
          sendJson(res, 200, { deleted });
          return;
        }
      }

      if (method === 'GET' && pathname === '/api/summary') {
        const summary = store.getSummary({
          date: url.searchParams.get('date') || undefined,
          days: url.searchParams.get('days') || 7,
        });
        sendJson(res, 200, summary);
        return;
      }

      if (method === 'GET' && pathname === '/api/goals') {
        sendJson(res, 200, { goals: store.getGoals() });
        return;
      }

      if (method === 'PUT' && pathname === '/api/goals') {
        const body = await readJsonBody(req);
        const goals = store.updateGoals(body);
        sendJson(res, 200, { goals });
        return;
      }

      if (method === 'POST' && pathname === '/api/gemini/estimate') {
        const apiKey = getApiKey();
        if (!apiKey) {
          sendJson(res, 400, {
            error:
              'GEMINI_API_KEY is not set. Note: You do NOT need an API key for the Gemini MCP Connector; only the optional in-app estimator uses GEMINI_API_KEY.',
          });
          return;
        }
        const body = await readJsonBody(req);
        const description = String(body.description || '').trim();
        if (!description) {
          sendJson(res, 400, { error: 'Food description is required.' });
          return;
        }
        const estimate = await estimateMealWithGemini(description, apiKey);
        if (body.autoLog) {
          const entry = store.addEntry({
            ...estimate,
            date: body.date,
            meal: body.meal || estimate.meal,
          });
          sendJson(res, 201, { estimate, entry });
          return;
        }
        sendJson(res, 200, { estimate });
        return;
      }

      if (method === 'GET') {
        serveStatic(pathname, res);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const status = /not found/i.test(err.message) ? 404 : 400;
      sendJson(res, status, { error: err.message });
    }
  };
}

function parsePort() {
  const arg = process.argv.find((a) => a.startsWith('--port='));
  if (arg) return Number(arg.split('=')[1]);
  if (process.env.PORT) return Number(process.env.PORT);
  return 3456;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  loadLocalEnv();
  const port = parsePort();
  const handler = createServerHandler();
  const server = http.createServer(handler);
  server.listen(port, '127.0.0.1', () => {
    console.log(`Calorie Tracker running at http://127.0.0.1:${port}`);
    console.log(`Gemini MCP Connector ready via: node ${MCP_SCRIPT_PATH}`);
  });
}
