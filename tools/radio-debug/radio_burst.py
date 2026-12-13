#!/usr/bin/env python3
"""Does the robot->host description burst reset the dongle? And does normal polling?"""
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
    b = b""; end = time.time() + sec
    while time.time() < end:
        try: b += s.read(4096)
        except Exception as e: return b, str(e)
    return b, None
def alive():
    s.reset_input_buffer(); s.write(struct.pack("<HHHH", 2, 1, 0xA011, 5))
    b, _ = drain(1.2)
    for i in range(0, max(0, len(b) - 5)):
        if b[i + 4:i + 6] == b"\x0c\x90": return struct.unpack("<H", b[i + 2:i + 4])[0]
for _ in range(10):
    node = alive()
    if node: break
    time.sleep(1)
print("node", node)
for rep in range(4):
    r0 = usb_resets()
    s.write(struct.pack("<HHHHH", 4, 1, 0xA010, node, 5))
    b, err = drain(4)
    r1 = usb_resets()
    print(f"burst {rep}: {len(b)} bytes, serial error: {err}, dongle reset: {'YES' if r1 > r0 else 'no'}")
    if err or r1 > r0:
        try: s.close()
        except Exception: pass
        time.sleep(3); s = open_port()
    time.sleep(1)
    print("   alive:", bool(alive()))
# polling like the app: 61-word reads back to back for 20 s
r0 = usb_resets(); ok = 0; tot = 0; t_end = time.time() + 20; err = None
while time.time() < t_end and not err:
    tot += 1; s.write(struct.pack("<HHHHHH", 6, 1, 0xA00B, node, 37, 61))
    b, err = drain(0.25)
    if len(b) >= 128: ok += 1
print(f"polling 61 words: {ok}/{tot} full replies in 20 s, serial error {err}, dongle reset: {'YES' if usb_resets() > r0 else 'no'}")
