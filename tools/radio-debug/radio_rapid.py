#!/usr/bin/env python3
"""Do rapid back-to-back host writes (like the app's upload sequence) crash the dongle?"""
import glob, struct, subprocess, time, serial
def usb_resets():
    return subprocess.run(["dmesg"], capture_output=True, text=True).stdout.count("USB disconnect")
def open_port():
    for _ in range(40):
        try:
            d = sorted(glob.glob("/dev/serial/by-id/*Wireless*"))[0]
            s = serial.Serial(d, 115200, timeout=0.05); s.dtr = True; return s
        except Exception: time.sleep(0.5)
    raise SystemExit("dongle gone")
s = open_port()
def drain(sec):
    end = time.time() + sec
    while time.time() < end:
        try: s.read(4096)
        except Exception as e: return str(e)
def node_id():
    for _ in range(10):
        s.reset_input_buffer(); s.write(struct.pack("<HHHH", 2, 1, 0xA011, 5))
        b = b""; end = time.time() + 1.2
        while time.time() < end: b += s.read(256)
        i = b.find(b"\x0c\x90")
        if i >= 4: return struct.unpack("<H", b[i - 2:i])[0]
        time.sleep(1)
def msg(t, words): return struct.pack("<HHH", 2 * len(words), 1, t) + struct.pack("<%dH" % len(words), *words)
node = node_id(); print("node", node)
prog = [3, 0xFFFF, 3] + [0] * 89
def upload_seq(gap):
    for i in range(0, len(prog), 32):
        s.write(msg(0xA001, [node, i] + prog[i:i + 32])); time.sleep(gap)
    s.write(msg(0xA003, [node])); time.sleep(gap)
    s.write(msg(0xA00C, [node, 200, 0])); time.sleep(gap)  # free user-data word
    s.write(msg(0xA00B, [node, 0, 4])); time.sleep(gap)
for gap, label in [(0.06, "app-like upload, 60 ms gaps"), (0.0, "same with NO gaps"), (None, "40 GETs blasted")]:
    r0 = usb_resets()
    try:
        if gap is None:
            for _ in range(40): s.write(msg(0xA00B, [node, 0, 4]))
        else: upload_seq(gap)
    except Exception as e: print("write err", e)
    err = drain(4)
    r1 = usb_resets()
    print(f"{label}: dongle reset {'YES' if r1 > r0 else 'no'}, serial err {err}, robot answers {bool(node_id())}")
    if err or r1 > r0:
        try: s.close()
        except Exception: pass
        time.sleep(3); s = open_port()
