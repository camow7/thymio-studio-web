#!/usr/bin/env python3
"""Talk Aseba to the Thymio directly and dump what comes back (handshake debugging)."""
import glob, os, struct, sys, time, serial

dev = sorted(glob.glob("/dev/serial/by-id/*Thymio*"))[0]
s = serial.Serial(dev, 115200, timeout=0.1)
s.dtr = True
buf = b""
def send(t, words):
    p = struct.pack("<%dH" % len(words), *[w & 0xFFFF for w in words])
    s.write(struct.pack("<HHH", len(p), 1, t) + p)
def pump(sec):
    global buf
    out = []; end = time.time() + sec
    while time.time() < end:
        buf += s.read(4096)
        while len(buf) >= 6:
            n, src, t = struct.unpack("<HHH", buf[:6])
            if len(buf) < 6 + n: break
            out.append((src, t, buf[6:6 + n])); buf = buf[6 + n:]
    return out
def sstr(p, o):
    n = p[o]; return p[o + 1:o + 1 + n].decode(errors="replace"), o + 1 + n

send(0xA011, [5])
msgs = pump(1.5)
print("after LIST_NODES:", [(src, hex(t), p.hex()) for src, t, p in msgs][:10])
nodes = {src for src, t, p in msgs if t == 0x900C}
if not nodes: sys.exit("no NODE_PRESENT")
node = nodes.pop()
ver = mode = None
for src, t, p in msgs:
    if t == 0x900C: ver = struct.unpack("<H", p[:2])[0]
print("node", node, "protocol version", ver)
for proto in (5, ver):
    send(0xA010, [node, proto])
    got = pump(3)
    counts = {}
    for src, t, p in got: counts[hex(t)] = counts.get(hex(t), 0) + 1
    print(f"GET_NODE_DESCRIPTION(proto={proto}) ->", counts)
    names = []
    for src, t, p in got:
        if t == 0x9000:
            name, o = sstr(p, 0); print("  description", name, struct.unpack("<7H", p[o:o + 14]))
        if t == 0x9001: names.append(sstr(p, 2)[0])
    print("  vars:", names)
