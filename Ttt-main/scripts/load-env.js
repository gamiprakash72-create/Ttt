/* Tiny .env reader (no dependency). Real environment variables win over the file. Only PUBLIC values belong in .env:
   SUPABASE_URL, SUPABASE_ANON_KEY and (optional) APP_URL. Never put a service_role / secret key here. */
const fs = require('fs'), path = require('path');
const file = path.join(__dirname, '..', '.env');
if (fs.existsSync(file)) {
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach(line => {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line); if (!m || line.trim().startsWith('#')) return;
    let v = m[2]; if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  });
}
/* validates + returns the public config object written into config.js / the standalone file */
module.exports = function publicConfig() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, ''), anon = (process.env.SUPABASE_ANON_KEY || '').trim();
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  let role = ''; try { role = JSON.parse(Buffer.from(anon.split('.')[1] || '', 'base64').toString('utf8')).role || ''; } catch (e) {}
  if (/service_role/i.test(role) || /^sb_secret_/i.test(anon)) { console.error('Refusing to build: SUPABASE_ANON_KEY is a secret / service_role key. Use the public anon (publishable) key.'); process.exit(1); }
  if (url && !/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(url)) { console.error('SUPABASE_URL must look like https://<project-ref>.supabase.co'); process.exit(1); }
  if (!!url !== !!anon) { console.error('Set BOTH SUPABASE_URL and SUPABASE_ANON_KEY (or neither).'); process.exit(1); }
  if (appUrl && !/^https?:\/\/[^\s]+$/i.test(appUrl)) { console.error('APP_URL must be a full http(s) address such as https://my-app.netlify.app'); process.exit(1); }
  const cfg = { supabaseUrl: url, supabaseAnonKey: anon };
  if (appUrl) cfg.appUrl = appUrl;
  /* login is mandatory unless a build explicitly sets REQUIRE_LOGIN=false (used only by the offline regression tests) */
  if (/^(false|0|no)$/i.test(process.env.REQUIRE_LOGIN || '')) { cfg.requireLogin = false; console.warn('WARNING: REQUIRE_LOGIN=false - this build does NOT force sign-in. Never deploy it.'); }
  return cfg;
};
