#!/usr/bin/env python3
"""server.py [--demo] [--host ADDRESS] [--port N]: the observatory in one command. Receives with an ESP32-C6 or ESP32-S3 and shows it on http://127.0.0.1:8080/

--demo needs no hardware, no compiler, no NumPy and no network: it replays the records that the live receiver made from synthetic signals (samples/demo_feed.jsonl) under an invented sky.
/kiosk is the same for a screen on the wall, /api/frame.png and /api/frame.bmp for a photo frame (frame_render.py).
The page can ask for a band and pause, and choose how the frames look. There is no request that transmits, because there is nothing behind this server that could.
Everything stays on this computer. Two things use the network: orbital elements from CelesTrak in live mode, and a collector if you name one (AGGREGATOR_URL, NETWORK_VIEW_URL; empty by default).
One other web page can be allowed to read this station in your browser (ALLOW_WEB_ORIGIN, --allow-listentospace; nobody by default). It cannot give orders.
The page has no login and shows where your antenna is. --host 0.0.0.0 shows it to your whole local network; never put it on the internet. Pure standard library, live mode also pyserial.
Copyright (C) 2026 Keven Crick. SPDX-License-Identifier: GPL-3.0-only"""
import argparse, collections, datetime, functools, ipaddress, json, os, pathlib, re, socket, sys, threading, time, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
HERE = pathlib.Path(__file__).resolve().parent; sys.path[:0] = [str(HERE), str(HERE.parent / "decoders"), str(HERE.parent / "positioning")]
import demo_constellation, federation, frame_render, receiver, settings, sgp4_passes as P, spacecraft      # noqa: E402
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".json": "application/json", ".bin": "application/octet-stream"}
STATIC = {"/": "index.html", "/kiosk": "kiosk.html", **{"/" + n: n for n in ("app.js", "sky3d.js", "three.min.js", "styles.css", "kiosk.js", "icon.svg", "manifest.webmanifest")}}
FLASHER = {"/flash/" + n: HERE.parent / "flasher" / (n or "index.html") for n in ("", "flasher.css", "mode.js", "page.js", "boardcheck.js", "image.js", "release.json", "esptool/flasher.js", "esptool/vendor/esptool-js/bundle.js")}      # flash and check a board in the browser
CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
READ = ("/api/state", "/api/sky", "/api/history", "/api/stations"); LTS = "https://listentospace.com"      # all that ALLOW_WEB_ORIGIN opens, and only for reading
DEMO_SITE = (51.51, -0.13)                                               # London, as in positioning/demo.py
DEMO_STATIONS = (("London", 51.51, -0.13, 11), ("Tokyo", 35.68, 139.69, 14), ("Sao Paulo", -23.55, -46.63, 8), ("Cairo", 30.04, 31.24, 9), ("Sydney", -33.87, 151.21, 12), ("Berlin", 52.52, 13.4, 7), ("Mumbai", 19.08, 72.88, 10))
when = lambda s: datetime.datetime.fromisoformat(s).timestamp()


def merged_files():
    """firmware for the page /flash: files that firmware/build.sh made, or that you downloaded into build/. -> {address: path}"""
    b = HERE.parent / "build"; return {"/flash/" + f.relative_to(b.parent).as_posix(): f for g in ("*", "*/*", "esp-sdr/build-*/*") for f in sorted(b.glob(g + "-rx-only-merged.bin")) if f.is_file() and not f.is_symlink() and f.stat().st_size <= 4 << 20}


class Store:
    """latest results in memory; in live mode every record is also a line in DATA_DIR/live.jsonl (one older file is kept)"""
    KEEP = dict(sat_detection=300, sat_dwell=200, cell=200, cell_sib1=100, ble=60, addon=200)

    def __init__(s, path=None, size=50 << 20):
        s.lock, s.path, s.size, s.lists, s.health, s.bands, s.rows, s.listeners = threading.Lock(), path, size, {k: collections.deque(maxlen=n) for k, n in s.KEEP.items()}, None, {}, collections.defaultdict(lambda: collections.deque(maxlen=60)), []

    def add(s, r):
        k = r["type"]
        with s.lock:
            if k == "health": s.health = {**(s.health or {}), **r}
            elif k == "band": s.bands[r["band"]] = r; s.rows[r["band"]].append([r["ts_utc"], r["avg_db"]])
            elif k in s.lists: s.lists[k].append(r)
            if s.path and k != "health":
                if s.path.exists() and s.path.stat().st_size > s.size: os.replace(s.path, str(s.path) + ".1")
                with open(os.open(s.path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600), "a") as f: f.write(json.dumps(r, separators=(",", ":")) + "\n")
        for f in s.listeners: f(r)

    def state(s):
        with s.lock: return dict(health=s.health, bands=dict(s.bands), **{k: list(v) for k, v in s.lists.items()})
    def history(s, band):
        with s.lock: return list(s.rows.get(band, ()))


class Sky(threading.Thread):
    """every 15 s: what is above 5 degrees, its track, and whether the receiver has heard it"""
    def __init__(s, cfg, store, demo, stop):
        super().__init__(daemon=True); s.cfg, s.store, s.demo, s.stop_, s.now, s.craft, s.t, s.skip = cfg, store, demo, stop, None, [], 0.0, {}; s.names = {}

    def heard(s, now):
        S = s.store.state(); H = {}
        for r in S["sat_detection"]:
            if r.get("sib1") and now - when(r["ts_utc"]) < 600: H[("DEMOSAT-%d" if s.demo else "STARLINK-%d") % r["sib1"]["enb_id"]] = dict(tier="decoded", utc=r["ts_utc"], note="SIB1 decoded, CRC passed, cell %d" % r["pci"])
        b = S["bands"].get("2320-2345"); return H, [q["excess_db"] for q in (b or {}).get("carriers", ()) if b["control"] and q["excess_db"] >= .6 and now - when(b["ts_utc"]) < 900]

    def look(s, now):
        up = []
        for c in s.craft:
            if s.skip.get(c.norad, 0) > now: continue
            el, az, km, fd, alt, v = c.look(now)
            if el < 5:
                if el < -20: s.skip[c.norad] = now + (120 if c.period < 200 else 900)
                continue
            low = c.period < 200; step, n = (20, 40) if low else (900, 5); T = []
            for k in range(-6 if low else -2, n + 1):
                e, a, *_ = P.look(c.sat, now + k * step)
                if e >= 0: T.append([k * step, round(a, 1), round(e, 1)])
                elif k > 0: T.append([k * step, round(a, 1), round(e, 1)]); break
            up.append(dict(name=c.name, g=c.gid, el=round(el, 1), az=round(az, 1), km=round(km), alt=round(alt), v=round(v, 2), dop=round(fd), trk=T, age_h=round((now - c.sat.epoch) / 3600, 1)))
        H, sx = s.heard(now)
        if s.demo:                                                        # the synthetic recording names two satellites: give their names to invented ones that are high up now, and keep them there
            D = {c["name"]: c for c in up if c["g"] == "d2c"}
            for n in H:
                if D.get(s.names.get(n), {}).get("el", 0) < 30: s.names[n] = max((c for c in D.values() if c["name"] not in s.names.values()), key=lambda c: c["el"], default={"name": n})["name"]
            swap = {v: k for k, v in s.names.items()}; swap.update({k: v for k, v in s.names.items() if k not in swap})
            for c in up: c["name"] = swap.get(c["name"], c["name"])
        for c in up: c["heard"] = H.get(c["name"]) or (dict(tier="carrier", note="a carrier of this band is received, which satellite sent it is not known") if c["g"] == "sxm" and sx else None)
        up.sort(key=lambda c: (2 if not c["heard"] else c["heard"]["tier"] == "carrier", -c["el"])); s.now = dict(epoch=now, up=up, groups=[dict(id=g, name="Invented geostationary" if s.demo and g == "sxm" else spacecraft.GROUPS[g][0]) for g in dict.fromkeys(c.gid for c in s.craft)], craft={c.name: [c.gid] + c.card() for c in s.craft if any(c.name == u["name"] for u in up)})

    def run(s):
        P.set_site(s.cfg["LAT"], s.cfg["LON"], s.cfg["ALT_KM"])
        while not s.stop_.is_set():
            now = time.time()
            if now - s.t > 3600 or not s.craft:
                s.craft = spacecraft.parse("d2c", demo_constellation.text(now)) + spacecraft.parse("sxm", demo_constellation.geo_text(now)) if s.demo else spacecraft.catalogue(s.cfg["DATA_DIR"] + "/tle", receiver.log); s.t = now; s.skip = {}
                for c in s.craft: c.mhz = s.cfg["SAT_FREQ_MHZ"] if c.gid == "d2c" else c.mhz      # for the Doppler
            s.look(now); s.stop_.wait(15)


def replay(store, stop):
    """the demo feed: at once as if all of it had just happened (when this returns), then again and again at its own speed"""
    L = [json.loads(l) for l in (HERE.parent / "samples/demo_feed.jsonl").read_text().splitlines()]; span = L[-1]["at"] + 3; now = time.time()
    put = lambda r, t: store.add({**{k: v for k, v in r.items() if k != "at"}, "ts_utc": receiver.utc(t), **({"port": "synthetic"} if r["type"] == "health" else {})})
    for r in L: put(r, now - span + r["at"])

    def again(t):
        while True:
            for r in L:
                if stop.wait(max(0, t + r["at"] - time.time())): return
                put(r, time.time())
            t += span
    threading.Thread(target=again, args=(now,), daemon=True).start()


def follow(store, cfg, stop):
    """records of optional external hardware: DATA_DIR/addons/<name>.jsonl, written by addon_pipe.py"""
    at = {n.strip(): None for n in cfg["ADDONS"].split(",") if n.strip()}
    for n in at:
        if not re.fullmatch(r"[a-z0-9-]{1,20}", n): raise SystemExit("ADDONS: %r" % n)
    while at and not stop.wait(1):
        for n, pos in at.items():
            f = pathlib.Path(cfg["DATA_DIR"]) / "addons" / (n + ".jsonl")
            if not f.exists(): continue
            size = f.stat().st_size; pos = max(0, size - 65536) if pos is None or pos > size else pos
            with open(f, "rb") as h: h.seek(pos); b = h.read(1 << 20)
            b = b[:b.rfind(b"\n") + 1]; at[n] = pos + len(b)
            for l in b.splitlines():
                try: r = json.loads(l); r.get("value") and when(r["ts_utc"]); store.add(dict(type="addon", source=n, ts_utc=str(r["ts_utc"])[:30], title=str(r["title"])[:80], detail=str(r.get("detail", ""))[:300], freq_mhz=float(r["freq_mhz"]) if r.get("freq_mhz") is not None else None, **({"value": str(r["value"])[:12], "tier": r["tier"] if r.get("tier") in ("decoded", "carrier") else None} if r.get("value") else {})))
                except (ValueError, KeyError, TypeError): continue


class Network(threading.Thread):
    def __init__(s, url, stop): super().__init__(daemon=True); s.url, s.stop_, s.list, s.status = url, stop, [], "waiting"
    def run(s):
        while not s.stop_.is_set():
            try: s.list = federation.stations(s.url); s.status = "connected"
            except (OSError, ValueError) as e: s.status = "no answer: " + type(e).__name__
            s.stop_.wait(60)


class Handler(BaseHTTPRequestHandler):
    server_version, sys_version, timeout = "observatory", "", 30
    def log_message(s, *a): pass

    def answer(s, code, b, kind="application/json", **more):
        if not isinstance(b, bytes): b = json.dumps(b, separators=(",", ":")).encode()
        s.send_response(code)
        for k, v in (("Content-Type", kind), ("Content-Length", str(len(b))), ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "no-referrer"), ("Content-Security-Policy", CSP), *more.items()): s.send_header(k, v)
        s.end_headers(); s.wfile.write(b)

    def mine(s):
        """only names of this computer: another web page must not reach this server under a name of its own"""
        try: h = urllib.parse.urlsplit("//" + s.headers.get("Host", "")).hostname or ""
        except ValueError: return False
        if h in s.server.app["names"]: return True
        try: ipaddress.ip_address(h); return True
        except ValueError: return False

    def guest(s, path):
        """headers for the one foreign web page that may read, none for everybody else. The browser enforces the rest"""
        o = s.server.app["cfg"]["ALLOW_WEB_ORIGIN"]; return {"Access-Control-Allow-Origin": o, "Vary": "Origin", "Access-Control-Allow-Private-Network": "true"} if o and path in READ and s.headers.get_all("Origin") == [o] else {}

    def do_OPTIONS(s):
        """the question a browser asks before a foreign page may read"""
        g = s.guest(urllib.parse.urlsplit(s.path).path)
        if not s.mine() or not g or s.headers.get("Access-Control-Request-Method") != "GET": return s.answer(403, dict(error="only from this page"))
        s.answer(200, b"", **g, **{"Access-Control-Allow-Methods": "GET"})

    def do_GET(s):
        A = s.server.app; u = urllib.parse.urlsplit(s.path)
        if not s.mine(): return s.answer(421, dict(error="unknown host name"))
        g = s.guest(u.path)
        if u.path in STATIC: f = HERE / "static" / STATIC[u.path]; return s.answer(200, f.read_bytes(), TYPES[f.suffix])
        if u.path == "/flash": return s.answer(301, b"/flash/", "text/plain", Location="/flash/")
        if u.path == "/flash/files.json": return s.answer(200, dict(files=[p[len("/flash/"):] for p in merged_files()]))
        f = FLASHER.get(u.path) or (u.path.startswith("/flash/build/") and merged_files().get(u.path))
        if f: return s.answer(200, f.read_bytes(), TYPES[f.suffix])
        if u.path == "/api/state":
            c = A["cfg"]; o = A["orders"]; r = A["reporter"]; n = A["network"]
            return s.answer(200, dict(now=time.time(), mode="demo" if A["demo"] else "live", rx_only=True, region=c["REGION"], sat_mhz=c["SAT_FREQ_MHZ"], site=dict(lat=c["LAT"], lon=c["LON"], set=bool(c["LAT"] or c["LON"])), focus=o.now(), paused=o.paused, choices=o.BANDS, addons=[a.strip() for a in c["ADDONS"].split(",") if a.strip()], sharing=dict(on=bool(r), precision=c["SHARE_LOCATION_PRECISION"], status=r.status if r else "off"), network=n.status if n else "demo" if A["demo"] else "off", **A["store"].state()), **g)
        if u.path == "/api/sky": return s.answer(200, A["sky"].now or dict(epoch=time.time(), up=[], groups=[], craft={}), **g)
        if u.path == "/api/history": return s.answer(200, A["store"].history(urllib.parse.parse_qs(u.query).get("band", [""])[0]), **g)
        if u.path == "/api/stations": return s.answer(200, A["network"].list if A["network"] else A["demo_stations"], **g)
        if u.path == "/api/kiosk/config": return s.answer(200, A["kiosk"].now)
        if u.path in ("/api/frame.png", "/api/frame.bmp"): return s.frame(u)
        if u.path == "/icon.png": return s.answer(200, A["icon"](), "image/png")
        s.answer(404, dict(error="not found"))

    def frame(s, u):
        """one picture. Refresh-Seconds tells a display when to come back, so that this, too, is set from the page"""
        A = s.server.app; c = A["kiosk"].now; kind = u.path[-3:]
        try: o = frame_render.options(u.query, c)
        except ValueError as e: return s.answer(400, dict(error=str(e)[:200]))
        try: b = A["frames"].get(kind, o, lambda: frame_render.scene(A["store"].state(), A["sky"].now, time.time(), A["demo"], A["orders"].paused))
        except frame_render.Busy: return s.answer(503, dict(error="busy, ask again"), **{"Retry-After": "10"})
        s.answer(200, b, "image/" + kind, **{"Refresh-Seconds": str(c["refresh_s"])})

    def do_POST(s):
        o = s.server.app["orders"]; origin = s.headers.get("Origin")
        if not s.mine() or s.headers.get("Content-Type") != "application/json" or (origin and urllib.parse.urlsplit(origin).netloc != s.headers.get("Host")): return s.answer(403, dict(error="only from this page"))
        try:
            n = int(s.headers.get("Content-Length", "0")); q = json.loads(s.rfile.read(n)) if 0 < n <= 1000 else None
            if s.path == "/api/rx/focus" and isinstance(q, dict) and set(q) == {"band"}: o.focus(q["band"])
            elif s.path == "/api/rx/pause" and isinstance(q, dict) and set(q) == {"paused"} and isinstance(q["paused"], bool): o.paused = q["paused"]
            elif s.path == "/api/kiosk/config": return s.answer(200, s.server.app["kiosk"].set(q))
            else: return s.answer(404, dict(error="there are two orders, /api/rx/focus {band} and /api/rx/pause {paused}, and the look of the frames, /api/kiosk/config"))
        except (ValueError, TypeError, RecursionError) as e: return s.answer(400, dict(error=str(e)[:200]))
        except OSError: return s.answer(500, dict(error="the settings could not be saved"))
        s.answer(200, dict(ok=True))


def local(host):
    """only this computer can reach a page on this address"""
    try: return ipaddress.ip_address(host).is_loopback
    except ValueError: return host == "localhost"


def start(cfg, demo=False, period=federation.PERIOD):
    """-> HTTP server, not yet serving, and the event that stops everything"""
    stop = threading.Event()
    if demo: cfg["REGION"], cfg["SAT_FREQ_MHZ"] = settings.DEFAULTS["REGION"], settings.DEFAULTS["SAT_FREQ_MHZ"]      # those of the synthetic recording
    if demo and not cfg["LAT"] and not cfg["LON"]: cfg["LAT"], cfg["LON"] = DEMO_SITE
    if not demo or cfg["AGGREGATOR_URL"]: pathlib.Path(cfg["DATA_DIR"]).mkdir(mode=0o700, parents=True, exist_ok=True)
    store = Store(None if demo else pathlib.Path(cfg["DATA_DIR"]) / "live.jsonl"); orders = receiver.Orders(cfg["REGION"], cfg["SAT_FREQ_MHZ"]); reporter = federation.Reporter(cfg, stop, demo, period) if cfg["AGGREGATOR_URL"] else None
    if reporter: store.listeners.append(reporter.add)
    view = cfg["NETWORK_VIEW_URL"] or cfg["AGGREGATOR_URL"]; network = Network(view, stop) if view else None; sky = Sky(cfg, store, demo, stop); H = ThreadingHTTPServer((cfg["HTTP_HOST"], cfg["HTTP_PORT"]), Handler); H.daemon_threads = True
    me = socket.gethostname().lower().split(".")[0]; names = {"localhost", cfg["HTTP_HOST"].lower()} | (set() if local(cfg["HTTP_HOST"]) else {me, me + ".local"})      # on the network this computer also answers to its own name
    kiosk = frame_render.Config(None if demo else pathlib.Path(cfg["DATA_DIR"]) / "kiosk.json"); grid = federation.schema.to_grid; H.app = dict(kiosk=kiosk, frames=frame_render.Frames(), icon=functools.cache(lambda: frame_render.icon(512)), cfg=cfg, names=names, demo=demo, store=store, orders=orders, reporter=reporter, network=network, sky=sky, demo_stations=[dict(id="%012x" % i, name=n, lat=grid(a, o, "grid")[0], lon=grid(a, o, "grid")[1], last_seen=time.time() - 37 * i, hardware=["esp32-c6", "demo"], cells=k, sib1=k // 2, best_sigma=20 + 3 * k) for i, (n, a, o, k) in enumerate(DEMO_STATIONS)] if demo else [])
    if demo: replay(store, stop)
    threading.Thread(target=follow, args=(store, cfg, stop), daemon=True).start(); sky.start(); network and network.start(); return H, stop


def main():
    a = argparse.ArgumentParser(description="ESP32 space observatory"); a.add_argument("--demo", action="store_true", help="synthetic signals, no hardware"); a.add_argument("--host", help="address to listen on; default 127.0.0.1, only this computer. 0.0.0.0: every computer in your network"); a.add_argument("--port", type=int, help="default 8080")
    a.add_argument("--region", type=str.upper, choices=settings.REGIONS, help="cellular bands to look at; default US. EU: ITU Region 1, APAC: ITU Region 3"); a.add_argument("--allow-listentospace", action="store_true", help="let the web page %s read this station in your browser, the place of your antenna included; it cannot give orders" % LTS); A = a.parse_args()
    cfg = settings.load({**os.environ, **({"OBSERVATORY_HOST": A.host} if A.host else {}), **({"OBSERVATORY_PORT": str(A.port)} if A.port is not None else {}), **({"OBSERVATORY_REGION": A.region} if A.region else {}), **({"ALLOW_WEB_ORIGIN": LTS} if A.allow_listentospace else {})}); region = cfg["REGION"]
    H, stop = start(cfg, A.demo); print("%s on http://%s:%d/" % ("DEMO, all signals synthetic," if A.demo else "observatory", *H.server_address[:2]), flush=True)
    if not local(cfg["HTTP_HOST"]): print("open to your network: http://%s.local:%d/ or the address of this computer. No login, and the page shows where your antenna is: keep it off the internet" % (socket.gethostname().split(".")[0], H.server_address[1]), flush=True)
    if region != "US": print("region %s%s" % (region, ": for a real receiver only, the synthetic recording has the US bands" if A.demo else ""), flush=True)
    if cfg["ALLOW_WEB_ORIGIN"]: print("%s may read this station in your browser, the place of your antenna included. It cannot give orders" % cfg["ALLOW_WEB_ORIGIN"], flush=True)
    if not A.demo and not (cfg["LAT"] or cfg["LON"]): print("LAT and LON are not set (.env): the sky view is drawn for 0, 0", flush=True)
    print("reporting to a collector: " + (cfg["AGGREGATOR_URL"] + ", place: " + cfg["SHARE_LOCATION_PRECISION"] if cfg["AGGREGATOR_URL"] else "off"), flush=True)
    code = []
    if not A.demo:
        R = receiver.Receiver(cfg, H.app["store"].add, H.app["orders"], stop)

        def radio():
            try: R.run()
            except SystemExit as e: code.append(e.code)                   # transmit audit failed: the page stays and says so
        t = threading.Thread(target=radio); t.start()
    try: H.serve_forever()
    except KeyboardInterrupt: pass
    stop.set()
    if not A.demo: t.join(60)
    return code[0] if code else 0


if __name__ == "__main__": sys.exit(main())
