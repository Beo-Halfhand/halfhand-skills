// node call.mjs <mcp.json> <server> <tool> '<json args>' [timeoutMin=15]
// Calls one MCP tool with a long, progress-aware timeout (the MCP Inspector CLI stops writes at 60 s).
// The server gets only PATH, HOME, the npm/Node basics and ODATANO_* / NIGHTGATE_* variables from this
// shell, plus the server's own `env` block from mcp.json. No other secret in your shell reaches it.
// Exit: 0 ok, 5 the tool answered with an error, 1 the call failed (timeout, bad arguments, no server).
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PASS = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'TERM', 'SYSTEMROOT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'npm_config_cache', 'NODE_EXTRA_CA_CERTS'];
const pickEnv = () => Object.fromEntries(Object.entries(process.env)
  .filter(([k, v]) => v !== undefined && (PASS.includes(k) || /^(ODATANO|NIGHTGATE)_/.test(k))));

const [cfgPath, server, tool, argJson = '{}', mins = '15'] = process.argv.slice(2);
const t0 = Date.now(); const el = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;
let client, tick;
try {
  if (!cfgPath || !server || !tool) throw new Error('usage: node call.mjs <mcp.json> <server> <tool> \'<json args>\' [timeoutMin]');
  const minutes = Number(mins);
  if (!Number.isFinite(minutes) || minutes <= 0) throw new Error(`timeoutMin must be a positive number, got "${mins}"`);
  const s = JSON.parse(readFileSync(cfgPath, 'utf8')).mcpServers?.[server];
  if (!s?.command) throw new Error(`no server "${server}" with a command in ${cfgPath}`);
  const args = JSON.parse(argJson);
  const transport = new StdioClientTransport({ command: s.command, args: s.args ?? [], env: { ...pickEnv(), ...(s.env ?? {}) }, stderr: 'inherit' });
  client = new Client({ name: 'call-mjs', version: '0.2' });
  tick = setInterval(() => process.stderr.write(`… waiting ${el()}\n`), 30000);
  await client.connect(transport);
  const r = await client.callTool({ name: tool, arguments: args }, undefined, {
    timeout: minutes * 60000, resetTimeoutOnProgress: true,
    onprogress: (p) => process.stderr.write(`progress ${el()} ${JSON.stringify(p)}\n`),
  });
  process.stderr.write(`done in ${el()}${r.isError ? ' (isError)' : ''}\n`);
  for (const c of r.content ?? []) if (c.type === 'text') console.log(c.text);
  process.exitCode = r.isError ? 5 : 0;
} catch (e) {
  process.stderr.write(`FAILED after ${el()}: ${e.message}\n`); process.exitCode = 1;
} finally {
  clearInterval(tick); await client?.close().catch(() => {});
}
