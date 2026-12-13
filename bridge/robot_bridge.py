#!/usr/bin/env python3
"""Thymio Studio Web bridge: serves the kids' app and relays a USB Thymio to the browser.

Plug the Thymio (wireless dongle or USB cable) into this machine, then open
http://<this-host>:8088 on any device in the house: laptop, iPad, whatever.
The browser talks Aseba to the robot through a WebSocket at /ws, so Web Serial
and HTTPS aren't needed. Uses only the stdlib plus pyserial.
"""
import base64, glob, hashlib, json, os, socket, struct, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import serial  # pyserial

HERE = os.path.dirname(os.path.abspath(__file__))
PAGE = os.path.join(HERE, "index.html")
PORT = int(os.environ.get("ROBOT_PORT", "8088"))
GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
TRACE = os.environ.get("ROBOT_TRACE") == "1"


def find_thymio():
    """Find the Thymio's serial device: $ROBOT_DEVICE, by-id name, then any ttyACM."""
    if os.environ.get("ROBOT_DEVICE"):
        d = os.environ["ROBOT_DEVICE"]
        return d if os.path.exists(d) else None
    ids = [p for p in sorted(glob.glob("/dev/serial/by-id/*"))
           if any(k in p.lower() for k in ("thymio", "0617", "mobsya", "epfl"))]
    ids.sort(key=lambda p: "wireless" in p.lower())  # USB cable beats the radio dongle when both are in
    if ids:
        return os.path.realpath(ids[0])
    acm = sorted(glob.glob("/dev/ttyACM*"))
    return acm[0] if acm else None


class Bridge:
    """One serial port, one active browser at a time (a newer tab takes over)."""

    def __init__(self):
        self.lock = threading.Lock()
        self.ser = None
        self.client: tuple | None = None  # (sock, send_lock)

    def open_serial(self):
        if self.ser and self.ser.is_open:
            return True
        dev = find_thymio()
        if not dev:
            return False
        try:
            s = serial.Serial(dev, 115200, timeout=0.05)
            try:
                s.dtr = True  # Thymio ignores the host until DTR is set
            except OSError:
                pass  # not a modem-style tty (e.g. the test pty)
            self.ser = s
            threading.Thread(target=self.pump, args=(s,), daemon=True).start()
            log(f"opened {dev}")
            return True
        except Exception as e:
            log(f"open {dev} failed: {e}")
            return False

    def pump(self, s):
        """Robot -> browser. If the dongle drops off USB and comes back (it does),
        reopen it and tell the browser to say hello again, without dropping the page."""
        while True:
            try:
                data = s.read(4096)
            except Exception as e:
                log(f"serial lost: {e}")
                try:
                    s.close()
                except Exception:
                    pass
                s = self.reopen()
                if s is None:
                    break
                c = self.client
                if c:
                    try:
                        ws_send(c, json.dumps({"status": "replugged"}).encode(), opcode=1)
                    except Exception:
                        pass
                continue
            if data:
                if TRACE:
                    log(f"RX {len(data)}B")
                c = self.client
                if c:
                    try:
                        ws_send(c, data)
                    except Exception:
                        pass
        if self.ser is s:
            self.ser = None
        c = self.client
        if c:
            try:
                ws_send(c, json.dumps({"status": "unplugged"}).encode(), opcode=1)
                ws_close(c)
            except Exception:
                pass

    def reopen(self, wait=8.0):
        end = time.time() + wait
        while time.time() < end:
            time.sleep(0.3)
            dev = find_thymio()
            if not dev:
                continue
            try:
                s = serial.Serial(dev, 115200, timeout=0.05)
                try:
                    s.dtr = True
                except OSError:
                    pass
                self.ser = s
                log(f"reopened {dev}")
                return s
            except Exception:
                continue
        log("robot dongle gone")
        self.ser = None
        return None

    def write(self, data):
        s = self.ser
        if TRACE:
            i = 0; parts = []
            while i + 6 <= len(data):
                n, _, t = struct.unpack("<HHH", data[i:i + 6]); parts.append(f"{t:04x}/{n}"); i += 6 + n
            log(f"TX {len(data)}B {' '.join(parts)}")
        if s:
            s.write(data)


BRIDGE = Bridge()


def log(msg):
    print(time.strftime("%H:%M:%S"), msg, flush=True)


# ---------------- minimal RFC 6455 websocket ----------------
def ws_send(c, payload, opcode=2):
    sock, lk = c
    n = len(payload)
    if n < 126:
        hdr = struct.pack("!BB", 0x80 | opcode, n)
    elif n < 65536:
        hdr = struct.pack("!BBH", 0x80 | opcode, 126, n)
    else:
        hdr = struct.pack("!BBQ", 0x80 | opcode, 127, n)
    with lk:
        sock.sendall(hdr + payload)


def ws_close(c):
    try:
        ws_send(c, b"", opcode=8)
    except Exception:
        pass
    try:
        c[0].shutdown(socket.SHUT_RDWR)
    except Exception:
        pass


def read_exact(f, n):
    b = f.read(n)
    if b is None or len(b) < n:
        raise ConnectionError("closed")
    return b


def ws_frames(f):
    while True:
        b1, b2 = read_exact(f, 2)
        op, masked, n = b1 & 0x0F, b2 & 0x80, b2 & 0x7F
        if n == 126:
            n = struct.unpack("!H", read_exact(f, 2))[0]
        elif n == 127:
            n = struct.unpack("!Q", read_exact(f, 8))[0]
        mask = read_exact(f, 4) if masked else b"\0\0\0\0"
        data = bytearray(read_exact(f, n))
        for i in range(n):
            data[i] ^= mask[i & 3]
        yield op, bytes(data)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        pass

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/ws":
            return self.websocket()
        if path == "/bridge-info":
            body = json.dumps({"bridge": True, "robot_plugged_in": find_thymio() is not None}).encode()
            return self.reply(200, "application/json", body)
        if path == "/config.json":
            # optional per-house settings (kids' names, levels) kept next to the bridge, never in the repo
            cfg = os.path.join(HERE, "config.json")
            body = open(cfg, "rb").read() if os.path.exists(cfg) else b"{}"
            return self.reply(200, "application/json", body)
        if path in ("/", "/index.html"):
            with open(PAGE, "rb") as fh:
                return self.reply(200, "text/html; charset=utf-8", fh.read())
        self.reply(404, "text/plain", b"not found")

    def reply(self, code, ctype, body):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def websocket(self):
        key = self.headers.get("Sec-WebSocket-Key")
        if not key:
            return self.reply(400, "text/plain", b"websocket only")
        accept = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()
        self.wfile.flush()
        c = (self.connection, threading.Lock())
        who = self.client_address[0]
        if not BRIDGE.open_serial():
            ws_send(c, json.dumps({"status": "no-robot"}).encode(), opcode=1)
            ws_close(c)
            log(f"{who}: no robot plugged in")
            self.close_connection = True
            return
        old = BRIDGE.client
        BRIDGE.client = c
        if old:
            try:
                ws_send(old, json.dumps({"status": "taken-over"}).encode(), opcode=1)
                ws_close(old)
            except Exception:
                pass
        ws_send(c, json.dumps({"status": "ok"}).encode(), opcode=1)
        log(f"{who}: connected")
        try:
            for op, data in ws_frames(self.rfile):
                if op == 8:
                    break
                if op == 9:
                    ws_send(c, data, opcode=10)
                elif op in (0, 2):
                    BRIDGE.write(data)
        except Exception:
            pass
        finally:
            if BRIDGE.client is c:
                BRIDGE.client = None
            log(f"{who}: disconnected (robot's watchdog stops the motors)")
            self.close_connection = True


if __name__ == "__main__":
    if not os.path.exists(PAGE):
        sys.exit(f"missing {PAGE}")
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    srv.daemon_threads = True
    log(f"Thymio Studio Web on http://0.0.0.0:{PORT}  (robot device: {find_thymio() or 'not plugged in yet'})")
    srv.serve_forever()
