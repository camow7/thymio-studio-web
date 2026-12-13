#!/usr/bin/env python3
"""Does a zero-length message (user event with no args) crash the dongle?"""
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
def alive():
    try:
        s.reset_input_buffer(); s.write(struct.pack("<HHHH", 2, 1, 0xA011, 5))
        b = b""; end = time.time() + 1.2
        while time.time() < end: b += s.read(256)
        return b"\x0c\x90" in b
    except Exception: return False
for _ in range(10):
    if alive(): break
    time.sleep(1)
tests = [("user event 7, 1-word payload", struct.pack("<HHHH", 2, 1, 7, 0)),
         ("user event 7, EMPTY payload", struct.pack("<HHH", 0, 1, 7)),
         ("STOP-type (0xa006) normal", None)]
for name, msg in tests[:2]:
    r0 = usb_resets()
    try: s.write(msg)
    except Exception as e: print("write err", e)
    time.sleep(2.5)
    r1 = usb_resets()
    print(f"{name}: dongle reset {'YES' if r1 > r0 else 'no'}, robot answers: {alive()}")
    if r1 > r0:
        try: s.close()
        except Exception: pass
        time.sleep(3); s = open_port()
