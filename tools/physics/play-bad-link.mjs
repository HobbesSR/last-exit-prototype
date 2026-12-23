// Play the local game over a bad link (#2178): opens a Chrome window on a running `npm run dev`, whose WebTransport goes
// through the lossy relay the transport studies use. The match is an ordinary one; only packets are late or lost.
// Usage: node tools/physics/play-bad-link.mjs [--profile=typical|wifi|poor|bursty|good|lan] [--url=http://127.0.0.1:3100]
import { chromium } from '@playwright/test';
import { startLossyRelay } from '../../tests/helpers/lossy-relay.js';
import { chooseProfiles } from '../../tests/helpers/network-profiles.js';

const option = (name, otherwise) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? otherwise;
const url = new URL(option('url', 'http://127.0.0.1:3100')), [profile] = chooseProfiles(option('profile', 'typical'));
const offered = await fetch(new URL('/api/transport', url)).then(r => r.json(), () => null);
if (!offered?.webTransport) throw new Error(`${url.origin} offers no WebTransport: start it with npm run dev`);
const relay = await startLossyRelay({ target: offered.webTransport.port, profile: { ...profile, ordered: true }, seed: Date.now() });
const browser = await chromium.launch({ channel: 'chrome', headless: process.argv.includes('--headless') });
const closed = new Promise(resolve => browser.once('disconnected', resolve));
const page = await browser.newPage({ viewport: null });
await page.route('**/api/transport', route => route.fulfill({ json: { ...offered, webTransport: { ...offered.webTransport, port: relay.port } } }));
// The fallback socket would go around the relay.
url.searchParams.set('transport', 'wt');
await page.goto(url.href);
page.once('close', () => browser.close());
console.log(`${profile.name}: ${profile.rtt} ms round trip, ${profile.jitter} ms mean jitter each way, ${profile.loss * 100}% loss. Close the window to stop.`);
const report = async () => { const n = await relay.counts(); console.log(`${n.up + n.down} packets, ${n.upDropped + n.downDropped} lost`); };
const early = setTimeout(report, 5000);
await closed;
clearTimeout(early);
await report();
await relay.stop();
