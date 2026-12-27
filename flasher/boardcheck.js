// boardcheck.js: asks a board the questions of scripts/check_board.py and says what the answers mean. No page in here, so that it can be tested without one.
// Based on the diagnostics of https://github.com/LC-Linkous/espsdr-web. Copyright (C) 2026 Lauren Linkous. SPDX-License-Identifier: GPL-3.0-only
// what INFO says, and the temperature at which the observatory pauses, as in scripts/check_board.py and observatory/receiver.py
export const CHIPS = { esp32c6: { name: 'ESP32-C6', info: 'C6SDR', hot: 53 }, esp32s3: { name: 'ESP32-S3', info: 'S3SDR', hot: 68 } };
const RESETS = { 4: 'a crash', 5: 'the interrupt watchdog', 6: 'the task watchdog', 7: 'a watchdog', 9: 'a brownout: try another cable or USB port' };

/** A serial port that is asked one line and answers one line. Lines that do not fit the question, such as boot text or a late answer, are passed over. */
export class LinePort {
  constructor(port) { this.port = port; this.buffer = ''; this.want = null; this.lost = false; }
  async open() {
    await this.port.open({ baudRate: 921600 }); this.reader = this.port.readable.getReader(); this.writer = this.port.writable.getWriter(); this.pump = this.#read();
  }
  async #read() {
    const text = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await this.reader.read(); if (done) break;
        this.buffer += text.decode(value, { stream: true }); const lines = this.buffer.split('\n'); this.buffer = lines.pop().slice(-4096);
        for (const l of lines.map(q => q.trim())) if (this.want && [this.want.start, 'ERR'].flat().some(q => l.startsWith(q))) { const w = this.want; this.want = null; w.answer(l); }
      }
    } catch { /* unplugged */ }
    this.lost = true; this.want?.answer(null);
  }
  /** start: how the answer begins, one text or several. -> the answer, or null if there is none in time */
  async ask(cmd, start, ms = 2000) {
    if (this.lost) return null;
    const answer = new Promise(ok => { const t = setTimeout(() => { this.want = null; ok(null); }, ms); this.want = { start, answer: l => { clearTimeout(t); ok(l); } }; });
    try { await this.writer.write(new TextEncoder().encode(cmd + '\n')); } catch { this.lost = true; this.want?.answer(null); }
    return answer;
  }
  async close() {
    for (const f of [() => this.reader?.cancel(), () => this.pump, () => this.reader?.releaseLock(), () => this.writer?.releaseLock(), () => this.port.close()]) try { await f(); } catch { /* already gone */ }
  }
}

/** Firmware v1.2.0 and older does not mention its switch; it is for the C6 only, which has one. */
const hasSwitch = fsid => !fsid.includes('has_rf_switch=0');

/** Asks everything. The only thing it changes is the antenna switch, which ends as after power-up (ANT 0). -> [{ cmd, reply, ms }] */
export async function ask(port, step = () => {}) {
  const S = [], q = async (cmd, start, ms) => { const t = performance.now(), reply = await port.ask(cmd, start, ms), r = { cmd, reply, ms: Math.round(performance.now() - t) }; S.push(r); step(r); return reply; };
  let sync = null;
  for (let k = 0; k < 3 && !sync; k++) { const n = 'SYNC ' + (Date.now() + k) % 1e9; sync = await q(n, n); }
  if (!sync) return S;
  await q('INFO', Object.values(CHIPS).map(c => c.info)); const id = await q('FSID', 'FSID');
  if (!id?.startsWith('FSID')) return S;                                 // other firmware: ask nothing more
  await q('VERSION?', 'VERSION'); await q('TXAUDIT', 'TXAUDIT'); await q('TEMP', 'TEMP'); await q('P3ID 0', 'P3ID');
  for (const a of hasSwitch(id) ? [2, 1, 0] : [2]) await q('ANT ' + a, 'OK ANT');       // without a switch the right answer is a refusal
  await q('TXAUDIT', 'TXAUDIT'); return S;
}

/** Reads the answers. releases: release.json, or null. -> [{ level: pass | warn | fail | info, text }] */
export function judge(S, releases = null) {
  const F = [], add = (level, text) => F.push({ level, text }), get = c => S.find(s => s.cmd === c)?.reply ?? null;
  if (!S.some(s => s.cmd.startsWith('SYNC') && s.reply === s.cmd)) { add('fail', 'The board does not answer. Unplug it, plug it in again without holding BOOT, and check once more. If it stays silent, flash it.'); return F; }
  const id = get('FSID');
  if (!id?.startsWith('FSID')) { add('fail', /^\w+SDR /.test(get('INFO') || '') ? 'This board runs plain ESP-SDR, not the observatory firmware. Flash it above.' : 'The board answers, but it does not run the observatory firmware. Flash it above.'); return F; }
  const target = /\bchip=(\w+)/.exec(id)?.[1], chip = CHIPS[target], release = releases?.[target] ?? null;
  if (!chip) { add('fail', `This firmware runs on a chip that the observatory does not support: ${target || 'unknown'}.`); return F; }
  if (get('INFO')?.startsWith(chip.info)) add('pass', `Observatory firmware on an ${chip.name}.`); else add('fail', 'INFO and FSID do not agree about the chip.');
  const reset = /\breset=(\d+)/.exec(id)?.[1];
  if (RESETS[reset]) add('warn', `The last restart was caused by ${RESETS[reset]}.`);

  let v = null; try { v = JSON.parse(get('VERSION?').slice('VERSION '.length)); } catch { /* said below */ }
  if (!v?.revision) add('fail', 'It does not say which build it is.');
  else if (release && v.revision !== release.revision) add('warn', `Built from another source: ${String(v.revision).slice(0, 8)}, expected ${release.revision.slice(0, 8)} with changes.`);
  else if (release && v.build_timestamp === release.built) add('pass', `The released firmware, ${release.version}.`);
  else add('info', `Right source, but not the released file: built ${v.build_timestamp || 'at an unknown time'}. That is fine if you built it yourself.`);

  const audits = S.filter(s => s.cmd === 'TXAUDIT').map(s => /rx_only=1 boot_cal_tones=(\d+) after_boot_blocked=(\d+)/.exec(s.reply || ''));
  if (audits.some(a => a && Number(a[2]))) add('fail', 'UNPLUG THE BOARD: something tried to transmit after boot. It was blocked. Please report it as SECURITY.md says.');
  else if (audits.length < 2 || audits.some(a => !a)) add('fail', 'The transmit audit did not answer. Do not use this board until it does.');
  else add('pass', `Transmit audit: nothing tried to transmit after boot. ${audits[1][1]} calibration tones at boot, which is normal.`);

  const t = /^TEMP (-?[\d.]+)$/.exec(get('TEMP') || '')?.[1];
  if (t == null) add('fail', 'The temperature did not answer.');
  else if (t < -20 || t > 100) add('warn', `The chip temperature reads ${t} °C, which cannot be right.`);
  else if (t >= chip.hot) add('warn', `The chip is at ${t} °C. The observatory pauses at ${chip.hot} °C: give the board more air, and keep it out of the sun.`);
  else add('pass', `Chip temperature ${t} °C.`);

  if (get('P3ID 0')?.startsWith('P3ID rx_only=1')) add('pass', 'The spectrum part of the firmware answers.'); else add('fail', 'The spectrum part of the firmware does not answer.');
  if (!hasSwitch(id)) { if (get('ANT 2') === 'ERR no_rf_switch') add('pass', 'One fixed antenna, no switch, and the firmware says so.'); else add('fail', 'The board has no antenna switch, but the firmware answers as if it had one.'); return F; }
  const ant = [2, 1, 0].filter(a => get('ANT ' + a) !== 'OK ANT ' + a);
  if (ant.length) add('fail', `The antenna switch did not answer in position ${ant.join(', ')}.`); else add('pass', 'The antenna switch answers in all three positions.');
  return F;
}
