#!/usr/bin/env python3
"""Exposes the fake Thymio as a real tty device (pty) so robot_bridge.py opens it like a dongle."""
import os, subprocess, sys, threading, tty
m, s = os.openpty()
tty.setraw(s)
link = sys.argv[1]
if os.path.lexists(link): os.remove(link)
os.symlink(os.ttyname(s), link)
here = os.path.dirname(os.path.abspath(__file__))
p = subprocess.Popen(["node", os.path.join(here, "fake-on-stdio.js")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=open(sys.argv[2], "w"))
def a():
    while True:
        d = os.read(m, 4096); p.stdin.write(d); p.stdin.flush()
def b():
    while True:
        d = os.read(p.stdout.fileno(), 4096)
        if not d: break
        os.write(m, d)
threading.Thread(target=a, daemon=True).start(); b()
