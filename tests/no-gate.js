/* TEST HARNESS ONLY. The pre-existing feature suites (statements, Notes, ledger, PDF, PWA, ... ) were written for a local-first app and open the dashboard directly.
   Login is now MANDATORY by default, so these suites run with the documented config switch requireLogin:false (forced here for every page the test opens, whatever
   config the page loads). That keeps all their financial / offline / layout assertions meaningful. The mandatory-login behaviour itself is tested ONLY by
   tests/email-auth-browser-test.js (which does NOT load this file). Never ship a build with requireLogin:false. */
const { chromium } = require('playwright');
const FORCE = () => {
  let cfg = {};
  Object.defineProperty(window, 'PFT_CONFIG', { configurable: true, get() { return cfg; }, set(v) { cfg = Object.assign({}, v, { requireLogin: false }); } });
};
const origLaunch = chromium.launch.bind(chromium);
chromium.launch = async (...a) => {
  const br = await origLaunch(...a), nc = br.newContext.bind(br);
  br.newContext = async (...b) => { const c = await nc(...b); await c.addInitScript(FORCE); return c; };
  br.newPage = async (o) => { const c = await br.newContext(o); return c.newPage(); };
  return br;
};
