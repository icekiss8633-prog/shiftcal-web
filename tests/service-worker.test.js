const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', 'service-worker.js'), 'utf8');

assert(source.includes("const CACHE = 'shiftcal-web-v20'"));
for (const asset of ['ledger.js', 'ledger.css', 'edits.js']) assert(source.includes("'./" + asset + "'"));
assert(source.includes("'./calendar-sync.js'") && source.includes("'./calendar-ui.js'"));
assert(source.includes('self.registration.scope'), 'external requests must bypass the offline cache');
assert(source.includes("cache: 'reload'"), 'new cache installation should bypass stale HTTP-cached assets');
assert(source.includes('self.skipWaiting()'), 'new service worker should activate without waiting for every tab to close');
assert(source.includes('self.clients.claim()'), 'new service worker should control open pages after activation');
assert(source.includes("'./app.js'"), 'application script should remain in the offline cache');

console.log('service worker update contract: PASS');
