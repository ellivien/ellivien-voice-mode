// Smoke-test the served module graph at both entry URLs without opening a browser.
import assert from 'node:assert/strict';
import { get } from 'node:http';
import { Duplex, PassThrough } from 'node:stream';
import { createDemoServer } from '../apps/demo/server.mjs';

const server = createDemoServer({ fetchImpl() { throw new Error('Unexpected adapter request'); } });
const origin = 'http://127.0.0.1:4173';

// Feed the actual Node HTTP client and server a pair of connected streams.
// This checks request parsing, response headers and streamed files with no
// listening socket, browser process, external service or installed packages.
function connect() {
  const incoming = new PassThrough();
  const outgoing = new PassThrough();
  const socket = Duplex.from({ readable: incoming, writable: outgoing });
  socket.localPort = 4173;
  server.emit('connection', socket);
  return Duplex.from({ readable: outgoing, writable: incoming });
}

async function read(url) {
  const response = await new Promise((resolve, reject) => {
    get(url, { createConnection: connect }, resolve).once('error', reject);
  });
  assert.equal(response.statusCode, 200, String(url));
  response.setEncoding('utf8');
  let source = '';
  for await (const chunk of response) source += chunk;
  return { source, type: response.headers['content-type'] };
}

for (const entry of ['/', '/apps/demo/']) {
  const pending = [new URL(entry, origin)];
  const seen = new Set();
  while (pending.length) {
    const url = pending.pop();
    if (seen.has(url.href)) continue;
    assert.equal(url.origin, origin, 'The offline demo must load locally');
    const { source, type } = await read(url);
    let references;
    if (type.startsWith('text/html')) {
      references = /<(?:script|link)\b[^>]*?(?:src|href)="([^"]+)"/g;
    } else if (type.startsWith('text/css')) {
      references = /@import\s+["']([^"']+)["']/g;
    } else {
      assert.match(type, /^text\/javascript/, url.pathname);
      references = /(?:import|export)\b[^;]*?\bfrom\s+['"]([^'"]+)['"]/g;
    }
    for (const [, path] of source.matchAll(references)) pending.push(new URL(path, url));
    seen.add(url.href);
  }
  assert.ok([...seen].some(url => url.endsWith('/src/main.js')));
  assert.ok([...seen].some(url => url.endsWith('/orb.css')));
  console.log(entry + ' served ' + seen.size + ' local HTML, CSS and module resources.');
}
const config = await read(origin + '/api/config');
assert.deepEqual(JSON.parse(config.source), {
  stt: false, model: false, tts: false,
  speechLanguage: 'en-GB',
});
