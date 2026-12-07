# Calorie Tracker + Gemini MCP Connector

A simple, zero-dependency calorie & macro tracker with:
- **Local Web App** (`npm start` on `http://127.0.0.1:3456`)
- **Gemini MCP Connector** (`src/mcp.js`) — lets Gemini (Antigravity / Gemini CLI) view, log, update, delete, and summarize your calories **without any API key**
- **Optional In-App AI Estimator** (`GEMINI_API_KEY` in `.env`) — natural-language calorie estimation in the web UI
- **GitHub Pages Static Mode** — automatically uses browser `localStorage` when hosted statically on GitHub Pages

## Quick Start (Local + Gemini MCP)

```bash
npm start
```

Open `http://127.0.0.1:3456`.

### Connect Gemini (No API Key Needed)
Add this to your MCP configuration:

```json
{
  "mcpServers": {
    "calorie-tracker": {
      "command": "node",
      "args": ["/path/to/calorie-tracker/src/mcp.js"]
    }
  }
}
```

### Run Tests

```bash
npm test
```
