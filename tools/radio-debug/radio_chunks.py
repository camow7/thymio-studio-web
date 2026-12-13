#!/usr/bin/env python3
"""Which host->robot message sizes does the wireless dongle survive?"""
import glob, os, struct, subprocess, time, serial

def usb_resets():
    out = subprocess.run(["dmesg"], capture_output=True, text=True).stdout
    return out.count("USB disconnect")

def open_port():
    for _ in range(30):
        try:
            d = sorted(glob.glob("/dev/serial/by-id/*Wireless*"))[0]
            s = serial.Serial(d, 115200, timeout=0.05); s.dtr = True; return s
        except Exception:
            time.sleep(0.5)
    raise SystemExit("dongle gone")

s = open_port()
def alive():
    try:
        s.reset_input_buffer(); s.write(struct.pack("<HHHH", 2, 1, 0xA011, 5))
        end = time.time() + 1.5; b = b""
        while time.time() < end:
            b += s.read(64)
            for i in range(0, max(0, len(b) - 5)):
                if b[i + 4:i + 6] == b"\x0c\x90": return struct.unpack("<H", b[i + 2:i + 4])[0]
    except Exception as e:
        return None
    return None

for _ in range(10):
    node = alive()
    if node: break
    time.sleep(1)
print("node", node, "usb resets so far", usb_resets())
if not node: raise SystemExit("robot not answering")
for words in (4, 12, 20, 24, 27, 28, 29, 32, 40):
    before = usb_resets()
    prog = [3, 0xFFFF, 3] + [0] * (words - 3)
    msg = struct.pack("<HHH", 4 + 2 * words, 1, 0xA001) + struct.pack("<%dH" % (2 + words), node, 0, *prog)
    try:
        s.write(msg)
    except Exception as e:
        print("write error", e)
    time.sleep(1.0)
    after = usb_resets()
    a = alive()
    print(f"SET_BYTECODE {words:2d} words = {len(msg):3d} bytes on the wire: robot {'answers' if a else 'SILENT'}, dongle USB reset: {'YES' if after > before else 'no'}")
    if after > before:
        try: s.close()
        except Exception: pass
        time.sleep(2); s = open_port(); time.sleep(0.5)
print("== also: SET_VARIABLES 0 to motors, 70-byte GET? (skip)")
