// page.js: flash and check a board in the browser. The same files work in two places: at /flash of observatory/server.py, which also offers the firmware files it finds under build/,
// and on any static web site, which can have the released files next to them. Nothing is fetched from anywhere else. A file can always be dropped on the page.
// Copyright (C) 2026 Lauren Linkous. SPDX-License-Identifier: GPL-3.0-only
import { flash } from './esptool/flasher.js';
import { LinePort, ask, judge } from './boardcheck.js';
import { identify } from './image.js';

const $ = id => document.getElementById(id), el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const serial = 'serial' in navigator; let releases = {}, files = [], server = null, working = false, report = null;
const say = (id, text, cls = '') => { $(id).textContent = text; $(id).className = 'state ' + cls; };

/** The board is free unless the observatory behind this page is using it. */
const free = () => !server || server.mode === 'demo' || (server.paused && server.health?.state === 'paused');
function buttons() { const ok = serial && free() && !working; $('flash').disabled = !ok || !files.length; $('check').disabled = !ok; $('file').disabled = $('which').disabled = working; }

const describe = f => `${f.release ? 'Released ' + f.release.version : 'Your own build'}, ${releases[f.target].chip}${f.release ? '' : ', built ' + (f.built || 'at an unknown time')}`;

/** Files to choose from: released ones first. The first entry lets the page pick the released file for the chip it finds. */
function list(select = null) {
  files.sort((a, b) => !a.release - !b.release); const both = new Set(files.filter(f => f.release).map(f => f.target)).size > 1, o = files.map((f, i) => { const e = el('option', describe(f) + (f.from ? ` (${f.from})` : '')); e.value = i; return e; });
  if (both) { const e = el('option', 'Released, the right one for the chip on the board'); e.value = 'auto'; o.unshift(e); }
  $('which').replaceChildren(...o); $('choose').hidden = !files.length; if (select) $('which').value = files.indexOf(select); explain(); buttons();
}
function explain() {
  const f = files[$('which').value];
  if (files.length) say('flashstate', f && !f.release ? 'Ready to flash. This is your own build: the page cannot check that it only receives. firmware/build.sh did, if it ended with PASS.' : 'Ready to flash.', f && !f.release ? '' : 'good');
}
async function add(bytes, from, select) {
  const f = { ...await identify(bytes, releases), from }, same = files.find(q => q.data.length === bytes.length && q.data.every((b, i) => b === bytes[i]));
  if (!same) files.push(f); list(select ? same || f : null);
}
async function take(f) { if (!f || working) return; try { await add(new Uint8Array(await f.arrayBuffer()), f.name, true); } catch (e) { say('flashstate', `${f.name}: ${e.message}`, 'bad'); } }

function trouble(e) {
  const m = String(e?.message || e);
  if (/No port selected/i.test(m)) return 'No board chosen.';
  if (/open/i.test(m) && /port/i.test(m)) return 'The port cannot be opened. Something else is using it, or you need permission: see below.';
  return m;
}

async function doFlash() {
  working = true; buttons(); $('bar').hidden = false; $('bar').value = 0; $('logbox').hidden = false; $('log').textContent = '';
  const log = t => { $('log').textContent += String(t).replace(/\r/g, '').replace(/\n?$/, '\n'); };
  try {
    const f = await flash(async (target, facts) => {
      const name = facts.chip.split(' (')[0], size = /^(\d+)(KB|MB)$/.exec(facts.flash_size);
      if (!releases[target]) throw new Error(`This board has an ${name}. The firmware is for ${Object.values(releases).map(r => r.chip).join(' and ')}. Nothing was erased or written.`);
      const file = $('which').value === 'auto' ? files.find(f => f.release && f.target === target) : files[$('which').value];
      if (file?.target !== target) throw new Error(`This board has an ${name}, but the file is for the ${releases[file.target].chip}. Choose another file. Nothing was erased or written.`);
      if (size && Number(size[1]) * (size[2] === 'MB' ? 1024 : 1) < 4096) throw new Error(`This board has only ${facts.flash_size} of flash, and the firmware is made for 4 MB. Nothing was erased or written.`);
      return [{ name: 'the firmware', address: 0, data: file.data }];
    }, { onLog: log, onPhase: t => { say('flashstate', t + '…'); log('- ' + t); }, onProgress: x => { $('bar').value = x; say('flashstate', `Writing, ${Math.round(x * 100)} %…`); } });
    say('flashstate', `Done in ${Math.round(f.seconds)} s. Unplug the board, plug it in again, then check it below.`, 'good');
  } catch (e) {
    say('flashstate', trouble(e) + (e.facts?.erase_ok === 'yes' && e.facts.flash_ok !== 'yes' ? ' The board is empty now, so flash it again.' : ''), 'bad'); log('! ' + (e?.message || e));
  }
  $('bar').hidden = true; working = false; buttons();
}

async function doCheck() {
  let port; working = true; buttons(); $('findings').replaceChildren(); $('replies').replaceChildren(); $('repliesbox').hidden = $('report').hidden = true; say('checkstate', 'Choose the board…');
  try {
    port = new LinePort(await navigator.serial.requestPort()); await port.open(); say('checkstate', 'Asking the board…'); await new Promise(ok => setTimeout(ok, 500));
    const steps = await ask(port, r => { const tr = el('tr'); tr.append(el('td', r.cmd), el('td', r.reply ?? 'no answer'), el('td', r.ms + ' ms', 'n')); $('replies').append(tr); }), findings = judge(steps, releases);
    $('findings').replaceChildren(...findings.map(f => { const li = el('li', null, f.level); li.append(el('b', f.level.toUpperCase()), el('span', f.text)); return li; }));
    const n = l => findings.filter(f => f.level === l).length, s = k => `${k} ${k === 1 ? 'problem' : 'problems'}`;
    if (n('fail')) say('checkstate', s(n('fail')) + ' found.', 'bad'); else say('checkstate', n('warn') ? 'It works, but look at the warnings.' : 'All good.', 'good');
    report = { type: 'board-check', made: new Date().toISOString(), releases: Object.fromEntries(Object.entries(releases).map(([k, r]) => [k, r.version])), browser: navigator.userAgent, findings, steps }; $('repliesbox').hidden = $('report').hidden = false;
  } catch (e) { say('checkstate', trouble(e), 'bad'); }
  await port?.close(); working = false; buttons();
}

function save() {
  const a = el('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 1) + '\n'], { type: 'application/json' })); a.download = 'board-check-' + report.made.slice(0, 19).replace(/[:T]/g, '-') + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Behind observatory/server.py: is it using the board? */
async function watch() {
  try { const q = await (await fetch('../api/state')).json(); server = { mode: q.mode, paused: q.paused, health: q.health }; } catch { if (server) server = { ...server, mode: 'demo' }; }      // the server has stopped, so the board is free
  const live = server?.mode === 'live'; $('busy').hidden = !live;
  if (live) { $('busytext').textContent = free() ? 'The observatory is paused, the board is free.' : server.paused ? 'The observatory is finishing its recording. This can take half a minute…' : 'The observatory is using the board.'; $('pause').textContent = server.paused ? 'Resume the observatory' : 'Pause the observatory'; $('pause').disabled = working; }
  buttons();
}

async function start() {
  if (!serial) { $('noserial').hidden = false; $('noserial').textContent = isSecureContext ? 'This browser cannot reach a USB board. Use Chrome or Edge on a computer.' : 'Browsers allow USB only on a page from this computer. Open http://127.0.0.1 and the port of the observatory, on the computer that has the board.'; }
  $('flash').onclick = doFlash; $('check').onclick = doCheck; $('report').onclick = save;
  if (/\/flash\/(index\.html)?$/.test(location.pathname)) {          // part of the observatory
    const r = await fetch('../api/state').catch(() => null);
    if (r?.ok) { $('home').hidden = false; $('pause').onclick = async () => { await fetch('../api/rx/pause', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paused: !server.paused }) }); watch(); }; await watch(); setInterval(watch, 2000); }
  }
  releases = await (await fetch('release.json')).json(); const all = Object.values(releases);
  $('facts').textContent = `Released firmware: ${all.map(r => `${r.chip} ${r.version}`).join(', ')}. The page looks into the file and asks the chip before it erases anything.`;
  $('downloads').replaceChildren(...all.flatMap((r, i) => { const a = el('a', r.chip); a.href = r.url; a.rel = 'noopener'; return i ? [' or ', a] : [a]; }));
  $('file').onchange = async () => { await take($('file').files[0]); $('file').value = ''; }; $('which').onchange = explain;
  const drop = $('drop'); for (const e of ['dragover', 'drop']) addEventListener(e, q => q.preventDefault());                       // a file dropped beside the field must not replace the page
  drop.ondragover = () => drop.classList.add('over'); drop.ondragleave = () => drop.classList.remove('over'); drop.ondrop = e => { drop.classList.remove('over'); take(e.dataTransfer.files[0]); };
  const here = server ? (await (await fetch('files.json')).json()).files : all.map(r => r.file);                                  // the observatory says what it has; a web site has the released files or nothing
  for (const name of here) try { const r = await fetch(name); if (r.ok) await add(new Uint8Array(await r.arrayBuffer()), server ? name : ''); } catch { /* not a file for this page */ }
  buttons();
}
start().catch(e => { $('facts').textContent = 'This page did not load completely: ' + (e?.message || e); });
