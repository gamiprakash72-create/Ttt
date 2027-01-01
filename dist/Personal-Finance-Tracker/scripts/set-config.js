#!/usr/bin/env node
/* Put your PUBLIC Supabase values into an already-built standalone HTML file (no build tools, no network):
     node scripts/set-config.js <input.html> <SUPABASE_URL> <PUBLISHABLE_OR_ANON_KEY> [APP_URL] [output.html]
   Without an output name the input file is rewritten in place. Refuses service_role / secret keys. */
const fs = require('fs');
const [, , inp, url, key, appUrl, outArg] = process.argv;
if (!inp || !url || !key) { console.error('Usage: node scripts/set-config.js <input.html> <SUPABASE_URL> <KEY> [APP_URL] [output.html]'); process.exit(2); }
process.env.SUPABASE_URL = url; process.env.SUPABASE_ANON_KEY = key; if (appUrl) process.env.APP_URL = appUrl;
if (/[^\x21-\x7E]/.test(key.trim())) { console.error('The key contains spaces / line breaks / odd characters. Paste it again as one unbroken line.'); process.exit(1); }
const cfg = require('./load-env.js')();
let html = fs.readFileSync(inp, 'utf8'); const re = /window\.PFT_CONFIG=\{[^;]*\};/;
if (!re.test(html)) { console.error('No window.PFT_CONFIG block found in ' + inp); process.exit(1); }
html = html.replace(re, () => 'window.PFT_CONFIG=' + JSON.stringify(cfg) + ';');
const out = outArg || inp; fs.writeFileSync(out, html); console.log('wrote ' + out + ' for ' + cfg.supabaseUrl + (cfg.appUrl ? ' (APP_URL ' + cfg.appUrl + ')' : ''));
