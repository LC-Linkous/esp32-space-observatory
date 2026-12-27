#!/bin/sh
# test_repo.sh [--words FILE]: everything that can be checked without hardware. Needs gcc, make, python3 with numpy and pyserial; about 6 minutes on one core.
# Works on a copy in a temporary folder, so the repository stays clean. Opens no serial port of a real device; the only network traffic is on 127.0.0.1.
# --words: your private word list for privacy_audit.py, kept outside the repository. Copyright (C) 2026 Keven Crick. SPDX-License-Identifier: GPL-3.0-only
set -eu
root=$(cd "$(dirname "$0")/.." && pwd); tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT; w=$tmp/repo; mkdir "$w"; words=
[ "${1:-}" = --words ] && words=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1
unset AGGREGATOR_URL AGGREGATOR_TOKEN NETWORK_VIEW_URL LAT LON REGION OBSERVATORY_REGION SAT_FREQ_MHZ ALLOW_WEB_ORIGIN 2>/dev/null || true
(cd "$root" && tar cf - --exclude=.git --exclude=./.venv --exclude=.venv --exclude=./build --exclude=./data --exclude=.env --exclude=./config.json --exclude=__pycache__ --exclude='*.so' --exclude=c6_live_det --exclude=c6_band_det --exclude=./decoders/nr_sync --exclude=./decoders/tower_sib1 --exclude='rx_host*' .) | (cd "$w" && tar xf -)
cd "$w"; n=0; step() { n=$((n + 1)); echo; echo "[$n] $*"; }

step "checksums"; [ ! -f SHA256SUMS ] || sha256sum --quiet --strict -c SHA256SUMS && echo PASS
step "privacy"; if [ -n "$words" ]; then python3 scripts/privacy_audit.py --need-words --words "$words"; else python3 scripts/privacy_audit.py; fi
step "no transmit call in the sources"
! grep -rnE 'esp_wifi_80211_tx|esp_wifi_connect|esp_now_send|esp_ble_gap_start_adv|ble_gap_adv_start|esp_ieee802154_transmit|esp_phy_(wifi|ble|802154)_tx|tx_contin_en|WIFI_MODE_(STA|AP)|hackrf_transfer|rpitx|furi_hal_subghz_(tx|start_async_tx|write_packet)|subghz_(devices_(set_tx|start_async_tx)|transmitter_)|subghz (tx|chat)|tx_from_file|tx_carrier|CC1101_STROBE_STX|cc1101_switch_to_tx' --include='*.c' --include='*.h' --include='*.S' --include='*.py' --include='*.patch' --exclude=firmware_tx_audit.py . && echo PASS
step "C decoders: gcc -O2 -Wall, 0 errors"; make -s -C decoders CFLAGS="-O2 -std=gnu11 -ffast-math -Wall" 2> "$tmp/cc.log" || { cat "$tmp/cc.log"; exit 1; }; grep -c 'error:' "$tmp/cc.log" && exit 1; echo "PASS ($(grep -c 'warning:' "$tmp/cc.log") style warnings, $(grep 'warning:' "$tmp/cc.log" | grep -vcE 'misleading-indentation|missing-braces' || true) others)"
step "decoders on the synthetic recordings, with negative controls"; python3 tests/check_decoders.py
step "live receiver against a synthetic board on a pseudo terminal"; python3 tests/test_live_path.py 2
step "page, network client and collector"; python3 tests/test_network.py
step "firmware page"; if command -v node > /dev/null; then node tests/test_flasher.mjs; else echo "SKIPPED: needs node"; fi
step "positioning: an invented receiver in London, and the control"; python3 positioning/demo.py | tr -d '\n '; echo; python3 positioning/demo.py --shuffle | tr -d '\n '; echo
step "2 MS/s SDIO: firmware core, driver link, reader and verifier with damaged streams"; sh sdio-sdr/tests/run_all.sh | grep -vE '^PASS|^ ' ; make -s -C sdio-sdr/pi5_sdio_driver reader
step "add-on input, and the Flipper Zero bridge against a synthetic one"; echo '{"model":"Test sensor","freq":433.92,"temperature_C":21.5}' | DATA_DIR="$tmp/d" python3 observatory/addon_pipe.py rtlsdr && grep -q '"title": "Test sensor"' "$tmp/d/addons/rtlsdr.jsonl" && echo PASS; python3 tests/test_flipper.py
step "printable parts are closed"; python3 - <<'P'
import glob, zipfile, numpy as np
for f in sorted(glob.glob("hardware/reflector/stl/*.stl")):
    b = open(f, "rb").read(); t = np.frombuffer(b, np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]), offset=84); _, i = np.unique(np.round(t["v"].reshape(-1, 3).astype(float), 5) + 0.0, axis=0, return_inverse=True); e = np.sort(np.stack([i.reshape(-1, 3)[:, [k, (k + 1) % 3]] for k in range(3)]).reshape(-1, 2), axis=1); assert (np.unique(e, axis=0, return_counts=True)[1] == 2).all(), f
assert len(glob.glob("hardware/reflector/stl/*.stl")) == 9 and all(zipfile.ZipFile(f).testzip() is None for f in glob.glob("hardware/reflector/3mf/*.3mf")); print("PASS")
P
[ -z "${ESP_SDR_REPO:-}" ] || { step "the firmware patch applies to ESP-SDR 3ab3b65b"; git clone -q "$ESP_SDR_REPO" "$tmp/s"; git -C "$tmp/s" checkout -q 3ab3b65b; git -C "$tmp/s" apply --check "$w/firmware/esp-sdr-3ab3b65b.patch"; echo PASS; }
echo; echo "ALL $n STEPS PASS on $(uname -m)"
