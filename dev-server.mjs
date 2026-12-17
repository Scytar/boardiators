// Zero-dependency static dev server for Boardiators.
//
//   node dev-server.mjs                 → http://localhost:8080
//   node dev-server.mjs --https         → https://localhost:8443
//   node dev-server.mjs --https 9443    → custom port
//
// HTTPS uses certs/cert.pem + certs/key.pem. If they don't exist, a self-signed
// certificate is generated with OpenSSL (bundled with Git for Windows). Your
// browser will warn once ("not private") — click Advanced → Proceed.
// For a warning-free, trusted cert, use mkcert (see README) and drop its
// files into certs/ with the same names.

import { createServer as createHttp } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { readFile, mkdir, writeFile, access } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { features } from './server/features.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const useHttps = process.argv.includes('--https');
const port = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) ?? (useHttps ? 8443 : 8080));
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.json': 'application/json',
  '.ico': 'image/x-icon',
};

const lanIps = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i.address);

async function handler(req, res) {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
  if (path.startsWith('certs')) return res.writeHead(403).end(); // never serve the private key
  if (path === 'api/config') return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ accounts: false, features: features() })); // the game server's config, minus sign-in
  const file = join(root, path || 'index.html');
  if (!file.startsWith(root)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}

async function exists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

function findOpenssl() {
  const candidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
    'C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe',
  ];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch {}
  }
  return null;
}

async function loadCertificate() {
  const dir = join(root, 'certs');
  const keyPath = join(dir, 'key.pem');
  const certPath = join(dir, 'cert.pem');
  if (!(await exists(keyPath)) || !(await exists(certPath))) {
    const openssl = findOpenssl();
    if (!openssl) {
      console.error(
        '\nNo certificate in certs/ and OpenSSL was not found.\n' +
          'Either install Git for Windows (it ships OpenSSL), or create one with mkcert:\n' +
          '  mkcert -install\n' +
          '  mkcert -key-file certs/key.pem -cert-file certs/cert.pem localhost 127.0.0.1 ' + lanIps.join(' ') + '\n',
      );
      process.exit(1);
    }
    await mkdir(dir, { recursive: true });
    // Config file instead of -subj/-addext flags: avoids Git Bash path mangling and old-OpenSSL issues.
    const san = ['DNS:localhost', 'IP:127.0.0.1', ...lanIps.map((ip) => `IP:${ip}`)].join(',');
    const cnf = join(dir, 'openssl.cnf');
    await writeFile(
      cnf,
      [
        '[req]', 'distinguished_name = dn', 'x509_extensions = v3', 'prompt = no',
        '[dn]', 'CN = Boardiators dev',
        '[v3]', `subjectAltName = ${san}`, 'basicConstraints = CA:FALSE',
        'keyUsage = digitalSignature, keyEncipherment', 'extendedKeyUsage = serverAuth',
      ].join('\n'),
    );
    execFileSync(openssl, [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '825',
      '-keyout', keyPath, '-out', certPath, '-config', cnf,
    ], { stdio: 'ignore' });
    console.log(`Generated a self-signed certificate in certs/ (valid for localhost, 127.0.0.1${lanIps.length ? ', ' + lanIps.join(', ') : ''}).`);
    console.log('If your LAN IP changes, delete the certs/ folder to regenerate it.\n');
  }
  return { key: await readFile(keyPath), cert: await readFile(certPath) };
}

const server = useHttps ? createHttps(await loadCertificate(), handler) : createHttp(handler);
server.listen(port, () => {
  const scheme = useHttps ? 'https' : 'http';
  console.log(`Boardiators dev server running:`);
  console.log(`  ${scheme}://localhost:${port}`);
  for (const ip of lanIps) console.log(`  ${scheme}://${ip}:${port}   (other devices on your network)`);
  console.log(`  ${scheme}://localhost:${port}/?local   (offline test mode, multiple tabs)`);
});
