# Firmware page

Flash and check a Seeed XIAO ESP32-C6 or an ESP32-S3 in the browser: Chrome, Edge, or Firefox 151 and newer. Plain HTML and JavaScript, no build step, and it loads nothing from other web sites, so it works offline.

| Where it runs | How |
|---|---|
| **In the observatory** | http://127.0.0.1:8080/flash, or press **Firmware** at the top of the page. It offers the merged files it finds in `build/`: what `firmware/build.sh` made, and released files you put there. If the observatory is using the board, the page offers to pause it. It works only on the computer that has the board, because browsers allow USB only there |
| **On a static web site** | copy this folder, and put the released files that `release.json` names next to `index.html`. The page then picks the right one for the chip. The site needs https |

A file can also be dropped on the page. **Before anything is erased,** the page looks into the file: is it one merged file for `0x0`, for which chip, and does it have the transmit audit. A released file must also have the right SHA-256, or it is shown as your own build. Then it asks the chip, and stops if the file is for another one or the flash is smaller than 4 MB.

**Check a board** asks the same as `scripts/check_board.py`: `FSID`, `TXAUDIT`, `TEMP`, `ANT` and a few more. It shows no serial window, and its report holds no hardware address, serial number or place.

**After a new firmware release,** change the entry of that chip in `release.json`. `revision` and `built` are what the firmware answers to `VERSION?`.

## Change the colors or the layout
Everything about the look is in one file, `flasher.css`:

1. Open `flasher/flasher.css` in a text editor.
2. Change the values under **SETTINGS** at the top. Each has a note that says what it changes: colors, page width, spacing, corners, text size and fonts. To move things around, use the sections below it, which are in the order of the page.
3. Save, and refresh the page. Nothing has to be built or restarted.

Colors come in pairs, `light-dark(#FFFFFF, #000000)`: the first is for light mode, the second for dark mode. If you change one, look at the page in both modes, and keep the text easy to read, PASS, WARN and FAIL too.

**Light or dark:** the page follows the setting of the browser. The button at the top right switches, and that browser remembers it. To allow only dark, put `dark` in place of `light dark` in the `html` line of `flasher.css`, and delete the `mode.js` line and the `mode` button in `index.html`.

After an edit, `SHA256SUMS` reports that `flasher.css` differs. That is expected in your own copy. To go back to the original: `git restore flasher/flasher.css`.

## Files
| File | |
|---|---|
| `index.html`, `page.js` | the page |
| `flasher.css` | its colors and layout |
| `mode.js` | the light and dark button |
| `image.js` | what a firmware file is |
| `boardcheck.js` | questions to the board, and what the answers mean |
| `release.json` | the released firmware for each chip |
| `esptool/` | writes to the board; Apache-2.0, with an unchanged copy of `bundle.js` from Espressif's esptool-js 0.8.0 |

**Not done yet:** a link for Espressif's own flashing page. The steps and a `launchpad.toml` skeleton are in [`docs/LAUNCHPAD.md`](../docs/LAUNCHPAD.md).

Test: `node tests/test_flasher.mjs`. No board or packages needed.
