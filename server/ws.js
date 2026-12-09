// A minimal WebSocket server (RFC 6455), because this project has no dependencies.
// Text messages only (JSON). Handles the upgrade handshake, masked client frames,
// fragmentation, ping/pong and close. Plug it into an http.Server:
//
//   attachWebSocket(httpServer, '/ws', (socket, req) => { socket.onmessage = (text) => …; socket.send(text) })

import { createHash } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
export const MAX_MESSAGE = 16 * 1024;

class Socket {
  constructor(sock) {
    this.sock = sock;
    this.buf = Buffer.alloc(0);
    this.frag = null; // text being assembled from fragments
    this.closed = false;
    this.onmessage = () => {};
    this.onclose = () => {};
    sock.setNoDelay(true); // small, frequent packets: don't wait to batch them
    sock.on('data', (d) => this.#data(d));
    sock.on('close', () => this.#end(1006));
    sock.on('error', () => this.#end(1006));
  }

  send(text) {
    if (this.closed) return;
    if (this.sock.writableLength > 1_000_000) return this.close(1013); // a client that can't keep up
    const payload = Buffer.from(text);
    this.sock.write(Buffer.concat([header(0x1, payload.length), payload]));
  }

  close(code = 1000) {
    if (this.closed) return;
    const p = Buffer.alloc(2);
    p.writeUInt16BE(code);
    this.sock.write(Buffer.concat([header(0x8, 2), p]), () => this.sock.destroy());
    this.#end(code);
  }

  #end(code) {
    if (this.closed) return;
    this.closed = true;
    this.onclose(code);
  }

  #data(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = Boolean(b[0] & 0x80);
      const op = b[0] & 0x0f;
      const masked = Boolean(b[1] & 0x80);
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (b.length < 4) return;
        len = b.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (b.length < 10) return;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(MAX_MESSAGE)) return this.close(1009);
        len = Number(big);
        off = 10;
      }
      if (!masked) return this.close(1002); // clients must mask
      if (len > MAX_MESSAGE) return this.close(1009);
      if (b.length < off + 4 + len) return;
      const mask = b.subarray(off, off + 4);
      const data = Buffer.from(b.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
      this.buf = b.subarray(off + 4 + len);
      if (op === 0x8) return this.close(1000);
      if (op === 0x9) { this.sock.write(Buffer.concat([header(0xa, data.length), data])); continue; }
      if (op === 0xa) continue;
      if (op === 0x1 || op === 0x0) {
        if (op === 0x1) this.frag = [];
        else if (!this.frag) return this.close(1002);
        this.frag.push(data);
        const size = this.frag.reduce((n, x) => n + x.length, 0);
        if (size > MAX_MESSAGE) return this.close(1009);
        if (fin) {
          const text = Buffer.concat(this.frag).toString('utf8');
          this.frag = null;
          this.onmessage(text);
          if (this.closed) return;
        }
      } else return this.close(1003); // binary & friends: not used
    }
  }
}

function header(op, len) {
  if (len < 126) return Buffer.from([0x80 | op, len]);
  if (len < 65536) return Buffer.from([0x80 | op, 126, len >> 8, len & 255]);
  const h = Buffer.alloc(10);
  h[0] = 0x80 | op;
  h[1] = 127;
  h.writeBigUInt64BE(BigInt(len), 2);
  return h;
}

/** Upgrade requests to `path` become Sockets handed to onConnection(socket, req). */
const PATHS = Symbol('websocket paths'); // a server can have several (/ws, /social): each upgrade is answered by its own
export function attachWebSocket(server, path, onConnection, { verifyClient = () => true } = {}) {
  (server[PATHS] ??= new Set()).add(path);
  server.on('upgrade', (req, sock) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== path && server[PATHS].has(url.pathname)) return; // another handler's
    const key = req.headers['sec-websocket-key'];
    if (url.pathname !== path || req.headers.upgrade?.toLowerCase() !== 'websocket' || !key || !verifyClient(req)) {
      sock.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    const accept = createHash('sha1').update(key + GUID).digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    onConnection(new Socket(sock), req);
  });
}
