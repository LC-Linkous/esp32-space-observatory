// image.js: what a firmware file is, read from the file itself. No page in here, so that it can be tested without one.
// Copyright (C) 2026 Lauren Linkous. SPDX-License-Identifier: GPL-3.0-only
const CHIP = { 13: 'esp32c6', 9: 'esp32s3' }, PARTITIONS = 0x8000, APP = 0x10000, LIMIT = 4 << 20;
const hex = b => [...new Uint8Array(b)].map(q => q.toString(16).padStart(2, '0')).join('');
const chipAt = (b, at) => b[at] === 0xe9 ? b[at + 12] | b[at + 13] << 8 : null;      // ESP image header: magic byte, and the chip it is for

/** Throws, in words for the page, unless the bytes are one merged file of the observatory firmware. releases: release.json. -> { target, release or null, built, data } */
export async function identify(data, releases) {
  if (data.length <= APP + 24 || data.length > LIMIT || chipAt(data, 0) == null || data[PARTITIONS] !== 0xaa || data[PARTITIONS + 1] !== 0x50 || chipAt(data, APP) == null)
    throw new Error(chipAt(data, 0) != null ? 'This is only one part of a build. Choose the file whose name ends in "merged.bin".' : 'This is not a firmware file, or the download is damaged.');
  const target = CHIP[chipAt(data, 0)];
  if (!target || chipAt(data, APP) !== chipAt(data, 0)) throw new Error('This file is for a chip that the observatory does not support.');
  const text = new TextDecoder('latin1').decode(data.subarray(APP));
  let v = null; try { v = JSON.parse(/ESP-SDR-VERSION:(\{[^}]*\})/.exec(text)[1]); } catch { /* said below */ }
  if (!v || !text.includes('TXAUDIT rx_only=1')) throw new Error('This is not the observatory firmware: it has no transmit audit.');
  const sum = hex(await crypto.subtle.digest('SHA-256', data)), r = releases[target], release = r && r.size === data.length && r.sha256 === sum ? r : null;
  return { target, release, built: String(v.build_timestamp || ''), data };
}
