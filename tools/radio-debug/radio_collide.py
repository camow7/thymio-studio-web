#!/usr/bin/env python3
"""Does writing to the dongle WHILE the robot's description burst is arriving crash it?"""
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
    end = time.time() + sec; n = 0
    while time.time() < end:
        try: n += len(s.read(4096))
        except Exception as e: return n, str(e)
    return n, None
def node_id():
    for _ in range(10):
        s.reset_input_buffer(); s.write(struct.pack("<HHHH", 2, 1, 0xA011, 5))
        b = b""; end = time.time() + 1.2
        while time.time() < end: b += s.read(256)
        i = b.find(b"\x0c\x90")
        if i >= 4: return struct.unpack("<H", b[i - 2:i])[0]
        time.sleep(1)
for trial, (delay, what) in enumerate([(1.0, "GET 4 words"), (1.0, "SET_BYTECODE 32w"), (0.5, "GET x5 rapid")]):
    node = node_id()
    if not node: print("robot not answering"); break
    r0 = usb_resets()
    s.write(struct.pack("<HHHHH", 4, 1, 0xA010, node, 5))
    drain(delay)
    try:
        if what == "GET 4 words": s.write(struct.pack("<HHHHHH", 6, 1, 0xA00B, node, 0, 4))
        elif what == "SET_BYTECODE 32w": s.write(struct.pack("<HHH", 68, 1, 0xA001) + struct.pack("<34H", node, 0, 3, 0xFFFF, 3, *([0] * 29)))
        else:
            for _ in range(5): s.write(struct.pack("<HHHHHH", 6, 1, 0xA00B, node, 0, 4)); time.sleep(0.05)
    except Exception as e: print("write err", e)
    n, err = drain(4)
    r1 = usb_resets()
    print(f"write '{what}' {delay}s into the burst: dongle reset {'YES' if r1 > r0 else 'no'} (serial error: {err})")
    if err or r1 > r0:
        try: s.close()
        except Exception: pass
        time.sleep(3); s = open_port()
    time.sleep(2)
