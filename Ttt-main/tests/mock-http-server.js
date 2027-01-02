/* Serves tests/mock-supabase.js over plain HTTP so tests/supabase-live-test.js can be dry-run WITHOUT a Supabase project (this validates the TEST SCRIPT, not Supabase).
   Usage: node tests/mock-http-server.js   (prints SUPABASE_URL to use; Ctrl-C to stop).  Exports start() for scripted use. */
const http = require('http'), { createMock } = require('./mock-supabase.js');
function start(mock, port) {
  return new Promise(res => {
    const s = http.createServer((q, r) => { let b = ''; q.on('data', c => b += c); q.on('end', () => {
      const x = mock.handle(q.method, 'http://127.0.0.1' + q.url, q.headers, b); if (x.abort) return q.socket.destroy();
      r.writeHead(x.status, x.headers); r.end(x.body); }); });
    s.listen(port || 0, '127.0.0.1', () => res({ server: s, url: 'http://127.0.0.1:' + s.address().port, mock }));
  });
}
module.exports = { start };
if (require.main === module) start(createMock(), +process.env.PORT || 54399).then(x => console.log('MOCK (not Supabase) listening: SUPABASE_URL=' + x.url + '  SUPABASE_ANON_KEY=sb_publishable_dryrun_key_1234567890'));
