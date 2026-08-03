// Egress proxy — HTTPS CONNECT tunnel + vault secret API.
//
// Security model:
//   Chat mode  → proxy enforces domain allowlist. Tools can only reach default domains.
//   Cowork Ask → proxy is used by default. Agent requests domains, user approves.
//   Cowork Full → direct internet (container is the sandbox). Proxy not used.
//   
//   Secrets: tools fetch via /vault?name=XXX API (never from container env vars).
//   This prevents the agent from reading secrets via /proc/self/environ.

import http from 'node:http';
import net from 'node:net';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';

const PORT = parseInt(process.env.PORT || '8102', 10);
const DATA_DIR = process.env.CORTEX_DATA_DIR || '/app/data';
const VAULT_PASSWORD = process.env.CORTEX_VAULT_PASSWORD || '';
const STATE_FILE = '/tmp/egress-state.json';

// Default domain allowlist — Chat mode can only reach these
const DEFAULT_ALLOWLIST = [
  'ollama.com', 'api.ollama.com', 'api.deepseek.com', 'mcp.exa.ai', 'mcp.deepwiki.com',
  'cdn.jsdelivr.net', 'esm.sh', 'unpkg.com',
  'pypi.org', 'files.pythonhosted.org',
];

function matchHost(hostname, pattern) {
  if (pattern.startsWith('*.')) {
    const base = pattern.slice(1);
    return hostname === base || hostname.endsWith('.' + base);
  }
  return hostname === pattern;
}

function isAllowed(sessionId, hostname, mode) {
  const state = loadState();
  const session = state[sessionId] || { mode: 'chat', domains: [], pending: [] };
  const activeMode = mode || session.mode || 'chat';
  const domains = session.domains || [];
  const pending = session.pending || [];

  if (activeMode === 'chat') {
    return DEFAULT_ALLOWLIST.some(p => matchHost(hostname, p));
  }
  if (activeMode === 'full') {
    return true;  // Cowork Full: no proxy, direct access
  }
  // Ask mode: default + user-approved domains
  const all = [...DEFAULT_ALLOWLIST, ...domains];
  return all.some(p => matchHost(hostname, p));
}

function isPending(sessionId, hostname, mode) {
  if (mode !== 'ask') return false;
  const state = loadState();
  const session = state[sessionId] || { pending: [] };
  return (session.pending || []).includes(hostname);
}

// ── State ─────────────────────────────────────────────────────────────────────

function loadState() {
  if (existsSync(STATE_FILE)) {
    try { return JSON.parse(readFileSync(STATE_FILE, 'utf-8')); } catch {}
  }
  return {};
}

function saveState(state) {
  try { writeFileSync(STATE_FILE, JSON.stringify(state, null, 2)); } catch {}
}

// ── Vault ──────────────────────────────────────────────────────────────────────
//
// Tools call /vault?name=XXX to get secrets. The proxy decrypts the vault and
// returns the requested secret. This prevents the agent from reading secrets
// via /proc/self/environ — tools fetch them at call time instead.

async function getSecret(name) {
  const vaultFile = `${DATA_DIR}/vault.json.enc`;
  if (!existsSync(vaultFile)) return null;
  if (!VAULT_PASSWORD) return null;

  try {
    const { createDecipheriv, pbkdf2Sync } = await import('node:crypto');

    const raw = readFileSync(vaultFile);
    const salt = raw.slice(0, 16);
    const nonce = raw.slice(16, 28);
    const ciphertext = raw.slice(28);
    const authTag = ciphertext.slice(-16);  // last 16 bytes
    const actualCt = ciphertext.slice(0, -16);  // everything before the tag

    // PBKDF2-SHA256, 600k iterations, 32-byte key — matches cortex/vault/__init__.py
    const key = pbkdf2Sync(VAULT_PASSWORD, salt, 600_000, 32, 'sha256');

    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(actualCt), decipher.final()]);
    const secrets = JSON.parse(decrypted.toString('utf-8'));
    return secrets[name] || null;
  } catch (e) {
    console.error(`[VAULT] Failed to decrypt ${name}: ${e.message}`);
    return null;
  }
}

// ── Admin / Vault HTTP API ─────────────────────────────────────────────────────

const server = http.createServer();

function sendJSON(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

server.on('request', (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const path = url.pathname;

  // GET /vault?name=XXX — fetch a secret
  if (path === '/vault' && req.method === 'GET') {
    const name = url.searchParams.get('name');
    if (!name) return sendJSON(res, 400, { error: 'name query param required' });
    getSecret(name).then(value => {
      if (value === null) return sendJSON(res, 404, { error: `Secret '${name}' not found` });
      return sendJSON(res, 200, { name, value });
    });
    return;
  }

  // GET /allowed?session=xxx — get allowed domains for session
  if (path === '/allowed' && req.method === 'GET') {
    const sessionId = url.searchParams.get('session') || 'default';
    const state = loadState();
    const session = state[sessionId] || { mode: 'chat', domains: [], pending: [] };
    const domains = [...new Set([...DEFAULT_ALLOWLIST, ...session.domains || []])];
    return sendJSON(res, 200, {
      domains,
      mode: session.mode || 'chat',
      extra: session.domains || [],
      pending: session.pending || [],
    });
  }

  // GET /pending?session=xxx — get pending domain requests for session
  if (path === '/pending' && req.method === 'GET') {
    const sessionId = url.searchParams.get('session') || 'default';
    const state = loadState();
    const session = state[sessionId] || { pending: [] };
    return sendJSON(res, 200, { sessionId, pending: session.pending || [] });
  }

  // GET /check?session=xxx&domain=yyy — is domain allowed?
  if (path === '/check' && req.method === 'GET') {
    const sessionId = url.searchParams.get('session') || 'default';
    const domain = url.searchParams.get('domain') || '';
    const mode = url.searchParams.get('mode') || 'chat';
    const allowed = isAllowed(sessionId, domain, mode);
    return sendJSON(res, 200, { domain, allowed, mode });
  }

  // POST /set-mode — set session mode (chat/ask/full)
  if (path === '/set-mode' && req.method === 'POST') {
    let body = ''; req.on('data', c => body += c);
    req.on('end', () => {
      try {
        const { sessionId, mode } = JSON.parse(body);
        if (!['chat', 'ask', 'full'].includes(mode)) {
          return sendJSON(res, 400, { error: 'mode must be chat, ask, or full' });
        }
        const state = loadState();
        if (!state[sessionId]) state[sessionId] = { mode, domains: [] };
        else state[sessionId].mode = mode;
        saveState(state);
        return sendJSON(res, 200, { sessionId, mode });
      } catch (e) { return sendJSON(res, 400, { error: e.message }); }
    });
    return;
  }

  // POST /add-domain — agent requests domain approval (ask mode)
  if (path === '/add-domain' && req.method === 'POST') {
    let body = ''; req.on('data', c => body += c);
    req.on('end', () => {
      try {
        const { sessionId, domain } = JSON.parse(body);
        if (!domain) return sendJSON(res, 400, { error: 'domain required' });
        const state = loadState();
        if (!state[sessionId]) state[sessionId] = { mode: 'ask', domains: [], pending: [] };
        if (!state[sessionId].pending) state[sessionId].pending = [];
        if (!state[sessionId].domains) state[sessionId].domains = [];

        const mode = state[sessionId].mode;
        if (mode === 'full') {
          // Full mode: auto-approve immediately
          if (!state[sessionId].domains.includes(domain)) state[sessionId].domains.push(domain);
          saveState(state);
          return sendJSON(res, 200, { domain, approved: true, mode });
        } else if (mode === 'ask') {
          // Ask mode: add to pending for user approval
          if (!state[sessionId].pending.includes(domain)) state[sessionId].pending.push(domain);
          saveState(state);
          return sendJSON(res, 200, { domain, approved: false, mode, pending: true });
        } else {
          // Chat mode: not allowed
          return sendJSON(res, 403, { domain, approved: false, error: 'Domain requests not allowed in chat mode' });
        }
      } catch (e) { return sendJSON(res, 400, { error: e.message }); }
    });
    return;
  }

  // POST /approve-domain — user approves a pending domain
  if (path === '/approve-domain' && req.method === 'POST') {
    let body = ''; req.on('data', c => body += c);
    req.on('end', () => {
      try {
        const { sessionId, domain } = JSON.parse(body);
        if (!domain) return sendJSON(res, 400, { error: 'domain required' });
        const state = loadState();
        if (!state[sessionId]) state[sessionId] = { pending: [], domains: [] };
        if (!state[sessionId].pending) state[sessionId].pending = [];
        if (!state[sessionId].domains) state[sessionId].domains = [];

        // Remove from pending, add to approved
        state[sessionId].pending = state[sessionId].pending.filter(d => d !== domain);
        if (!state[sessionId].domains.includes(domain)) state[sessionId].domains.push(domain);
        saveState(state);
        console.log(`[APPROVED] session=${sessionId} domain=${domain}`);
        return sendJSON(res, 200, { domain, approved: true, pending: state[sessionId].pending });
      } catch (e) { return sendJSON(res, 400, { error: e.message }); }
    });
    return;
  }

  // POST /deny-domain — user denies a pending domain
  if (path === '/deny-domain' && req.method === 'POST') {
    let body = ''; req.on('data', c => body += c);
    req.on('end', () => {
      try {
        const { sessionId, domain } = JSON.parse(body);
        if (!domain) return sendJSON(res, 400, { error: 'domain required' });
        const state = loadState();
        if (state[sessionId] && state[sessionId].pending) {
          state[sessionId].pending = state[sessionId].pending.filter(d => d !== domain);
          saveState(state);
        }
        console.log(`[DENIED] session=${sessionId} domain=${domain}`);
        return sendJSON(res, 200, { domain, denied: true });
      } catch (e) { return sendJSON(res, 400, { error: e.message }); }
    });
    return;
  }

  // POST /remove-domain — remove domain from session allowlist
  if (path === '/remove-domain' && req.method === 'POST') {
    let body = ''; req.on('data', c => body += c);
    req.on('end', () => {
      try {
        const { sessionId, domain } = JSON.parse(body);
        const state = loadState();
        if (state[sessionId]) {
          state[sessionId].domains = (state[sessionId].domains || []).filter(d => d !== domain);
          saveState(state);
        }
        return sendJSON(res, 200, { ok: true, domain });
      } catch (e) { return sendJSON(res, 400, { error: e.message }); }
    });
    return;
  }

  // GET /health
  if (path === '/health') {
    return sendJSON(res, 200, { status: 'ok', allowlist: DEFAULT_ALLOWLIST });
  }

  res.writeHead(404);
  res.end();
});

// ── CONNECT proxy ───────────────────────────────────────────────────────────────

// Separate server for CONNECT only — avoids routing complexity
const connectServer = http.createServer();
connectServer.on('connect', (req, clientSocket, head) => {
  const [host, port] = req.url.split(':');
  const targetPort = parseInt(port || '443', 10);
  const sessionId = req.headers['x-session-id'] || 'default';
  const mode = req.headers['x-egress-mode'] || 'chat';

  // Check if domain is approved
  if (!isAllowed(sessionId, host, mode)) {
    // In ask mode, if it's pending, return 403 with a hint
    if (isPending(sessionId, host, mode)) {
      console.warn(`[PENDING] session=${sessionId} host=${host} — awaiting user approval`);
      clientSocket.write('HTTP/1.1 403 Domain pending approval\r\n');
      clientSocket.write('X-Pending-Domain: ' + host + '\r\n');
      clientSocket.write('\r\n');
      clientSocket.destroy();
      return;
    }
    console.warn(`[BLOCKED] session=${sessionId} mode=${mode} host=${host}`);
    clientSocket.write('HTTP/1.1 403 Domain not in allowlist\r\n\r\n');
    clientSocket.destroy();
    return;
  }

  console.log(`[CONNECT] session=${sessionId} mode=${mode} host=${host}:${targetPort}`);

  const upstream = net.connect(targetPort, host, () => {
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n' +
                       'Proxy-agent: cortex-egress\r\n\r\n');
    if (head?.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });

  upstream.on('error', err => {
    clientSocket.write(`HTTP/1.1 502 ${err.message}\r\n\r\n`);
    clientSocket.destroy();
  });
  clientSocket.on('error', () => upstream.destroy());
});

// ── Start ──────────────────────────────────────────────────────────────────────

connectServer.listen(PORT, () => {
  console.log(`CONNECT proxy on port ${PORT}`);
});
server.listen(PORT + 1, () => {
  console.log(`Admin/vault API on port ${PORT + 1} (http://egress-proxy:${PORT + 1})`);
  console.log(`Default allowlist: ${DEFAULT_ALLOWLIST.join(', ')}`);
});
