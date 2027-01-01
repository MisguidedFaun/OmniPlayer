// node alerts-sync.mjs   Two and three computers that share one list of live alerts, without a browser.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const SRC = path.resolve(import.meta.dirname, '../src');
const code = [ 'agreed.js', 'sites.js', 'icon.js', 'background-common.js' ].map(f => fs.readFileSync(path.join(SRC, f), 'utf8')).join('\n');
const copy = v => v === undefined ? v : JSON.parse(JSON.stringify(v));
let clock = 1e12;

// What a browser keeps in one area.
function area(name, tell, fail = () => false) {
	const data = {};
	const get = keys => copy(keys === null ? data : Object.fromEntries((Array.isArray(keys) ? keys : [ keys ]).filter(k => k in data).map(k => [ k, data[k] ])));
	return { data, writes: 0, get(keys, fn) { const r = get(keys); if (fn) fn(r); return Promise.resolve(r); },
		put(k, v) { const old = data[k]; if (v === undefined) delete data[k]; else data[k] = copy(v); if (JSON.stringify(old) !== JSON.stringify(data[k])) tell({ [k]: { oldValue: old, newValue: data[k] } }, name); },
		async set(items) { if (fail()) throw new Error('quota'); this.writes++; for (const [k, v] of Object.entries(items)) this.put(k, v); },
		async remove(keys) { for (const k of [].concat(keys)) this.put(k); } };
}
function computer({ alerts, offset = 0, agreed = true, full = false } = {}) {
	const listeners = [], messages = [];
	const tell = (c, a) => listeners.forEach(f => f(c, a));
	const none = { addListener() {} };
	const local = area('local', tell), sync = area('sync', tell, () => full);
	if (alerts) local.data.oLiveAlerts = copy(alerts);
	if (agreed) local.data.nAgreed = 2;
	const chrome = { storage: { local, sync, onChanged: { addListener: f => listeners.push(f) } }, runtime: { onMessage: { addListener: f => messages.push(f) }, onStartup: none, getURL: s => s },
		alarms: { onAlarm: none, get: async () => null, create: async () => {}, clear: async () => {} }, notifications: { onClicked: none }, contextMenus: { onClicked: none, create() {}, removeAll(f) { f && f(); } }, webNavigation: { onCommitted: none }, tabs: {}, windows: {}, action: { setIcon: async () => {}, onClicked: none } };
	class Clock extends Date { static now() { return clock + offset; } }
	const c = vm.createContext({ chrome, browser: undefined, api: chrome, navigator: { userAgent: 'Chrome' }, console: { warn() {}, error: console.error, log() {} }, Date: Clock, setTimeout, clearTimeout, URL, AbortSignal, fetch: () => Promise.reject(new Error('offline')) });
	vm.runInContext(code, c);
	return { local, sync, settle: () => vm.runInContext('alertsQueue', c), list: () => Object.keys(local.data.oLiveAlerts || {}).sort().join(),
		async set(login, on) { clock += 1000; await vm.runInContext(`alertsRun(() => alertsSet(${JSON.stringify(login)}, ${on ? `{ sName: ${JSON.stringify(login.toUpperCase())}, sStream: null, nSeenAt: 0 }` : 'null'}))`, c); await rest(); } };
}
const rest = async () => { for (let i = 0; i < 60; i++) await new Promise(r => setImmediate(r)); };
// The browser's sync: what the server has wins over this computer's change, as in Firefox.
const sent = new WeakMap();
async function exchange(server, ...all) {
	for (let round = 0; round < 3; round++) for (const c of all) {
		await rest();
		const before = sent.get(c) || {}, mine = c.sync.data;
		const keys = new Set([ ...Object.keys(server), ...Object.keys(mine), ...Object.keys(before) ]);
		for (const k of keys) {
			const s = JSON.stringify(server[k]), b = JSON.stringify(before[k]), m = JSON.stringify(mine[k]);
			if (s !== b) c.sync.put(k, server[k]); else if (m !== b) { if (mine[k] === undefined) delete server[k]; else server[k] = copy(mine[k]); }
		}
		sent.set(c, copy(server)); await rest();
	}
}
const old = (...logins) => Object.fromEntries(logins.map(l => [ l, { sName: l, sStream: '', nSeenAt: 5 } ]));
let n = 0;
async function test(name, run) { await run(); n++; console.log('ok  ', name); }

await test('two old lists are merged, nothing is lost', async () => {
	const a = computer({ alerts: old('rdu', 'kick:one') }), b = computer({ alerts: old('rdu', 'asmon', 'constructor') }), s = {};
	await exchange(s, a, b); assert.equal(a.list(), 'asmon,constructor,kick:one,rdu'); assert.equal(b.list(), a.list());
	assert.equal(a.local.data.oLiveAlerts.rdu.nSeenAt, 5); assert.equal(a.local.data.oLiveAlerts.asmon.sStream, null);
	const w = a.sync.writes; await exchange(s, a, b); assert.equal(a.sync.writes, w, 'writes again and again');
});
await test('on and off follow to the other computer, and off stays off', async () => {
	const a = computer({ alerts: old('rdu') }), b = computer({ alerts: old('rdu') }), s = {};
	await exchange(s, a, b); await a.set('new', true); await exchange(s, a, b); assert.equal(b.list(), 'new,rdu'); assert.equal(b.local.data.oLiveAlerts.new.sName, 'NEW');
	await b.set('rdu', false); await exchange(s, a, b); assert.equal(a.list(), 'new'); assert.equal(b.list(), 'new');
	await exchange(s, a, b); assert.equal(a.list(), 'new'); await a.set('rdu', true); await exchange(s, a, b); assert.equal(b.list(), 'new,rdu');
});
await test('a computer that was away learns what was turned off', async () => {
	const a = computer({ alerts: old('rdu', 'x') }), b = computer(), s = {};
	await exchange(s, a, b); await b.set('x', false); await exchange(s, b); await a.set('y', true); await exchange(s, a, b); assert.equal(a.list(), 'rdu,y'); assert.equal(b.list(), 'rdu,y');
});
await test('the latest choice wins, also when the server has an older one', async () => {
	const a = computer(), b = computer(), s = {};
	await a.set('x', true); await exchange(s, a, b); await a.set('x', false); await b.set('x', true); await a.set('x', false);
	await exchange(s, b, a); assert.equal(a.list(), ''); assert.equal(b.list(), ''); await b.set('x', true); await exchange(s, a, b); assert.equal(a.list(), 'x');
});
await test('a clock that is an hour ahead does not block changes', async () => {
	const a = computer({ offset: 3600e3 }), b = computer(), s = {};
	await a.set('x', true); await exchange(s, a, b); await b.set('x', false); await exchange(s, a, b); assert.equal(a.list(), ''); assert.equal(b.list(), '');
});
await test('channels turned off long ago are forgotten, without going back and forth', async () => {
	const a = computer(), b = computer(), s = {};
	for (let i = 0; i < 170; i++) { await a.set(`c${i}`, true); await a.set(`c${i}`, false); }
	await a.set('rdu', true); await exchange(s, a, b); assert.equal(Object.keys(s).length, 151); assert.equal(Object.keys(b.local.data.oLiveAlertsOff).length, 150); assert.equal(b.list(), 'rdu');
	clock += 400 * 86400e3; await a.set('z', true); await exchange(s, a, b); assert.deepEqual(Object.keys(s).sort(), [ 'alert.rdu', 'alert.z' ]); assert.equal(b.list(), 'rdu,z');
});
await test('no sync before the viewer agreed, and a full one does not harm the list', async () => {
	const a = computer({ alerts: old('rdu'), agreed: false }); await rest(); assert.deepEqual(a.sync.data, {});
	await a.local.set({ nAgreed: 2 }); await rest(); assert.ok(a.sync.data['alert.rdu']);
	const b = computer({ alerts: old('rdu'), full: true }); await b.set('x', true); assert.equal(b.list(), 'rdu,x');
});
await test('strange items from the sync are ignored', async () => {
	const a = computer({ alerts: old('rdu') }); await rest();
	for (const [k, v] of [ [ 'alert.BAD NAME', { nSetAt: 9 } ], [ 'alert.ok', { nSetAt: 'x', sName: 7 } ], [ 'alert.nul', null ], [ 'else', 1 ] ]) a.sync.put(k, v);
	await rest(); assert.equal(a.list(), 'ok,rdu'); assert.equal(a.local.data.oLiveAlerts.ok.sName, 'ok');
});
console.log(`ALL ${n} PASSED`);
