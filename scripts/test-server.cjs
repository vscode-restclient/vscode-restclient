// The test server shared by the integration suite and the runner's.
//
// It answers just enough to assert what arrived: an echo by default, status
// codes on demand, JSON, XML, text, HTML, a redirect, slowness, an SSE stream and a
// hand-written echo WebSocket (RFC 6455, text frames), so as not to pull in a
// dependency just for testing.
//
//   node test-server.cjs [host]   -> prints {"port": N}
const http = require('http');
const crypto = require('crypto');

const host = process.argv[2] || '127.0.0.1';

const json = (r, status, body, extra = {}) => {
  r.writeHead(status, { 'content-type': 'application/json', ...extra });
  r.end(JSON.stringify(body, null, 1));
};

const s = http.createServer((q, r) => {
  let b = '';
  q.on('data', c => b += c);
  q.on('end', () => {
    const u = q.url;
    const eco = () => ({ method: q.method, path: u, header: q.headers['x-test'] || null, agent: q.headers['user-agent'] || null, received: b });
    if (u.startsWith('/status/')) { const c = Number(u.split('/')[2]) || 500; return json(r, c, { error: 'oops', status: c }, { 'x-path': u }); }
    if (u === '/redirige') { r.writeHead(302, { location: '/destino' }); return r.end(); }
    if (u === '/slow') { return setTimeout(() => json(r, 200, eco(), { 'x-path': u }), 1500); }
    if (u === '/list') { return json(r, 200, { items: [{ id: 7 }, { id: 9 }] }, { 'x-path': u }); }
    if (u === '/json') { return json(r, 200, { nested: { a: 1, b: [1, 2, 3] } }, { 'x-path': u }); }
    if (u === '/text') { r.writeHead(200, { 'content-type': 'text/plain', 'x-path': u }); return r.end('plain text here'); }
    if (u === '/xml') { r.writeHead(200, { 'content-type': 'application/xml', 'x-path': u }); return r.end('<root><child>value</child></root>'); }
    // The header name goes out in lower case, as written here: many servers send it so (#108).
    if (u === '/html') { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-path': u }); return r.end('<!DOCTYPE html><html><body><h1>hello</h1></body></html>'); }
    if (u === '/auth') { return json(r, 200, { token: 'tok-123' }); }
    // A cookie, to see which folder the cookie jar writes it to.
    if (u.startsWith('/cookie/set/')) { return json(r, 200, { set: u.split('/')[3] }, { 'set-cookie': `rcmark=${u.split('/')[3]}; Path=/` }); }
    if (u.startsWith('/echo')) { return json(r, 200, { path: u, header: q.headers['x-test'] || null, authorization: q.headers.authorization || null, received: b }); }
    if (u.startsWith('/facturas')) {
      const ok = q.headers.authorization === 'Bearer tok-123';
      return json(r, ok ? 200 : 401, { total: ok ? 3 : 0, authorization: q.headers.authorization || null });
    }
    if (u === '/not-found') { return json(r, 404, { error: 'no existe' }); }
    if (u.startsWith('/sse-forever')) {
      // A stream that does not end by itself: only Cancel Request ends it.
      r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      r.write('data: first\n\n');
      const beat = setInterval(() => r.write(': latido\n\n'), 200);
      r.on('close', () => clearInterval(beat));
      return;
    }
    if (u.startsWith('/sse-broken')) {
      // One event, and the connection is cut, as a network that fails midway.
      r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      r.write('data: first\n\n');
      setTimeout(() => r.socket.destroy(), 1500);
      return;
    }
    if (u.startsWith('/sse')) {
      // Three spaced-out events: the panel has to paint them as they arrive.
      r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-path': u });
      r.write(': latido\n\n');
      const events = ['{"delta":"Hola"}', '{"delta":" mundo"}', '[DONE]'];
      let i = 0;
      const tick = setInterval(() => {
        if (i < events.length) {
          r.write(`id: ${i + 1}\nevent: token\ndata: ${events[i++]}\n\n`);
        } else {
          clearInterval(tick);
          r.end();
        }
      }, 200);
      return;
    }
    json(r, 200, eco(), { 'x-path': u });
  });
});

// --- Echo WebSocket: greets on connect and returns "eco: <message>" ----------
s.on('upgrade', (q, socket) => {
  const key = q.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const aceptar = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${aceptar}`, '', ''].join('\r\n'));
  const enviar = (text) => {
    const data = Buffer.from(text, 'utf8');
    const header = data.length < 126
      ? Buffer.from([0x81, data.length])
      : Buffer.concat([Buffer.from([0x81, 126]), Buffer.from([(data.length >> 8) & 0xff, data.length & 0xff])]);
    socket.write(Buffer.concat([header, data]));
  };
  enviar(`hola ${q.headers['x-test'] || 'anonimo'}`);
  let rest = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    rest = Buffer.concat([rest, chunk]);
    for (;;) {
      if (rest.length < 2) return;
      const opcode = rest[0] & 0x0f;
      const masked = (rest[1] & 0x80) !== 0;
      let frameLength = rest[1] & 0x7f;
      let pos = 2;
      if (frameLength === 126) { if (rest.length < 4) return; frameLength = rest.readUInt16BE(2); pos = 4; }
      else if (frameLength === 127) { if (rest.length < 10) return; frameLength = Number(rest.readBigUInt64BE(2)); pos = 10; }
      const frameEnd = pos + (masked ? 4 : 0) + frameLength;
      if (rest.length < frameEnd) return;
      let payload = rest.subarray(pos + (masked ? 4 : 0), frameEnd);
      if (masked) {
        const mascara = rest.subarray(pos, pos + 4);
        payload = Buffer.from(payload.map((b, i) => b ^ mascara[i % 4]));
      }
      rest = rest.subarray(frameEnd);
      if (opcode === 0x8) { socket.write(Buffer.from([0x88, 0])); socket.end(); return; }
      if (opcode === 0x9) { socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); continue; }
      if (opcode === 0x1) enviar(`eco: ${payload.toString('utf8')}`);
    }
  });
  socket.on('error', () => { /* the client left */ });
});

s.listen(0, host, () => console.log(JSON.stringify({ port: s.address().port })));
