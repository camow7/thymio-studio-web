#!/usr/bin/env python3
"""Does the description burst leave the byte stream out of sync (vs the robot dying)?"""
import glob, struct, time, serial

dev = sorted(glob.glob("/dev/serial/by-id/*Wireless*"))[0]
s = serial.Serial(dev, 115200, timeout=0.05); s.dtr = True
raw = b""
def read(sec):
    global raw
    end = time.time() + sec
    while time.time() < end:
        raw += s.read(4096)

s.write(struct.pack("<HHHH", 2, 1, 0xA011, 5)); read(1)
node = struct.unpack("<HHH", raw[:6])[1]; print("node", node, "presence bytes", len(raw))
raw = b""
s.write(struct.pack("<HHHHH", 4, 1, 0xA010, node, 5)); read(4)
print("description burst: raw bytes received", len(raw))
# walk the stream strictly
off = 0; good = 0; bad_at = None
while off + 6 <= len(raw):
    n, src, t = struct.unpack("<HHH", raw[off:off + 6])
    if src != node or not (0x9000 <= t <= 0x9010) or n > 600:
        bad_at = off; break
    off += 6 + n; good += 1
print("strict parse: good messages", good, "stops at", bad_at, "of", len(raw))
if bad_at is not None:
    print("bytes at break:", raw[bad_at:bad_at + 24].hex())
    # how many valid headers exist later in the stream (resync possible?)
    later = 0; i = bad_at + 1
    while i + 6 <= len(raw):
        n, src, t = struct.unpack("<HHH", raw[i:i + 6])
        if src == node and 0x9000 <= t <= 0x9010 and n < 300: later += 1; i += 6 + n
        else: i += 1
    print("valid headers found after resync scan:", later)
# now: is the robot answering? (fresh buffer)
raw = b""
s.write(struct.pack("<HHHH", 2, 1, 0xA011, 5)); read(1.5)
print("after burst, raw reply to LIST_NODES:", raw[:16].hex(), len(raw), "bytes")
raw = b""
s.write(struct.pack("<HHHHHH", 6, 1, 0xA00B, node, 0, 4)); read(1.5)
print("after burst, raw reply to GET_VARIABLES:", raw[:24].hex(), len(raw), "bytes")
