// ---------------------------------------------------------------------------
// Kid blocks + the program runner (walks the blocks directly so we can glow
// the block that's running right now).
// ---------------------------------------------------------------------------
(function (global) {
  'use strict';
  const C = { ev: '#F5A623', move: '#2F80ED', light: '#9B51E0', sound: '#EB4D9B', ctl: '#F2711C', sense: '#14A89B', logic: '#5C6BC0', vars: '#E0A800' };

  const COLOURS = {
    red: [32, 0, 0], orange: [32, 10, 0], yellow: [32, 26, 0], green: [0, 32, 0], aqua: [0, 26, 26],
    blue: [0, 0, 32], purple: [18, 0, 32], pink: [32, 0, 14], white: [32, 32, 32], off: [0, 0, 0],
  };
  const COLOUR_OPTS = [['🔴 red', 'red'], ['🟠 orange', 'orange'], ['🟡 yellow', 'yellow'], ['🟢 green', 'green'],
    ['🩵 aqua', 'aqua'], ['🔵 blue', 'blue'], ['🟣 purple', 'purple'], ['🩷 pink', 'pink'], ['⚪ white', 'white'], ['⚫ off', 'off']];
  const BUTTON_OPTS = [['▲ front', 'forward'], ['▼ back', 'backward'], ['◀ left', 'left'], ['▶ right', 'right'], ['● middle', 'center']];
  const SOUND_OPTS = [['🎉 yay!', '6'], ['🚀 start-up', '0'], ['😴 sleepy', '1'], ['🔔 beep', '2'], ['🛎️ boop', '3'],
    ['😱 whoa!', '4'], ['💥 bump', '5'], ['👀 spotted you', '7']];
  const NOTES = { C: 523, D: 587, E: 659, F: 698, G: 784, A: 880, B: 988, C2: 1047, R: 0 };
  const NOTE_OPTS = [['🔴 Do (C)', 'C'], ['🟠 Re (D)', 'D'], ['🟡 Mi (E)', 'E'], ['🟢 Fa (F)', 'F'], ['🔵 So (G)', 'G'],
    ['🟣 La (A)', 'A'], ['🩷 Ti (B)', 'B'], ['⭐ high Do (C)', 'C2']];
  // songs: note + beats
  const SONGS = {
    twinkle: 'C1 C1 G1 G1 A1 A1 G2 F1 F1 E1 E1 D1 D1 C2',
    jingle: 'E1 E1 E2 E1 E1 E2 E1 G1 C1 D1 E4',
    birthday: 'G.5 G.5 A1 G1 C21 B2 G.5 G.5 A1 G1 D21 C22',
    lamb: 'E1 D1 C1 D1 E1 E1 E2 D1 D1 D2 E1 G1 G2',
    ode: 'E1 E1 F1 G1 G1 F1 E1 D1 C1 C1 D1 E1 E1.5 D.5 D2',
  };
  const SONG_OPTS = [['⭐ Twinkle Twinkle', 'twinkle'], ['🔔 Jingle Bells', 'jingle'], ['🎂 Happy Birthday', 'birthday'],
    ['🐑 Mary Had a Little Lamb', 'lamb'], ['😊 Ode to Joy', 'ode']];

  const defs = [
    // ---------- events ----------
    { type: 'ev_go', message0: '🏁 when I press GO', nextStatement: null, colour: C.ev, hat: 'cap', tooltip: 'Starts when you press the big green GO button' },
    { type: 'ev_button', message0: '🔘 when robot button %1 is pressed', args0: [{ type: 'field_dropdown', name: 'B', options: BUTTON_OPTS }], nextStatement: null, colour: C.ev, hat: 'cap' },
    { type: 'ev_near', message0: '✋ when something is %1', args0: [{ type: 'field_dropdown', name: 'W', options: [['in front', 'front'], ['behind', 'back']] }], nextStatement: null, colour: C.ev, hat: 'cap' },
    { type: 'ev_black', message0: '⬛ when I see black or an edge', nextStatement: null, colour: C.ev, hat: 'cap' },
    { type: 'ev_clap', message0: '👏 when I hear a clap', nextStatement: null, colour: C.ev, hat: 'cap' },
    { type: 'ev_tap', message0: '👆 when the robot gets a tap', nextStatement: null, colour: C.ev, hat: 'cap' },
    // ---------- moving ----------
    { type: 'move_steps', message0: '%1 go %2 %3 steps', args0: [{ type: 'field_label', text: '🚗' }, { type: 'field_dropdown', name: 'D', options: [['⬆️ forward', 'f'], ['⬇️ backward', 'b']] }, { type: 'field_number', name: 'N', value: 1, min: 0, max: 20 }], previousStatement: null, nextStatement: null, colour: C.move },
    { type: 'move_turn', message0: 'turn %1 %2', args0: [{ type: 'field_dropdown', name: 'D', options: [['↩️ left', 'l'], ['↪️ right', 'r']] }, { type: 'field_dropdown', name: 'A', options: [['a quarter', '90'], ['a little bit', '45'], ['half way round', '180'], ['all the way round', '360']] }], previousStatement: null, nextStatement: null, colour: C.move },
    { type: 'move_drive', message0: '🏎️ start driving %1 %2', args0: [{ type: 'field_dropdown', name: 'D', options: [['⬆️ forward', 'f'], ['⬇️ backward', 'b'], ['↖️ curving left', 'cl'], ['↗️ curving right', 'cr'], ['🌀 spinning left', 'sl'], ['🌀 spinning right', 'sr']] }, { type: 'field_dropdown', name: 'S', options: [['🐇 medium', '250'], ['🐢 slow', '120'], ['🚀 fast', '450']] }], previousStatement: null, nextStatement: null, colour: C.move },
    { type: 'move_stop', message0: '🛑 stop moving', previousStatement: null, nextStatement: null, colour: C.move },
    // ---------- lights ----------
    { type: 'light_top', message0: '💡 top light %1', args0: [{ type: 'field_dropdown', name: 'C', options: COLOUR_OPTS }], previousStatement: null, nextStatement: null, colour: C.light },
    { type: 'light_bottom', message0: '🔦 bottom lights %1', args0: [{ type: 'field_dropdown', name: 'C', options: COLOUR_OPTS }], previousStatement: null, nextStatement: null, colour: C.light },
    { type: 'light_all', message0: '✨ all lights %1', args0: [{ type: 'field_dropdown', name: 'C', options: COLOUR_OPTS }], previousStatement: null, nextStatement: null, colour: C.light },
    { type: 'light_rainbow', message0: '🌈 rainbow for %1 seconds', args0: [{ type: 'field_number', name: 'N', value: 3, min: 0, max: 60 }], previousStatement: null, nextStatement: null, colour: C.light },
    { type: 'light_spin', message0: '🎡 spinning circle lights for %1 seconds', args0: [{ type: 'field_number', name: 'N', value: 3, min: 0, max: 60 }], previousStatement: null, nextStatement: null, colour: C.light },
    { type: 'light_off', message0: '🌑 all lights off', previousStatement: null, nextStatement: null, colour: C.light },
    // ---------- sounds ----------
    { type: 'sound_sys', message0: '🔊 play sound %1', args0: [{ type: 'field_dropdown', name: 'S', options: SOUND_OPTS }], previousStatement: null, nextStatement: null, colour: C.sound },
    { type: 'sound_note', message0: '🎹 play note %1 %2', args0: [{ type: 'field_dropdown', name: 'N', options: NOTE_OPTS }, { type: 'field_dropdown', name: 'L', options: [['short', '0.3'], ['long', '0.8']] }], previousStatement: null, nextStatement: null, colour: C.sound },
    { type: 'sound_song', message0: '🎶 sing %1', args0: [{ type: 'field_dropdown', name: 'S', options: SONG_OPTS }], previousStatement: null, nextStatement: null, colour: C.sound },
    // ---------- control ----------
    { type: 'ctl_wait', message0: '⏳ wait %1 seconds', args0: [{ type: 'field_number', name: 'N', value: 1, min: 0, max: 60 }], previousStatement: null, nextStatement: null, colour: C.ctl },
    { type: 'ctl_repeat', message0: '🔁 repeat %1 times', args0: [{ type: 'field_number', name: 'N', value: 4, min: 0, max: 100, precision: 1 }], message1: '%1', args1: [{ type: 'input_statement', name: 'DO' }], previousStatement: null, nextStatement: null, colour: C.ctl },
    { type: 'ctl_forever', message0: '♾️ do forever', message1: '%1', args1: [{ type: 'input_statement', name: 'DO' }], previousStatement: null, colour: C.ctl },
    { type: 'ctl_if', message0: '🤔 if %1', args0: [{ type: 'input_value', name: 'C', check: 'Boolean' }], message1: '%1', args1: [{ type: 'input_statement', name: 'DO' }], previousStatement: null, nextStatement: null, colour: C.logic },
    { type: 'ctl_ifelse', message0: '🤔 if %1', args0: [{ type: 'input_value', name: 'C', check: 'Boolean' }], message1: '%1', args1: [{ type: 'input_statement', name: 'DO' }], message2: 'otherwise %1', args2: [{ type: 'input_statement', name: 'ELSE' }], previousStatement: null, nextStatement: null, colour: C.logic },
    { type: 'ctl_until', message0: '✋ wait until %1', args0: [{ type: 'input_value', name: 'C', check: 'Boolean' }], previousStatement: null, nextStatement: null, colour: C.ctl },
    { type: 'loop_until', message0: '🔁 repeat until %1', args0: [{ type: 'input_value', name: 'C', check: 'Boolean' }], message1: '%1', args1: [{ type: 'input_statement', name: 'DO' }], previousStatement: null, nextStatement: null, colour: C.ctl, tooltip: 'Keeps doing the blocks inside until the question is true' },
    { type: 'loop_while', message0: '🔁 keep going while %1', args0: [{ type: 'input_value', name: 'C', check: 'Boolean' }], message1: '%1', args1: [{ type: 'input_statement', name: 'DO' }], previousStatement: null, nextStatement: null, colour: C.ctl, tooltip: 'Keeps doing the blocks inside as long as the question is true' },
    // ---------- decisions (logic) ----------
    { type: 'logic_and', message0: '%1 and %2', args0: [{ type: 'input_value', name: 'A', check: 'Boolean' }, { type: 'input_value', name: 'B', check: 'Boolean' }], inputsInline: true, output: 'Boolean', colour: C.logic, tooltip: 'True when BOTH are true' },
    { type: 'logic_or', message0: '%1 or %2', args0: [{ type: 'input_value', name: 'A', check: 'Boolean' }, { type: 'input_value', name: 'B', check: 'Boolean' }], inputsInline: true, output: 'Boolean', colour: C.logic, tooltip: 'True when EITHER one is true' },
    { type: 'logic_not', message0: 'not %1', args0: [{ type: 'input_value', name: 'A', check: 'Boolean' }], inputsInline: true, output: 'Boolean', colour: C.logic, tooltip: 'Flips true and false' },
    // ---------- counting (a "stars" variable) ----------
    { type: 'var_set', message0: '⭐ set stars to %1', args0: [{ type: 'field_number', name: 'N', value: 0, min: 0, max: 99, precision: 1 }], previousStatement: null, nextStatement: null, colour: C.vars },
    { type: 'var_add', message0: '⭐ add %1 stars', args0: [{ type: 'field_number', name: 'N', value: 1, min: -99, max: 99, precision: 1 }], previousStatement: null, nextStatement: null, colour: C.vars },
    { type: 'var_show', message0: '🎡 show stars on the circle lights', previousStatement: null, nextStatement: null, colour: C.vars, tooltip: 'Lights up one circle light for each star (up to 8)' },
    { type: 'var_cmp', message0: '⭐ stars %1 %2', args0: [{ type: 'field_dropdown', name: 'OP', options: [['=', 'eq'], ['more than', 'gt'], ['less than', 'lt']] }, { type: 'field_number', name: 'N', value: 5, min: 0, max: 99, precision: 1 }], output: 'Boolean', colour: C.vars },
    // ---------- sensing ----------
    { type: 'sense_near', message0: '👀 something %1', args0: [{ type: 'field_dropdown', name: 'W', options: [['in front', 'front'], ['behind', 'back'], ['on my left', 'left'], ['on my right', 'right']] }], output: 'Boolean', colour: C.sense },
    { type: 'sense_black', message0: '⬛ black under %1', args0: [{ type: 'field_dropdown', name: 'W', options: [['me', 'any'], ['my left side', 'left'], ['my right side', 'right']] }], output: 'Boolean', colour: C.sense },
    { type: 'sense_button', message0: '🔘 button %1 pressed', args0: [{ type: 'field_dropdown', name: 'B', options: BUTTON_OPTS }], output: 'Boolean', colour: C.sense },
    { type: 'sense_coin', message0: '🎲 coin flip says yes', output: 'Boolean', colour: C.sense },
  ];

  function register() {
    Blockly.common.defineBlocksWithJsonArray(defs);
  }

  const B = (type, inner = '') => `<block type="${type}">${inner}</block>`;
  const F = (n, v) => `<field name="${n}">${v}</field>`;
  const LEVELS = {
    1: { // little ones: sequencing
      name: '⭐ Level 1',
      cats: [
        ['🏁 Start', C.ev, [B('ev_go')]],
        ['🚗 Move', C.move, [B('move_steps'), B('move_turn', F('A', '90')), B('move_stop')]],
        ['💡 Lights', C.light, [B('light_top'), B('light_all', F('C', 'blue')), B('light_rainbow'), B('light_off')]],
        ['🎵 Sounds', C.sound, [B('sound_sys'), B('sound_note'), B('sound_song')]],
        ['🔁 Again', C.ctl, [B('ctl_wait'), B('ctl_repeat')]],
      ],
    },
    2: { // bigger kids: events, loops, decisions, sensors, counting
      name: '⭐⭐ Level 2',
      cats: [
        ['🏁 When', C.ev, defs.filter((d) => d.type.startsWith('ev_')).map((d) => B(d.type))],
        ['🚗 Move', C.move, ['move_steps', 'move_turn', 'move_drive', 'move_stop'].map((t) => B(t))],
        ['💡 Lights', C.light, ['light_top', 'light_bottom', 'light_all', 'light_rainbow', 'light_spin', 'light_off'].map((t) => B(t))],
        ['🎵 Sounds', C.sound, ['sound_sys', 'sound_note', 'sound_song'].map((t) => B(t))],
        ['🔁 Loops', C.ctl, ['ctl_repeat', 'ctl_forever', 'loop_until', 'loop_while', 'ctl_wait', 'ctl_until'].map((t) => B(t))],
        ['🤔 Decide', C.logic, [B('ctl_if'), B('ctl_ifelse'), B('logic_and'), B('logic_or'), B('logic_not')]],
        ['👀 Sense', C.sense, ['sense_near', 'sense_black', 'sense_button', 'sense_coin'].map((t) => B(t))],
        ['⭐ Count', C.vars, ['var_set', 'var_add', 'var_show', 'var_cmp'].map((t) => B(t))],
      ],
    },
  };
  function toolbox(level) {
    const L = LEVELS[level] || LEVELS[2];
    return {
      kind: 'categoryToolbox',
      contents: L.cats.map(([name, colour, blocks]) => ({
        kind: 'category', name, colour,
        contents: blocks.map((xml) => ({ kind: 'block', blockxml: xml })),
      })),
    };
  }

  // ---------- example programs ----------
  const nx = (...blocks) => blocks.reduceRight((acc, b) => acc ? b.replace(/<\/block>$/, `<next>${acc}</next></block>`) : b, '');
  const st = (name, inner) => `<statement name="${name}">${inner}</statement>`;
  const val = (name, inner) => `<value name="${name}">${inner}</value>`;
  const top = (x, y, xml) => xml.replace('<block ', `<block x="${x}" y="${y}" `);
  const EXAMPLES = {
    dance: { name: '💃 Dance party', level: 1, xml: top(30, 30, nx(B('ev_go'), B('ctl_repeat', F('N', 3) + st('DO', nx(
      B('light_all', F('C', 'pink')), B('move_turn', F('D', 'l') + F('A', '90')), B('sound_sys', F('S', '2')),
      B('light_all', F('C', 'aqua')), B('move_turn', F('D', 'r') + F('A', '90')), B('sound_sys', F('S', '3'))))),
    B('light_rainbow', F('N', 2)), B('sound_sys', F('S', '6')), B('light_off'))) },
    square: { name: '🟦 Drive a square', level: 1, xml: top(30, 30, nx(B('ev_go'), B('ctl_repeat', F('N', 4) + st('DO', nx(
      B('light_top', F('C', 'green')), B('move_steps', F('N', 2)), B('light_top', F('C', 'yellow')), B('move_turn', F('D', 'r') + F('A', '90'))))),
    B('light_off'), B('sound_sys', F('S', '6')))) },
    scaredy: { name: '🙀 Scaredy-cat', level: 2, xml: top(30, 30, nx(B('ev_go'), B('light_top', F('C', 'green')), B('ctl_forever', st('DO', nx(
      B('ctl_ifelse', val('C', B('sense_near', F('W', 'front'))) + st('DO', nx(B('light_top', F('C', 'red')), B('sound_sys', F('S', '4')), B('move_steps', F('D', 'b') + F('N', 1)), B('move_turn', F('D', 'l') + F('A', '180'))))
        + st('ELSE', nx(B('light_top', F('C', 'green')), B('move_drive', F('D', 'f') + F('S', '120')))))))))) },
    table: { name: '🛟 Don\'t fall off the table', level: 2, xml: top(30, 30, nx(B('ev_go'), B('light_all', F('C', 'blue')), B('move_drive', F('D', 'f') + F('S', '250'))))
      + top(30, 230, nx(B('ev_black'), B('move_stop'), B('light_all', F('C', 'red')), B('sound_sys', F('S', '5')), B('move_steps', F('D', 'b') + F('N', 1)),
        B('move_turn', F('D', 'r') + F('A', '90')), B('light_all', F('C', 'blue')), B('move_drive', F('D', 'f') + F('S', '250')))) },
    line: { name: '🛤️ Follow the black line', level: 2, xml: top(30, 30, nx(B('ev_go'), B('ctl_forever', st('DO', nx(
      B('ctl_ifelse', val('C', B('sense_black', F('W', 'right'))) + st('DO', nx(B('light_top', F('C', 'purple')), B('move_drive', F('D', 'cl') + F('S', '120'))))
        + st('ELSE', nx(B('light_top', F('C', 'yellow')), B('move_drive', F('D', 'cr') + F('S', '120')))))))))) },
    countdown: { name: '🔢 Count 5 stars', level: 2, xml: top(30, 30, nx(B('ev_go'), B('var_set', F('N', 0)), B('light_off'),
      B('loop_until', val('C', B('var_cmp', F('OP', 'eq') + F('N', 5))) + st('DO', nx(B('var_add', F('N', 1)), B('var_show'), B('sound_note', F('N', 'C') + F('L', '0.3')), B('ctl_wait', F('N', 1))))),
      B('light_rainbow', F('N', 2)), B('sound_sys', F('S', '6')), B('light_off'))) },
    explorer: { name: '🚧 Drive until something is in front', level: 2, xml: top(30, 30, nx(B('ev_go'), B('light_top', F('C', 'green')),
      B('loop_until', val('C', B('logic_or', val('A', B('sense_near', F('W', 'front'))) + val('B', B('sense_black', F('W', 'any'))))) + st('DO', B('move_drive', F('D', 'f') + F('S', '250')))),
      B('move_stop'), B('light_top', F('C', 'red')), B('sound_sys', F('S', '5')), B('move_turn', F('D', 'l') + F('A', '180')))) },
    buttons: { name: '🎹 Robot piano', level: 2, xml:
      top(30, 30, nx(B('ev_button', F('B', 'forward')), B('light_top', F('C', 'red')), B('sound_note', F('N', 'C'))))
      + top(30, 140, nx(B('ev_button', F('B', 'left')), B('light_top', F('C', 'yellow')), B('sound_note', F('N', 'E'))))
      + top(30, 250, nx(B('ev_button', F('B', 'right')), B('light_top', F('C', 'green')), B('sound_note', F('N', 'G'))))
      + top(30, 360, nx(B('ev_button', F('B', 'backward')), B('light_top', F('C', 'blue')), B('sound_note', F('N', 'C2'))))
      + top(30, 470, nx(B('ev_clap'), B('light_rainbow', F('N', 2)), B('sound_song', F('S', 'jingle')))) },
  };

  // ---------- runner ----------
  class Stop extends Error {}
  const sleepRaw = (ms) => new Promise((r) => setTimeout(r, ms));

  class Runner {
    constructor(getBot, ws, opts = {}) {
      this.getBot = getBot; this.ws = ws; this.opts = opts;
      this.running = false; this.active = new Map(); this.gen = 0;
    }
    get bot() { return this.getBot(); }
    trim(k) { return (this.opts.trim && this.opts.trim()[k]) || 1; }
    check(gen) { if (!this.running || gen !== this.gen) throw new Stop(); }
    async sleep(ms, gen) {
      const end = performance.now() + ms;
      while (performance.now() < end) { this.check(gen); await sleepRaw(Math.min(25, end - performance.now())); }
      this.check(gen);
    }
    start() {
      this.stop(true);
      this.running = true; const gen = ++this.gen;
      this.vars = { stars: 0 };
      if (this.bot.forget) this.bot.forget();
      const s = this.bot.sensors;
      this.seen = { tap: s.tapCount, clap: s.clapCount };
      this.prev = {};
      this.hats = this.ws.getTopBlocks(true).filter((b) => b.type.startsWith('ev_') && b.isEnabled());
      this.hats.filter((h) => h.type === 'ev_go').forEach((h) => this.spawn(h, gen));
      this.monitor = setInterval(() => this.checkEvents(gen), 40);
      this.onState && this.onState(true);
      this.maybeFinish(gen);
    }
    stop(quiet) {
      const was = this.running;
      this.running = false; this.gen++;
      clearInterval(this.monitor);
      this.ws.highlightBlock(null);
      this.active.clear();
      const b = this.bot;
      b.motors(0, 0);
      if (!quiet || was) { b.top(0, 0, 0); b.bottom(0, 0, 0); b.circle([0, 0, 0, 0, 0, 0, 0, 0]); }
      this.onState && this.onState(false);
    }
    spawn(hat, gen) {
      if (this.active.has(hat.id)) return;
      this.active.set(hat.id, true);
      this.runStack(hat.getNextBlock(), gen)
        .catch((e) => { if (!(e instanceof Stop)) console.error(e); })
        .finally(() => { if (gen === this.gen) { this.active.delete(hat.id); this.maybeFinish(gen); } });
    }
    maybeFinish(gen) {
      // Nothing left to run and nothing waiting for a sensor? Then we're done.
      if (gen !== this.gen || !this.running) return;
      const waiting = this.hats.some((h) => h.type !== 'ev_go');
      if (this.active.size === 0 && !waiting) {
        setTimeout(() => { if (gen === this.gen && this.active.size === 0) { this.bot.motors(0, 0); this.running = false; this.ws.highlightBlock(null); this.onState && this.onState(false); } }, 150);
      }
    }
    cond(name, now) { const was = this.prev[name]; this.prev[name] = now; return now && !was; }
    checkEvents(gen) {
      if (!this.running || gen !== this.gen) return;
      const s = this.bot.sensors;
      for (const h of this.hats) {
        let fire = false;
        switch (h.type) {
          case 'ev_button': { const k = h.getFieldValue('B'); fire = this.cond('b' + h.id, !!s.buttons[k]); break; }
          case 'ev_near': fire = this.cond('n' + h.id, near(s, h.getFieldValue('W'))); break;
          case 'ev_black': fire = this.cond('k' + h.id, black(s, 'any')); break;
          case 'ev_clap': fire = s.clapCount !== this.seen.clap; break;
          case 'ev_tap': fire = s.tapCount !== this.seen.tap; break;
        }
        if (fire) this.spawn(h, gen);
      }
      this.seen = { tap: s.tapCount, clap: s.clapCount };
    }
    async runStack(b, gen) {
      while (b) {
        this.check(gen);
        if (b.isEnabled()) await this.exec(b, gen);
        b = b.getNextBlock();
      }
    }
    glow(b, on) { try { this.ws.highlightBlock(b.id, on); } catch (e) {} }
    async exec(b, gen) {
      const bot = this.bot, f = (n) => b.getFieldValue(n);
      this.glow(b, true);
      try {
        switch (b.type) {
          case 'move_steps': {
            const dir = f('D') === 'f' ? 1 : -1, n = Number(f('N')) || 0;
            bot.motors(300 * dir, 300 * dir);
            await this.sleep(n * 833 * this.trim('step'), gen);
            bot.motors(0, 0); break;
          }
          case 'move_turn': {
            const dir = f('D') === 'l' ? 1 : -1, deg = Number(f('A'));
            bot.motors(-200 * dir, 200 * dir);
            await this.sleep(deg / 90 * 933 * this.trim('turn'), gen);
            bot.motors(0, 0); break;
          }
          case 'move_drive': {
            const s = Number(f('S')), d = f('D');
            const m = { f: [s, s], b: [-s, -s], cl: [s * 0.25, s], cr: [s, s * 0.25], sl: [-s, s], sr: [s, -s] }[d];
            bot.motors(m[0], m[1]); await this.sleep(30, gen); break;
          }
          case 'move_stop': bot.motors(0, 0); break;
          case 'light_top': bot.top(...COLOURS[f('C')]); break;
          case 'light_bottom': bot.bottom(...COLOURS[f('C')]); break;
          case 'light_all': { const c = COLOURS[f('C')]; bot.top(...c); bot.bottom(...c); bot.circle(Array(8).fill(c.some((x) => x) ? 24 : 0)); break; }
          case 'light_off': bot.top(0, 0, 0); bot.bottom(0, 0, 0); bot.circle([0, 0, 0, 0, 0, 0, 0, 0]); break;
          case 'light_rainbow': {
            const end = performance.now() + (Number(f('N')) || 0) * 1000;
            const seq = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'pink'];
            for (let i = 0; performance.now() < end; i++) {
              const c = COLOURS[seq[i % seq.length]]; bot.top(...c); bot.bottom(...c);
              await this.sleep(180, gen);
            }
            break;
          }
          case 'light_spin': {
            const end = performance.now() + (Number(f('N')) || 0) * 1000;
            for (let i = 0; performance.now() < end; i++) {
              const a = Array(8).fill(0); a[i % 8] = 32; a[(i + 7) % 8] = 12; bot.circle(a);
              await this.sleep(90, gen);
            }
            bot.circle([0, 0, 0, 0, 0, 0, 0, 0]); break;
          }
          case 'sound_sys': bot.systemSound(Number(f('S'))); await this.sleep(500, gen); break;
          case 'sound_note': {
            const len = Number(f('L'));
            bot.tone(NOTES[f('N')], Math.round(len * 60)); await this.sleep(len * 1000 + 60, gen); break;
          }
          case 'sound_song': {
            for (const tok of SONGS[f('S')].split(' ')) {
              const m = tok.match(/^([A-GR]2?)([\d.]+)$/); if (!m) continue;
              const dur = Number(m[2]) * 0.32;
              bot.tone(NOTES[m[1]], Math.max(1, Math.round(dur * 60 * 0.9)));
              await this.sleep(dur * 1000, gen);
            }
            break;
          }
          case 'ctl_wait': await this.sleep((Number(f('N')) || 0) * 1000, gen); break;
          case 'ctl_repeat': {
            const n = Math.round(Number(f('N')) || 0);
            for (let i = 0; i < n; i++) { this.glow(b, false); await this.runStack(b.getInputTargetBlock('DO'), gen); await this.sleep(1, gen); }
            break;
          }
          case 'ctl_forever':
            for (;;) { this.glow(b, false); await this.runStack(b.getInputTargetBlock('DO'), gen); await this.sleep(20, gen); }
          case 'ctl_if':
            if (this.evalCond(b.getInputTargetBlock('C'))) { this.glow(b, false); await this.runStack(b.getInputTargetBlock('DO'), gen); }
            break;
          case 'ctl_ifelse':
            this.glow(b, false);
            await this.runStack(b.getInputTargetBlock(this.evalCond(b.getInputTargetBlock('C')) ? 'DO' : 'ELSE'), gen);
            break;
          case 'ctl_until':
            while (!this.evalCond(b.getInputTargetBlock('C'))) await this.sleep(30, gen);
            break;
          case 'loop_until':
            while (!this.evalCond(b.getInputTargetBlock('C'))) { this.glow(b, false); await this.runStack(b.getInputTargetBlock('DO'), gen); await this.sleep(20, gen); }
            break;
          case 'loop_while':
            while (this.evalCond(b.getInputTargetBlock('C'))) { this.glow(b, false); await this.runStack(b.getInputTargetBlock('DO'), gen); await this.sleep(20, gen); }
            break;
          case 'var_set': this.vars.stars = Math.round(Number(f('N')) || 0); break;
          case 'var_add': this.vars.stars += Math.round(Number(f('N')) || 0); break;
          case 'var_show': { const n = Math.max(0, Math.min(8, this.vars.stars)); bot.circle(Array.from({ length: 8 }, (_, i) => (i < n ? 32 : 0))); await this.sleep(30, gen); break; }
        }
      } finally { this.glow(b, false); }
    }
    evalCond(c) {
      if (!c) return false;
      const s = this.bot.sensors, f = (n) => c.getFieldValue(n);
      switch (c.type) {
        case 'sense_near': return near(s, f('W'));
        case 'sense_black': return black(s, f('W'));
        case 'sense_button': return !!s.buttons[f('B')];
        case 'sense_coin': return Math.random() < 0.5;
        case 'logic_and': return this.evalCond(c.getInputTargetBlock('A')) && this.evalCond(c.getInputTargetBlock('B'));
        case 'logic_or': return this.evalCond(c.getInputTargetBlock('A')) || this.evalCond(c.getInputTargetBlock('B'));
        case 'logic_not': return !this.evalCond(c.getInputTargetBlock('A'));
        case 'var_cmp': { const n = Number(f('N')) || 0, v = (this.vars || {}).stars || 0; return { eq: v === n, gt: v > n, lt: v < n }[f('OP')]; }
      }
      return false;
    }
  }
  function near(s, w) {
    const p = s.prox || [], T = 1200;
    if (w === 'front') return [0, 1, 2, 3, 4].some((i) => p[i] > T);
    if (w === 'back') return (p[5] > T) || (p[6] > T);
    if (w === 'left') return p[0] > T || p[1] > T;
    if (w === 'right') return p[3] > T || p[4] > T;
    return false;
  }
  function black(s, w) {
    const g = s.ground || [999, 999], T = 400;
    if (w === 'left') return g[0] < T;
    if (w === 'right') return g[1] < T;
    return g[0] < T || g[1] < T;
  }

  global.KidBlocks = { register, toolbox, LEVELS, EXAMPLES, Runner, COLOURS, NOTES, near, black };
})(window);
