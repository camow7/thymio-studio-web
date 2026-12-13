#!/usr/bin/env python3
"""Step-by-step experiments on the Thymio wireless dongle: what breaks the link?"""
import glob, struct, sys, time, serial

dev = sorted(glob.glob("/dev/serial/by-id/*Wireless*"))[0]
s = serial.Serial(dev, 115200, timeout=0.02)
s.dtr = True
buf = b""
NODE = None

def send(t, words, src=1):
    p = struct.pack("<%dH" % len(words), *[w & 0xFFFF for w in words])
    s.write(struct.pack("<HHH", len(p), src, t) + p)

def pump(sec, until=None):
    global buf
    out = []; end = time.time() + sec
    while time.time() < end:
        try:
            buf += s.read(4096)
        except Exception as e:
            print("   !! serial error:", e); return out
        while len(buf) >= 6:
            n, src, t = struct.unpack("<HHH", buf[:6])
            if len(buf) < 6 + n: break
            out.append((time.time(), src, t, buf[6:6 + n])); buf = buf[6 + n:]
            if until and until(out[-1]): return out
    return out

def alive(tag=""):
    t0 = time.time(); send(0xA011, [5])
    r = pump(1.5, until=lambda m: m[2] == 0x900C)
    ok = any(m[2] == 0x900C for m in r)
    print(f"   alive{tag}: {'YES %.0f ms' % ((r[-1][0]-t0)*1000) if ok else 'NO'}")
    return ok

def get_vars(off, n, tries=5):
    ok = 0; lat = []
    for _ in range(tries):
        t0 = time.time(); send(0xA00B, [NODE, off, n])
        r = pump(1.0, until=lambda m: m[2] == 0x9005)
        if any(m[2] == 0x9005 for m in r): ok += 1; lat.append((r[-1][0] - t0) * 1000)
        time.sleep(0.1)
    return ok, (sum(lat) / len(lat) if lat else None)

print("== E1 presence")
send(0xA011, [5]); r = pump(1.5)
nodes = [m for m in r if m[2] == 0x900C]
if not nodes: sys.exit("no robot")
NODE = nodes[0][1]; print("   node", NODE)
for i in range(3): alive()

print("== E2 description burst")
for rep in range(2):
    t0 = time.time(); send(0xA010, [NODE, 5]); r = pump(4)
    c = {}
    for m in r: c[hex(m[2])] = c.get(hex(m[2]), 0) + 1
    span = (r[-1][0] - r[0][0]) * 1000 if r else 0
    print(f"   rep{rep}: {c}  over {span:.0f} ms")
    alive(" after burst")
    time.sleep(1)

print("== E3 GET_VARIABLES by size (5 tries each)")
for n in (1, 4, 8, 16, 24, 32, 40, 48, 56, 61, 80):
    ok, lat = get_vars(0, n)
    print(f"   {n:3d} words: {ok}/5 ok, avg {lat and round(lat)} ms")
    if ok == 0 and not alive(): break

print("== E4 SET_VARIABLES burst (motor targets = 0) x20")
for i in range(20): send(0xA00C, [NODE, 86 - 86 + 0 + 0, 0]) if False else None
alive(" before")
# find motor.left.target offset quickly via description is overkill; offset 0 (_id) is unsafe to write, skip writes
print("   (skipped writes)")

print("== E5 tiny program: init -> stop")
send(0xA001, [NODE, 0, 3, 0xFFFF, 3, 0x0000]); time.sleep(0.2); alive(" after SET_BYTECODE 4w")
send(0xA003, [NODE]); time.sleep(0.3); alive(" after RUN")
print("== E6 bigger SET_BYTECODE chunks (stop words)")
for n in (16, 32, 48, 64):
    send(0xA001, [NODE, 0] + [3, 0xFFFF, 3] + [0] * (n - 3)); time.sleep(0.3)
    if not alive(f" after {n}-word chunk"): break
print("== E7 RESET then RUN")
send(0xA002, [NODE]); time.sleep(0.3); alive(" after RESET")
send(0xA003, [NODE]); time.sleep(0.3); alive(" after RUN")
print("== E8 user event with no handler")
send(5, []); time.sleep(0.3); alive(" after user event")
print("== E9 sustained polling 10 s (32-word reads back to back)")
ok = 0; tot = 0; t_end = time.time() + 10
while time.time() < t_end:
    tot += 1; send(0xA00B, [NODE, 0, 32])
    r = pump(0.6, until=lambda m: m[2] == 0x9005)
    if any(m[2] == 0x9005 for m in r): ok += 1
print(f"   {ok}/{tot} replies in 10 s")
alive(" end")
