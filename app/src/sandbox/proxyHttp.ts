// Minimal HTTP/1.1 parsing over a raw socket, for the egress proxy.
import type { Socket } from "node:net";

const MAX_HEADER_BYTES = 16_000;

export function writeStatus(socket: Socket, code: number, reason: string, body?: string) {
  const headers = body
    ? `HTTP/1.1 ${code} ${reason}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`
    : `HTTP/1.1 ${code} ${reason}\r\nConnection: close\r\n\r\n`;
  socket.resume(); // a paused socket never reads the client's close
  socket.end(headers);
}

// Both readers pause the socket when they finish: a stream left flowing with no data listener
// drops whatever arrives before the next reader (or pipe) attaches.
// Reads until the header/body boundary. Returns the raw header bytes plus any body bytes that
// arrived with them, or null if the socket closed or the header exceeded MAX_HEADER_BYTES.
export function readHeaderBlock(socket: Socket): Promise<{ header: Buffer; leftover: Buffer } | null> {
  return new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const idx = buf.indexOf("\r\n\r\n");
      if (idx !== -1) {
        cleanup();
        resolve({ header: buf.subarray(0, idx), leftover: buf.subarray(idx + 4) });
        return;
      }
      if (buf.length > MAX_HEADER_BYTES) {
        cleanup();
        resolve(null);
      }
    };
    const onEnd = () => {
      cleanup();
      resolve(null);
    };
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("end", onEnd);
      socket.off("error", onEnd);
      socket.pause();
    };
    socket.on("data", onData);
    socket.on("end", onEnd);
    socket.on("error", onEnd);
  });
}

// Reads exactly `length` body bytes, dropping anything after them (a pipelined next request).
// Returns null if the client stalls or closes first.
export function readBody(socket: Socket, initial: Buffer, length: number, timeoutMs = 5000): Promise<Buffer | null> {
  if (initial.length >= length) return Promise.resolve(initial.subarray(0, length));
  return new Promise((resolve) => {
    let buf = initial;
    const done = (result: Buffer | null) => {
      socket.off("data", onData);
      socket.off("end", onClose);
      socket.off("error", onClose);
      socket.pause();
      clearTimeout(timer);
      resolve(result);
    };
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length >= length) done(buf.subarray(0, length));
    };
    const onClose = () => done(null);
    const timer = setTimeout(() => done(null), timeoutMs);
    socket.on("data", onData);
    socket.on("end", onClose);
    socket.on("error", onClose);
    socket.resume();
  });
}

export function parseHeaderField(headerText: string, name: string): string | undefined {
  const match = new RegExp(`^${name}:\\s*(.+)$`, "im").exec(headerText);
  return match?.[1]?.trim();
}

// Replaces any Connection/Proxy-Connection header with `Connection: close`, so the upstream ends
// the exchange after one response and no later request on this socket skips classification.
// Returns the header block including the terminating blank line.
export function forceConnectionClose(header: Buffer): Buffer {
  const lines = header
    .toString("latin1")
    .split("\r\n")
    .filter((line) => !/^(proxy-)?connection\s*:/i.test(line));
  return Buffer.from([...lines, "Connection: close", "", ""].join("\r\n"), "latin1");
}
