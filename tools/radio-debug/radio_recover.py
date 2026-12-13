#!/usr/bin/env python3
"""After the link dies: does reopening the port / toggling DTR bring it back?"""
import glob, struct, time, serial

dev = sorted(glob.glob("/dev/serial/by-id/*Wireless*"))[0]

def alive(s, tag):
    s.reset_input_buffer()
    s.write(struct.pack("<HHHH", 2, 1, 0xA011, 5))
    end = time.time() + 1.5; buf = b""
    while time.time() < end:
        buf += s.read(256)
        if len(buf) >= 6 and struct.unpack("<HHH", buf[:6])[2] == 0x900C:
            print(f"   {tag}: ALIVE"); return True
    print(f"   {tag}: dead"); return False

s = serial.Serial(dev, 115200, timeout=0.05); s.dtr = True
alive(s, "now")
s.close(); time.sleep(1)
s = serial.Serial(dev, 115200, timeout=0.05); s.dtr = True
alive(s, "after reopen")
s.dtr = False; time.sleep(0.5); s.dtr = True; time.sleep(0.5)
alive(s, "after DTR toggle")
for w in (5, 10, 20):
    time.sleep(w); alive(s, f"after waiting {w}s more")
