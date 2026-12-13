#!/usr/bin/env python3
"""Dump the robot's description as JSON (resync-tolerant parse)."""
import glob, json, struct, sys, time, serial
dev = sorted(glob.glob("/dev/serial/by-id/*Thymio*"))[0]
s = serial.Serial(dev, 115200, timeout=0.05); s.dtr = True
def read(sec):
    raw = b""; end = time.time() + sec
    while time.time() < end: raw += s.read(4096)
    return raw
s.write(struct.pack("<HHHH", 2, 1, 0xA011, 5)); raw = read(1)
node = struct.unpack("<HHH", raw[:6])[1]
s.write(struct.pack("<HHHHH", 4, 1, 0xA010, node, 5)); raw = read(4)
def sstr(p, o): n = p[o]; return p[o+1:o+1+n].decode("ascii"), o+1+n
d = {"vars": [], "events": [], "natives": []}; i = 0
while i + 6 <= len(raw):
    n, src, t = struct.unpack("<HHH", raw[i:i+6])
    if src != node or not (0x9000 <= t <= 0x9003) or n > 300 or i + 6 + n > len(raw): i += 1; continue
    p = raw[i+6:i+6+n]; i += 6 + n
    try:
        if t == 0x9000:
            name, o = sstr(p, 0); d["desc"] = [name] + list(struct.unpack("<7H", p[o:o+14]))
        elif t == 0x9001: d["vars"].append([sstr(p, 2)[0], struct.unpack("<H", p[:2])[0]])
        elif t == 0x9002: d["events"].append(sstr(p, 0)[0])
        elif t == 0x9003: d["natives"].append(sstr(p, 0)[0])
    except Exception: pass
print(json.dumps(d))
