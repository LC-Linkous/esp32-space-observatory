// test_flasher.mjs: the firmware page without a board or a browser. What the check says about good and bad answers, what it sends, which files are accepted, and the order of a flash.
// Copyright (C) 2026 Lauren Linkous. SPDX-License-Identifier: GPL-3.0-only
import { readFileSync } from 'node:fs';
import { LinePort, ask, judge } from '../flasher/boardcheck.js';
import { flash } from '../flasher/esptool/flasher.js';
import { identify } from '../flasher/image.js';
const releases = JSON.parse(readFileSync(new URL('../flasher/release.json', import.meta.url))), release = releases.esp32c6, bad = [];
const check = (what, ok) => { console.log(ok ? 'PASS' : 'FAIL', what); if (!ok) bad.push(what); };
const VERSION = b => `VERSION {"revision":"${release.revision}","build_timestamp":"${b}","profile":"esp32c6"}`;
const GOOD = { INFO: 'C6SDR 6 burst 16380', FSID: 'FSID chip=esp32c6 cpu_mhz=160 temp=43.8 reset=1', 'VERSION?': VERSION(release.built), TXAUDIT: 'TXAUDIT rx_only=1 boot_cal_tones=54 after_boot_blocked=0 slots=1', TEMP: 'TEMP 43.8',
  'P3ID 0': 'P3ID rx_only=1 cpu_mhz=160 tones_after=0', 'ANT 0': 'OK ANT 0', 'ANT 1': 'OK ANT 1', 'ANT 2': 'OK ANT 2' };

/** a serial port with a board behind it that answers from a table, with boot text before and the answer in two pieces */
function board(table) {
  let out; const sent = [];
  return { sent, async open() { this.readable = new ReadableStream({ start(c) { out = c; } }); this.writable = new WritableStream({ write(b) { const l = new TextDecoder().decode(b).trim(); sent.push(l); const r = !table ? null : l.startsWith('SYNC') ? l : table[l]; if (r) { out.enqueue(new TextEncoder().encode('boot text\n' + r.slice(0, 4))); out.enqueue(new TextEncoder().encode(r.slice(4) + '\r\n')); } } }); },
    async close() { if (this.readable.locked || this.writable.locked) throw new Error('still locked'); this.closed = true; } };
}
async function run(table) { const b = board(table), p = new LinePort(b), q = p.ask.bind(p); p.ask = (c, s) => q(c, s, 60); await p.open(); const steps = await ask(p); await p.close(); return { b, steps, found: judge(steps, releases) }; }
const has = (r, level, text) => r.found.some(f => f.level === level && f.text.includes(text));

let r = await run(GOOD);
check('a good board: every finding passes', r.found.length >= 6 && r.found.every(f => f.level === 'pass'));
check('the port is closed, the antenna switch is back at ANT 0', r.b.closed && r.b.sent.filter(c => c.startsWith('ANT')).at(-1) === 'ANT 0');
check('only questions and the antenna switch are sent', r.b.sent.every(c => /^(SYNC \d+|INFO|FSID|VERSION\?|TXAUDIT|TEMP|P3ID 0|ANT [012])$/.test(c)));
check('a blocked transmit attempt: unplug the board', has(await run({ ...GOOD, TXAUDIT: GOOD.TXAUDIT.replace('blocked=0', 'blocked=1') }), 'fail', 'UNPLUG'));
check('no transmit audit: fail', has(await run({ ...GOOD, TXAUDIT: undefined }), 'fail', 'transmit audit did not answer'));
r = await run({ INFO: GOOD.INFO, FSID: 'ERR command' }); check('plain ESP-SDR is named, and its antenna switch is left alone', has(r, 'fail', 'plain ESP-SDR') && !r.b.sent.some(c => c.startsWith('ANT')));
r = await run(null); check('a silent board', has(r, 'fail', 'does not answer') && r.found.length === 1);
check('a hot chip', has(await run({ ...GOOD, TEMP: 'TEMP 55.8' }), 'warn', 'more air'));
check('a brownout', has(await run({ ...GOOD, FSID: GOOD.FSID.replace('reset=1', 'reset=9') }), 'warn', 'brownout'));
check('a build of your own is no fault', has(await run({ ...GOOD, 'VERSION?': VERSION('2026-01-01T00:00:00Z') }), 'info', 'built it yourself'));
const S3 = { ...GOOD, INFO: 'S3SDR 6 burst 16380', FSID: 'FSID chip=esp32s3 cpu_mhz=240 temp=55.0 reset=1 has_rf_switch=0 iq_invert=1', 'VERSION?': VERSION(releases.esp32s3.built).replace('esp32c6', 'esp32s3'), TEMP: 'TEMP 55.0', 'ANT 1': 'ERR no_rf_switch', 'ANT 2': 'ERR no_rf_switch' };
r = await run(S3); check('a good ESP32-S3: every finding passes, also at 55 degrees, and it has no switch', r.found.every(f => f.level === 'pass') && has(r, 'pass', 'no switch') && has(r, 'pass', releases.esp32s3.version));
check('an ESP32-S3 at 68 degrees is hot', has(await run({ ...S3, TEMP: 'TEMP 68.0' }), 'warn', 'more air'));
check('another chip is refused', has(await run({ ...GOOD, FSID: 'FSID chip=esp32 cpu_mhz=240' }), 'fail', 'does not support'));
check('a stuck antenna switch', has(await run({ ...GOOD, 'ANT 1': 'ERR' }), 'fail', 'position 1'));

/** esptool-js without a board */
function tool(chip, fail) {
  const did = [];
  return { did, Transport: class { async disconnect() { did.push('disconnect'); } }, ESPLoader: class {
    chip = {}; async main() { return chip; } async eraseFlash() { did.push('erase'); } async after() { did.push('reset'); }
    async writeFlash(o) { did.push('write ' + o.fileArray.map(f => f.address + '+' + f.data.length)); if (fail) throw new Error('lost'); } } };
}
let t = tool('ESP32-C6 (QFN40)'); await flash(async () => [{ name: 'x', address: 0, data: new Uint8Array(8) }], { impl: t }); check('flash: erase, write at 0, reset, let go', t.did.join() === 'erase,write 0+8,reset,disconnect');
t = tool('ESP32-C3 (QFN32)'); const e = await flash(async target => { if (!releases[target]) throw new Error('wrong chip'); }, { impl: t }).catch(q => q); check('another chip: nothing is erased', e.message === 'wrong chip' && t.did.join() === 'disconnect');

/** the skeleton of a merged file: two image headers, a partition table, and the texts of the firmware */
function merged(chip, { app = chip, audit = 'TXAUDIT rx_only=1' } = {}) {
  const b = new Uint8Array(0x10000 + 4096), put = (at, id) => { b[at] = 0xe9; b[at + 12] = id; }; put(0, chip); put(0x10000, app); b[0x8000] = 0xaa; b[0x8001] = 0x50;
  b.set(new TextEncoder().encode(`ESP-SDR-VERSION:{"revision":"x-dirty","build_timestamp":"2026-01-01T00:00:00Z"}\0${audit}`), 0x10000 + 64); return b;
}
const refused = async (b, text) => { try { await identify(b, releases); return false; } catch (q) { return q.message.includes(text); } };
const own = await identify(merged(13), releases), s3 = await identify(merged(9), releases);
check('your own build: chip and time are read from the file, and it is not called released', own.target === 'esp32c6' && s3.target === 'esp32s3' && own.release === null && own.built === '2026-01-01T00:00:00Z');
const like = merged(13), sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', like))].map(q => q.toString(16).padStart(2, '0')).join('');
check('a released file is known by its SHA-256', (await identify(like, { esp32c6: { size: like.length, sha256: sum } })).release !== null);
check('refused: something else, one part of a build, another chip, two chips, no transmit audit', await refused(new Uint8Array(0x20000), 'not a firmware file') && await refused(merged(13).slice(0x10000), 'one part') && await refused(merged(5), 'does not support') && await refused(merged(13, { app: 9 }), 'does not support') && await refused(merged(13, { audit: '' }), 'no transmit audit'));
const cut = merged(13); cut[0x8000] = 0xff; check('refused: esp_sdr.bin alone, however long', await refused(cut, 'one part'));
const guide = readFileSync(new URL('../firmware/README.md', import.meta.url), 'utf8');
check('release.json is complete, and the guide links the same C6 file', guide.includes(release.url) && Object.entries(releases).every(([k, q]) => /^[0-9a-f]{64}$/.test(q.sha256) && q.size > 0 && q.file.startsWith(k + '-') && q.url.endsWith('/' + q.version + '/' + q.file)));
if (bad.length) { console.log(bad.length + ' FAILED'); process.exit(1); }
