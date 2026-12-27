# Add this next: ESP Launchpad

**Status: not set up yet.** It needs a web site that holds the firmware files. Nothing here is needed to flash a board today: use the [firmware page](../flasher/README.md) or the [command line](../firmware/README.md).

[ESP Launchpad](https://espressif.github.io/esp-launchpad/) is Espressif's own flashing page. It reads a small file, `launchpad.toml`, that says which firmware to offer and where to download it. People then need only a link, and no copy of this repository.

## What the web site must do
- **Use https.**
- **Allow downloads from other sites.** Launchpad runs on Espressif's address, so the host must answer with `Access-Control-Allow-Origin: *`, both for `launchpad.toml` and for the `.bin` files. GitHub Release downloads do not send it, so the release links cannot be used.

## The skeleton
Save this as `launchpad.toml`. Only the line with `EXAMPLE.org` has to change.

```toml
esp_toml_version = 1.0

# CHANGE THIS: the folder on the web site that holds the .bin files. Keep the / at the end.
firmware_images_url = "https://EXAMPLE.org/firmware/"

supported_apps = ["space-observatory"]

[space-observatory]
description = "Receive-only firmware for the ESP32 Space Observatory"
chipsets = ["ESP32-C6", "ESP32-S3"]

# Merged files, written to 0x0. The names are the "file" entries in flasher/release.json.
image.esp32-c6 = "esp32c6-space-observatory-v1.2.0-rx-only-merged.bin"
image.esp32-s3 = "esp32s3-space-observatory-v1.3.0-rx-only-merged.bin"
```

## Steps
1. **Get the two released files.** The links and SHA-256 sums are in [`flasher/release.json`](../flasher/release.json). Compare the sums before you upload, because Launchpad does not check them:
   ```bash
   sha256sum esp32c6-*-merged.bin esp32s3-*-merged.bin
   ```
2. **Upload them** to one folder on the web site. Do not rename them.
3. **Put the address of that folder** in `firmware_images_url`, and upload `launchpad.toml` too.
4. **Check that the host allows the downloads.** Do this for `launchpad.toml` and for both `.bin` files. Each must print an `access-control-allow-origin` line:
   ```bash
   curl -sIL -H "Origin: https://espressif.github.io" https://EXAMPLE.org/firmware/launchpad.toml | grep -i access-control-allow-origin
   ```
   No line means Launchpad cannot load that file. Change the settings of the host first.
5. **Open the link** in Chrome or Edge, with your own address at the end:
   ```
   https://espressif.github.io/esp-launchpad/?flashConfigURL=https://EXAMPLE.org/firmware/launchpad.toml
   ```
6. **Flash one real board of each kind.** Connect, see that Launchpad picked the right chip, and flash. Then unplug the board, plug it in again, and check it with **Check a board** on the firmware page or with `scripts/check_board.py`.
7. **When it works,** add the link to `README.md` and `firmware/README.md`, and remove the "not set up yet" line above.

## After a new firmware release
Upload the new `.bin`, then change its name in `launchpad.toml` and in the skeleton above, together with `flasher/release.json`.

## How it differs from the firmware page
| | Firmware page (`/flash`) | ESP Launchpad |
|---|---|---|
| Works offline | yes | no |
| Checks the SHA-256 and the transmit audit before it writes | yes | no |
| Checks the board afterwards | yes | no, it shows a serial console |
| Needs a copy of this repository | yes, unless the page is hosted | no |
