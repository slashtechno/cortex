// Egress proxy — host-allowlisted HTTPS CONNECT proxy.
// Hermes/Cortex is on an internal-only Docker network. Its only path to the
// internet is through this proxy, which only allows CONNECT to allowlisted hosts.
//
// For HTTPS, this is a CONNECT tunnel — it can't see the HTTP method (encrypted).
// Method-level read-only enforcement comes from OAuth scopes + tool manifests.
// The proxy's job is host-allowlisting (no SSRF, no reaching non-allowlisted services).

import http from 'node:http';
import net from 'node:net';
import { readFileSync } from 'node:fs';

const PORT = parseInt(process.env.PORT || '8102', 10);
const MODE = process.env.EGRESS_MODE || 'allowlist';

// Load allowlist
const ALLOWLIST_PATH = '/allowlist.jsonc';
let allowlist = [];
if (MODE === 'allowlist') {
  try {
    const raw = readFileSync(ALLOWLIST_PATH, 'utf-8');
    // Strip JSONC comments
    const json = raw.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    allowlist = JSON.parse(json).allow || [];
  } catch (e) {
    console.error(`Failed to load allowlist from ${ALLOWLIST_PATH}:`, e.message);
    process.exit(1);
  }
}

function isAllowed(hostname) {
  if (MODE !== 'allowlist') return true;
  return allowlist.some(pattern => {
    if (pattern.startsWith('*.')) {
      return hostname.endsWith(pattern.slice(1));
    }
    return hostname === pattern;
  });
}

const server = http.createServer();

// CONNECT handler — opens a TCP tunnel to the target host.
server.on('connect', (req, clientSocket, head) => {
  const [host, port] = req.url.split(':');
  const targetPort = parseInt(port || '443', 10);

  if (!isAllowed(host)) {
    console.warn(`[BLOCKED] ${host}:${targetPort}`);
    clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    clientSocket.destroy();
    return;
  }

  console.log(`[CONNECT] ${host}:${targetPort}`);

  const upstream = net.connect(targetPort, host, () => {
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n' +
                       'Proxy-agent: cortex-egress-proxy\r\n\r\n');
    if (head && head.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });

  upstream.on('error', (err) => {
    console.error(`[ERROR] ${host}:${targetPort} — ${err.message}`);
    clientSocket.write(`HTTP/1.1 502 Bad Gateway\r\n\r\n${err.message}`);
    clientSocket.destroy();
  });

  clientSocket.on('error', () => upstream.destroy());
  upstream.on('error', () => clientSocket.destroy());
});

// Regular HTTP request handler — useful for plain HTTP or health checks.
server.on('request', (req, res) => {
  console.warn(`[NON-CONNECT] ${req.method} ${req.url}`);
  res.writeHead(405, { 'Content-Type': 'text/plain' });
  res.end('Method Not Allowed — only CONNECT is supported');
});

server.listen(PORT, () => {
  console.log(`Egress proxy listening on port ${PORT}, mode=${MODE}`);
  if (MODE === 'allowlist') {
    console.log(`Allowlist: ${allowlist.join(', ')}`);
  }
});
