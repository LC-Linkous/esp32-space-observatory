# ESP32 Space Observatory

**A $6 ESP32-C6 and a sticker antenna on a window decode satellites.** This repository has the firmware extension, the decoders, a 3D page to watch it, and a demo that needs no hardware at all.

![The page in demo mode](docs/demo.png)
*Demo mode. Every signal and satellite in this picture is synthetic.*

> **Built on [ESP-SDR](https://github.com/ESPARGOS/esp-sdr) by Florian Euchner / ESPARGOS (GPL-3.0, commit `3ab3b65b`).** They found the undocumented path that hands the raw radio samples of an ESP32 to its CPU, and wrote the receive-only firmware this project extends. [What is theirs, what is ours](firmware/README.md).

> **Receive only. Never transmit.** There is no transmit code here, the firmware refuses and counts any attempt, and the software stops if the count moves. The bands it hears are licensed. [Safety and limits](SECURITY.md).

## Try it now, without hardware
```bash
git clone https://github.com/Keven-Crick/esp32-space-observatory.git && cd esp32-space-observatory
python3 observatory/server.py --demo
```
Open http://127.0.0.1:8080/. This needs Python 3.11 or newer and nothing else, on Linux, macOS or a Raspberry Pi. The decoders run on synthetic recordings, too: see [`decoders/`](decoders/README.md).

## With a board
You need a **Seeed XIAO ESP32-C6** (the antenna switch commands are made for it), a 2.4 GHz antenna with a U.FL plug, for example a flat sticker, a USB cable, and a window with a view of the sky.

**Only have an ESP32-S3?** It works too, on any board with 4 MB of flash and native USB, with or without PSRAM, and needs no settings: the software sees which chip it is. It has no antenna switch, so its panoramas come without a control. The [comparison](firmware/README.md#esp32-s3) says what differs.

| | Linux, Raspberry Pi OS | macOS |
|---|---|---|
| Tools | `sudo apt install gcc make python3-venv` | `xcode-select --install`, then `brew install gcc` |
| Decoders | `make -C decoders` | `make -C decoders CC=gcc-15 NATIVE=-mcpu=native` |
| Python | `python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt` | the same |
| Port | `/dev/ttyACM0`; once: `sudo usermod -aG dialout $USER`, log in again | `/dev/cu.usbmodem...` |

1. **Flash** the firmware. Two ways, both in [`firmware/README.md`](firmware/README.md):
   - **Ready-made file, about 2 minutes, no ESP-IDF:** download [`esp32c6-space-observatory-v1.2.0-rx-only-merged.bin`](https://github.com/Keven-Crick/esp32-space-observatory/releases/download/v1.2.0/esp32c6-space-observatory-v1.2.0-rx-only-merged.bin) and write it to address **`0x0`**, in Chrome with [esptool-js](https://espressif.github.io/esptool-js/) or on the command line:
     - in a normal terminal, after `python3 -m pip install esptool`: `esptool --chip esp32c6 --port /dev/ttyACM0 write-flash 0x0 esp32c6-space-observatory-v1.2.0-rx-only-merged.bin`
     - in a terminal with ESP-IDF loaded, where the short command may not be found: `python3 -m esptool --chip esp32c6 --port /dev/ttyACM0 write-flash 0x0 esp32c6-space-observatory-v1.2.0-rx-only-merged.bin`
   - **ESP32-S3:** the same two ways with [`esp32s3-space-observatory-rx-only-merged.bin`](firmware/README.md#flash-an-esp32-s3), also at address **`0x0`**.
   - **Build it yourself** with ESP-IDF.
2. **Create your settings file.** A fresh clone does not have one, so do this once for every clone, in the top folder of the repository:
   ```bash
   cp .env.example .env
   ```
   **Then open `.env` in a text editor and set these lines.** Copying alone is not enough: the example says `0.0` for the place.
   | Line | Set it to |
   |---|---|
   | `LAT`, `LON` | where the antenna is, in degrees. South and west are negative. The centre of your town is good enough |
   | `ALT_KM` | height above sea level in **kilo**metres, so 150 m is `0.15`. Matters little |
   | `SERIAL_PORT` | the port of the board, from the table above |
   | `ANTENNA` | XIAO ESP32-C6: `1` for the U.FL connector, `0` for the small antenna on the board |

   Edit `.env`, not `.env.example`: git ignores the first and would publish the second. The settings are read when the server starts, so start it again after a change. If it prints `LAT and LON are not set (.env)`, the file is missing or still has the zeros. The receiver works even so, but the sky view is drawn for the wrong place.
3. **Start:** `python3 observatory/server.py`, then open http://127.0.0.1:8080/

### Outside the US: choose your region
```bash
python3 observatory/server.py --region EU          # or REGION=EU in .env; US is the default
```
| `REGION` | Cellular bands in the panoramas and the search for LTE and 5G towers | Besides |
|---|---|---|
| `US` | 1930 to 1990, 2110 to 2180, 2496 to 2690 MHz | 2.4 GHz, S-band 2200 to 2290 MHz, satellite radio 2.33 GHz, 5.8 GHz |
| `EU` (ITU Region 1) | Band 3: 1805 to 1880, Band 1: 2110 to 2170, Band 7: 2620 to 2690 MHz | 2.4 GHz, S-band 2200 to 2290 MHz |
| `APAC` (ITU Region 3) | Band 3, Band 1, Band 40: 2300 to 2400, Band 41: 2496 to 2690 MHz | 2.4 GHz |

An ESP32-S3 tunes from 1830 MHz on, so it shows Band 3 as 1830 to 1880 MHz. With a Flipper Zero add `--region EU` to its command, too: 433.92 and 868.35 MHz instead of the four ISM channels.

**What is not known yet:** the bands of `EU` and `APAC` are tested with synthetic signals only, their gain settings have not been tried on the air. LTE towers are decoded in bands with separate uplink (FDD), so not in Bands 40 and 41; 5G is found there. **Satellites have been decoded only on 1992.5 MHz over the US.** Where Direct to Cell uses another frequency, set `SAT_FREQ_MHZ`, for example `SAT_FREQ_MHZ=2112.55`; it must be an LTE carrier 5 MHz wide, and after an update of this repository the decoders have to be built again (`make -C decoders`). In a band that ground towers use as well, a tower on that same frequency would look like a satellite: look for a Doppler shift that changes. Reports from other regions are very welcome.

### Headless: open the page from another computer
By default only the computer that runs it can open the page. On a Raspberry Pi or a Linux box without a screen:
```bash
python3 observatory/server.py --host 0.0.0.0          # add --port 9000 for another port; works with --demo, too
```
Then open `http://ADDRESS-OF-THAT-COMPUTER:8080/`, or `http://its-name.local:8080/`. To keep the setting, put `OBSERVATORY_HOST=0.0.0.0` (and `OBSERVATORY_PORT`) into `.env`. **The page has no login and shows where your antenna is**, so do this only in a network you trust, and never forward the port to the internet.

### On your wall: tablet, photo frame, small display
![The photo frame picture in demo mode](docs/photo-frame.png)

Open `/kiosk` on an old tablet, or point an e-ink frame, Home Assistant or a $14 ESP32 display at `/api/frame.png` or `/api/frame.bmp`. Layout, colours and pace of all of them are set in the panel **Photo frame / kiosk** at the bottom of the main page. It works with `--demo`, too. How, and which cheap displays to hack: [`docs/PHOTO_FRAME.md`](docs/PHOTO_FRAME.md).

The main page itself fits phones, foldables and tablets; *Add to Home Screen* makes it look like an app.

### With a Flipper Zero (optional)
It adds what the ESP32 cannot tune to: 400 to 406 MHz, 435 to 438 MHz and the ISM bands below 1 GHz. No custom firmware, receive only:
```bash
python3 addons/flipper/flipper_bridge.py | python3 observatory/addon_pipe.py flipper     # then start the server with ADDONS=flipper
```
Setup in 5 minutes, and what a bare Flipper can and cannot hear: [`addons/flipper/`](addons/flipper/README.md).

### Multi-station network (optional)
The panel **Stations of the network** at the lower right says `none` until you name a collector: a small server, also in this repository, that puts many stations on one map. There is no public one; anybody can run one. In `.env`:
```bash
AGGREGATOR_URL=https://collector.example.org      # report to this collector, and show its stations
AGGREGATOR_TOKEN=the token its operator gave you
NETWORK_VIEW_URL=https://collector.example.org    # or only this line: show its stations without reporting anything
```
A report holds counts and a grid cell of 0.5 degrees, never your coordinates. How to run a collector, and exactly what is sent: [`collector/README.md`](collector/README.md).

### Good to know
The first start measures the error of the board's crystal on an LTE tower, which takes a few minutes. On an ESP32-S3 it searches three times as far, which can take a quarter of an hour. If there is no LTE tower in reach, set `CLOCK_PPM`. The first satellite usually needs a few rounds of 40 s.

Tested on Linux, x86-64 and ARM. The macOS commands follow from the code but have not been run. The live software was tested end to end against a synthetic board; the programs it was made from ran for days on a real one.

## What a bare $6 board really hears
Measured with one XIAO ESP32-C6 and a flat sticker antenna behind a window, no amplifier. σ: how far a message stands above every wrong candidate; 8σ is the threshold.

| Signal | Result | How strong |
|---|---|---|
| **Starlink Direct to Cell**, 1992.5 MHz, 360 km up | **decoded:** MIB, SIB1, SIB2, SIB3. SIB1 names the satellite | MIB 10σ to over 100σ; summed over up to 16 s |
| LTE towers, 1.9 to 2.7 GHz | **decoded:** MIB, and SIB1 with the network | strong ones in a few seconds |
| 5G NR towers, 1.9 to 2.7 GHz | **decoded:** MIB of several cells, SIB1 of one | SIB1 from a single 1 ms snapshot in 6 of 18 tries |
| **Satellite radio**, 2.33 GHz, 36,000 km up | **received:** three QPSK carriers proven by symbol rate. Programmes are encrypted | about +4, 0 and -2 dB signal to noise |
| Bluetooth LE, Wi-Fi, 2.4 GHz | **decoded:** advertising packets; Wi-Fi control frames from raw I/Q (that decoder is not included) | strong |
| 5.8 GHz Wi-Fi through the **third harmonic** of the mixer | **decoded:** short control frames of a nearby access point | about 40 dB less sensitive (estimate) |
| S-band telemetry, 2.2 to 2.29 GHz | nothing found | needs a dish |

**Why it works:** Direct to Cell is made for ordinary phones, whose antennas are no better than a sticker. In 4.5 MHz the thermal noise is -107 dBm, plus perhaps 7 dB for the noise of the chip (assumed). The board holds only 1 ms in every 36 ms, so the software adds up many weak looks and aims them at the right millisecond.

### Other ESP32 chips
| | Tuning, measured | Shown here | Not shown |
|---|---|---|---|
| **ESP32-C6** | 1777 to 2929 MHz | everything above | |
| ESP32-S3 | 1831 to 2799 MHz | Bluetooth LE packets with this firmware and software; Wi-Fi frames from raw I/Q; energy of LTE | satellites and towers. The only board tried stands on a desk indoors: 7 looks at 1992.5 MHz, 28 at tower frequencies and one try with satellite radio showed nothing |
| ESP32 (LX6) | 1784 to 2910 MHz | Wi-Fi and Bluetooth; energy of LTE | satellites |
| ESP32-C3 | not tested here; ESP-SDR lists 1850 to 2750 MHz | nothing | everything |

The firmware of this repository is ready to flash for the C6 and the [ESP32-S3](firmware/README.md#esp32-s3); the patch also carries the ESP32. For the other chips use [ESP-SDR](https://github.com/ESPARGOS/esp-sdr) itself.

### What no antenna makes possible on the bare chip
GPS, ADS-B, weather satellites, FM, sub-GHz: outside the tuning range. Starlink internet at 11 GHz: outside, and it needs a dish. Continuous wide recording: USB is too slow. [`docs/OPTIONAL_HARDWARE.md`](docs/OPTIONAL_HARDWARE.md) says what an RTL-SDR, a Flipper Zero, a Raspberry Pi 5, a tablet, an amplifier or a printed reflector would add.

## What is in the box
| Folder | | State |
|---|---|---|
| [`firmware/`](firmware/README.md) | receive-only extension of ESP-SDR: snapshots on exact cycles, on-chip panorama, antenna switch as control, transmit audit; for ESP32-C6 and ESP32-S3 | builds, or [ready to flash](https://github.com/Keven-Crick/esp32-space-observatory/releases/tag/v1.2.0); built and flashed on a real board on 26 December 2026 |
| [`flasher/`](flasher/README.md) | the page `/flash` of the observatory: flash and check a board in the browser | tested in Chromium with a simulated board |
| [`decoders/`](decoders/README.md) | LTE, 5G NR (with TS 38.211 5.4 phase-restart fix), BLE, satellite radio in C11 and Python; 40 ms lock on SIB1; an integer-only receiver that fits on the chip | used on real signals; the on-chip one only offline |
| [`observatory/`](observatory/) | live receiver, page with 3D sky, [photo frame and kiosk](docs/PHOTO_FRAME.md), demo | works |
| [`positioning/`](docs/POSITIONING.md) | finds the receiver on the globe from Doppler and area codes, without GPS | 17 to 130 km on one real archive |
| [`addons/flipper/`](addons/flipper/README.md) | optional: a **Flipper Zero** with stock firmware as a receive-only ear below 1 GHz: weather balloon and 70 cm satellite bands, ISM. Levels and carriers, no decoding of balloons or satellites | tested on a synthetic Flipper, **not yet on a real one** |
| [`collector/`](collector/README.md) | optional: many stations on one map. **Off by default** | works, tested locally |
| [`sdio-sdr/`](sdio-sdr/README.md) | 2 MS/s without gaps into a Raspberry Pi 5, with Linux driver | **experimental:** simulated, never run on wires |
| [`hardware/reflector/`](hardware/reflector/README.md) | printable 45 mm flat mesh reflector | **printed & measured:** +1.7 to +2.8 dB on 2.33 GHz GEO, -1.2 to -1.8 dB room floor ([results](docs/window-reflector.md)) |

## 45 mm window mesh reflector (measured)
Adding a flat sheet of stainless-steel 12-mesh (`280 x 400 mm`, printable 2-plate PETG frame in [`hardware/reflector/`](hardware/reflector/README.md)) `45 mm` behind the sticker on the room side acts as a quarter-wave flat reflector (`d = λ / (4 cos θ)`) and room-noise shield. Over a 13 h 45 min live run (`541` sweeps / `1,187` Starlink dwells vs. 11 h 10 min pre-install `331` / `666`; `ANT 2` switch-released control flat at `+0.17 dB`):
- **Stationary GEO satellite radio (`2.33 GHz`):** **`+2.83 dB`** (`2335.3 MHz`), **`+1.69 dB`** (`2342.2 MHz`), **`+1.85 dB`** (`2330.2 MHz`).
- **Room-side EMI shielding:** ambient floor dropped **`-1.2` to `-1.8 dB`** across `1.9–2.7 GHz` (`+3.20 dB` AWS external excess).
- **Starlink Direct to Cell (`1992.5 MHz`):** `+12%` detections/dwell (`2.75 ± 0.07 → 3.07 ± 0.06`), `+9%` `SIB1`/dwell (`2.18 ± 0.06 → 2.38 ± 0.05`), and `+14%` blind `SIB1`/dwell (`1.61 ± 0.06 → 1.84 ± 0.05`); hours of the day differed between windows, so not all of this can be credited to the reflector. Full table and safety notes: [`docs/window-reflector.md`](docs/window-reflector.md).

## Your location is in your data
A receiver log says where it was recorded: area codes and cell numbers directly, Doppler and time through the program in `positioning/`. So all recordings here are synthetic, the page listens only on your own computer unless you open it with `--host`, and nothing is sent anywhere unless you name a collector. Even then only counts and a grid cell of 0.5 degrees leave. Do not publish your `data/` folder.

Two things use the network in live mode: orbital elements from CelesTrak, and the collector if you set one.

## Check it
```bash
scripts/test_repo.sh        # decoders, controls, live path, network client, privacy; no hardware, about 6 minutes
```

## Credits and licence
Copyright (C) 2026 Keven Crick. **GPL-3.0**, except the Linux module (GPL-2.0) and third-party parts: [NOTICE.md](NOTICE.md).

- **Florian Euchner / ESPARGOS**, [ESP-SDR](https://github.com/ESPARGOS/esp-sdr): the raw I/Q path, the receive-only firmware, the tuning below 2.21 GHz. See also F. Euchner et al., [ESPARGOS](https://arxiv.org/abs/2502.09405).
- Reception on a harmonic of the mixer is a known effect: J. A. Weldon et al., [doi:10.1109/4.972151](https://doi.org/10.1109/4.972151); Z. An, Q. Lin, L. Yang, [doi:10.1145/3241539.3241569](https://doi.org/10.1145/3241539.3241569).
- Positioning with Starlink signals: J. Khalife, M. Neinavaie, Z. Kassas, [doi:10.1109/TAES.2021.3113880](https://doi.org/10.1109/TAES.2021.3113880).
- three.js, the typeface Inter, NVIDIA Sionna (tables), Natural Earth, Yale Bright Star Catalogue, CelesTrak.

Thanks to [LC-Linkous](https://github.com/LC-Linkous) for the firmware guide, the board and antenna checks and the issue forms, and to [thebaldgeek](https://github.com/thebaldgeek) for the first field report.

Contributions are welcome: [CONTRIBUTING.md](CONTRIBUTING.md).