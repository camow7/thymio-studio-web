# Thymio Studio Web

### Program your Thymio from **any device**: iPad, iPhone, Android, Chromebook, Mac, Windows, Linux.

![Thymio Studio Web running on a laptop, an iPad and a phone](docs/hero.png)

Thymio Studio Web is block coding and a remote-control mode for the **Thymio II** robot (cable or
**wireless dongle**). It runs in a web browser, so the kids' devices need no app install,
no drivers and no admin rights.

Plug the robot into a **Raspberry Pi** (or any Linux box) once. After that, **every phone, tablet
and computer on your Wi-Fi** can program it by opening a web page:

```
http://raspberrypi.local:8088
```

> Not affiliated with Mobsya or EPFL. Thymio is their trademark. This is an independent,
> open-source front-end that speaks the robot's documented Aseba protocol.

---

## Why this exists
Thymio Suite is a desktop app. To use a tablet officially, you install *Thymio Suite Mobile* and
either keep a computer running Thymio Suite as a relay, or buy a *Thymio 2+* router box. Phones
aren't supported at all.

Thymio Studio Web replaces all of that with one web page and a cheap Raspberry Pi that sits in a
cupboard. Any device with a browser can program the robot, including the phone in your pocket.
It was built at home for three young kids and tuned on a real Thymio Wireless with older firmware.

| | Thymio Studio Web | Official Thymio Suite |
|---|---|---|
| iPad / Android tablet | ✅ just a browser | Mobile app + relay computer or Thymio 2+ router |
| iPhone / Android phone | ✅ | ❌ |
| Chromebook | ✅ | ❌ |
| Mac / Windows / Linux | ✅ any browser | ✅ install required |
| Install anything on the kid's device | **nothing** | app (desktop or mobile) |
| Several kids on several devices | ✅ | ✅ with the relay or router |
| Works with no robot (simulator) | ✅ | ✅ |

## Features
- **📱 Runs anywhere.** Responsive layouts for phone portrait and landscape, iPad portrait and
  landscape, and laptops. On iOS and Android, *Add to Home Screen* makes it a full-screen app.
- **🧒 Kid profiles and levels.** Each kid gets their own saved programs.
  - **Level 1** (4–6 yrs, pre-readers): Start → Move → Lights → Sounds → Repeat, all big emoji blocks.
  - **Level 2** (6+): events (buttons, tap, clap), `repeat`, `forever`, `repeat until`,
    `keep going while`, `if / otherwise`, `and / or / not`, sensors (something in front, black line
    underneath), and a ⭐ star counter (a first taste of variables).
- **✨ The running block glows**, so kids can see which line of their program the robot is doing.
- **🎮 Drive it.** A hold-to-drive arrow pad, light colours, sounds and fun moves. Great for the
  little ones.
- **🧪 Pretend robot.** A built-in simulator (race track, wiggly line, table edge, a box to bump
  into) for when the robot is flat or at school.
- **🛑 Safety watchdog.** The robot stops by itself about 1.5 s after the app goes away (tab closed,
  Wi-Fi drop, iPad locked).
- **📡 Wireless dongle hardened.** Handles dropped radio bytes, split replies and older firmware
  (see *How it works*).
- **Examples to start from:** square dance, line follower, don't-fall-off-the-table, scaredy robot,
  robot piano, count 5 stars, drive until something is in front.

| iPad | Phone: code | Phone: drive |
|---|---|---|
| ![iPad](docs/ipad-code.png) | ![phone code](docs/phone-code.png) | ![phone drive](docs/phone-drive.png) |

---

## Setup (Raspberry Pi or any Linux machine): about 2 minutes

Tested on Raspberry Pi OS / Debian 13 (trixie) on arm64. It should work on any Debian or Ubuntu
system, and any Pi from a Pi 3 up is plenty.

```bash
git clone https://github.com/camow7/thymio-studio-web.git
cd thymio-studio-web
./install.sh
```

The installer:
1. installs `python3-serial` if it's missing (the bridge is otherwise pure Python standard library);
2. adds a udev rule so the Thymio USB device (vendor `0617`) works without `sudo`;
3. copies the app and bridge to `~/thymio-studio-web/`;
4. installs a **systemd user service** `thymio-studio-web` on port 8088 and enables linger so it
   starts at boot.

Then:
1. Plug the Thymio **USB cable** or **wireless dongle** into the Pi, and turn the robot on.
2. On any device on the same Wi-Fi, open **`http://<pi-hostname>.local:8088`** (or the Pi's IP).
3. The page finds the real robot by itself. *Pretend robot* is always there too.

### Set your kids' names
Edit `~/thymio-studio-web/config.json`, then reload the page:
```json
{ "kids": ["Sam", "Alex", "Jo"], "levels": { "Sam": 2, "Alex": 1, "Jo": 1 } }
```
Names and levels can also be changed from ⚙️ inside the app, which saves them per device.

### Handy commands
```bash
systemctl --user status thymio-studio-web     # running?
journalctl --user -u thymio-studio-web -f     # live log
systemctl --user restart thymio-studio-web    # after changing config
git pull && ./install.sh                      # update
ROBOT_PORT=9000 ./install.sh                  # use another port
```
Bridge options (environment variables): `ROBOT_PORT` (default 8088), `ROBOT_DEVICE` (force a
device, e.g. `/dev/ttyACM1`), `ROBOT_TRACE=1` (hex-dump traffic). If both the cable and the dongle
are plugged in, the cable wins.

### No Pi? One laptop works too
Open `dist/thymio-studio-web.html` in **Chrome or Edge** on Windows, Mac, Linux or a Chromebook,
then tap *Connect real robot*. It talks to the robot directly over Web Serial: one file, works offline.
Safari and iOS have no Web Serial, which is exactly why the Pi bridge exists.

---

## How it works
```
 iPad / phone / laptop ──Wi-Fi──▶ Pi: robot_bridge.py ──USB serial──▶ Thymio (cable or radio dongle)
   (Blockly app; kids'              (HTTP + WebSocket relay,
    programs run here)               stdlib + pyserial)
```
- The Thymio speaks **Aseba** over USB CDC serial: `[len u16][source u16][type u16][payload]`,
  little-endian.
- On connect, the app reads the robot's description and uploads a tiny **helper bytecode program**
  (assembled in the browser, see `buildHelper` in `src/aseba.js`). It drives LEDs and sounds,
  counts taps and claps, and runs the watchdog.
- Kids' programs are interpreted **in the browser**. That's how the running block glows, and it
  means no compile step and no firmware changes. Sensors are polled about 10× a second.
- **Wireless dongle:** the radio drops bytes mid-burst on older firmware, so the driver resyncs its
  framing, fills in the standard native and event tables, remembers each robot's description, and
  merges split variable replies. `tools/radio-debug/` has the scripts used to track this down.

## Develop
```bash
npm ci
node build.js                  # -> dist/thymio-studio-web.html (everything inlined, works offline)
node test/protocol.test.js     # protocol + helper bytecode against an emulated Thymio VM (~5 min)
```
- `src/aseba.js`: Aseba protocol, bytecode assembler, Web Serial and WebSocket transports
- `src/bots.js`: simulator and real-robot adapters
- `src/blocks.js`: kid blocks, toolbox levels, interpreter, examples
- `src/app.js`, `src/index.html`, `src/style.css`: UI
- `bridge/`: Python bridge, systemd unit, udev rule, example config
- `test/`: emulated Thymio (including old-firmware and radio quirks) and protocol tests

Issues and pull requests are welcome, especially new blocks, examples, translations and
reports from other Thymio firmware versions.

## License
MIT © Cameron Owen. The bundled Blockly is © Google, Apache-2.0.
