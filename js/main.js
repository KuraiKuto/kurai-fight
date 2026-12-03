// Entry point: wires the DOM to the game and starts the loop.
(() => {
  const audio = new KF.Audio({ storage: safeStorage() });
  const body = document.body;
  const koScreen = new KF.KoScreen(document.getElementById('ko-screen'), () => {
    audio.play('uiSelect');
    game.rematch();
  });
  const game = new KF.Game(document.getElementById('game'), koScreen, { audio });
  game.touch = new KF.TouchPad(document.getElementById('touch'));
  game.display = new KF.Display(document.getElementById('stage'));

  // The footer shows the controls for the mode being played (or highlighted).
  const showControls = (mode) => {
    body.classList.toggle('mode-1', mode === 1);
    body.classList.toggle('mode-2', mode === 2);
  };
  let lastMode = 1; // the title screen starts on 1 PLAYER, then remembers the last choice
  let browsing = false; // true once the title is up, so the first highlight is silent
  const title = new KF.TitleScreen(document.getElementById('title-screen'), {
    onSelect: (mode) => {
      showControls(mode);
      if (browsing) audio.play('uiMove');
    },
    onChoose: (mode) => {
      lastMode = mode;
      showControls(mode);
      audio.play('uiSelect');
      toSelect();
    },
  });
  const toTitle = () => {
    pauseScreen.hide();
    select.hide();
    body.classList.remove('selecting');
    browsing = false;
    game.showTitle();
    title.show(lastMode);
    browsing = true;
  };
  document.getElementById('menu-btn').addEventListener('click', toTitle);

  // --- Choosing the fighters --------------------------------------------------

  // Who fought last time, P1's fighter then P2's; remembered between visits.
  const storage = safeStorage();
  let picks = KF.PLAYERS.map((p) => p.fighter);
  try {
    const saved = JSON.parse(storage?.getItem('kf.picks') || 'null');
    if (Array.isArray(saved) && saved.length === 2 && saved.every((name) => KF.FIGHTERS[name])) picks = saved;
  } catch { /* nothing usable saved */ }
  game.setFighters(picks);

  const select = new KF.SelectScreen(document.getElementById('select-screen'), {
    onMove: () => audio.play('uiMove'),
    onPreview: (chosen) => game.preview(chosen),
    onBack: () => {
      audio.play('uiMove');
      toTitle();
    },
    onDone: (chosen) => {
      picks = chosen;
      try { storage?.setItem('kf.picks', JSON.stringify(picks)); } catch { /* private mode: not remembered */ }
      audio.play('uiSelect');
      // Their drawings load behind the title screen and are nearly always in
      // by now; on a slow connection, wait for them here rather than start
      // the fight with stand-ins.
      const art = picks.map((name) => KF.views[KF.FIGHTERS[name].view]?.ready);
      let started = false;
      const start = () => {
        if (started || !select.visible) return; // or they went back meanwhile
        started = true;
        select.hide();
        body.classList.remove('selecting');
        nameSpecial();
        game.newMatch(lastMode, undefined, picks);
      };
      Promise.all(art).then(start);
      setTimeout(() => { if (!started) select.wait(); }, 150);
    },
  });
  // The stage tools make way for the cards; the stage shows who's being chosen.
  const toSelect = () => {
    title.hide();
    koScreen.hide();
    if (game.phase !== 'title') game.showTitle();
    body.classList.add('selecting');
    select.show(lastMode, picks);
  };
  document.getElementById('fighters-btn').addEventListener('click', () => {
    audio.play('uiSelect');
    toSelect();
  });
  // The phone's special button is named after P1's special.
  const nameSpecial = () => {
    const special = KF.MOVES[KF.FIGHTERS[picks[0]].special];
    document.getElementById('touch-special').textContent = special?.label || 'Special';
  };

  // --- Pause ----------------------------------------------------------------

  const pauseScreen = new KF.PauseScreen(document.getElementById('pause-screen'), {
    onResume: () => resume(),
    onRestart: () => {
      pauseScreen.hide();
      game.restart();
    },
    onSound: () => toggleSound(),
    onQuit: toTitle,
  });
  const pause = () => {
    if (game.pause()) pauseScreen.show();
  };
  const resume = () => {
    pauseScreen.hide();
    game.resume();
  };
  document.getElementById('pause-btn').addEventListener('click', pause);
  // Looking away pauses the round: switching tabs or apps, a call coming in.
  window.addEventListener('blur', pause);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
  });

  // The pause button and the phone's buttons only show during a round.
  game.onChange = () => {
    const inRound = ['intro', 'fight', 'ko'].includes(game.phase);
    body.classList.toggle('in-round', inRound);
    body.classList.toggle('playing', inRound && !game.paused);
    body.classList.toggle('results', game.phase === 'over');
  };

  // --- Sound ----------------------------------------------------------------

  const soundButton = document.getElementById('sound-btn');
  const showSound = () => {
    soundButton.classList.toggle('off', audio.muted);
    soundButton.setAttribute('aria-pressed', String(!audio.muted));
    pauseScreen.setMuted(audio.muted);
  };
  const toggleSound = () => {
    audio.toggleMute();
    audio.play('uiMove');
    showSound();
  };
  soundButton.addEventListener('click', toggleSound);
  showSound();
  // Browsers only let a page make sound after the player has touched it.
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
    window.addEventListener(type, () => audio.unlock(), { capture: true, passive: true });
  }

  // --- Keys -----------------------------------------------------------------

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // P and M go by the letter printed on the key, not its position: they
    // stand for "pause" and "mute", wherever the layout puts them.
    const letter = (e.key || '').toLowerCase();
    // One press, one action. A key held down repeats, and each repeat would
    // otherwise undo the last: pause then resume, sound off then on.
    const once = !e.repeat;
    const pauseKey = e.code === 'Escape' || letter === 'p';
    // A key press means there's a keyboard: put the on-screen buttons away.
    if (game.keyboard.gameKeys.has(e.code)) body.classList.remove('touch');

    if (pauseScreen.visible) {
      if (pauseKey) {
        if (once) resume();
      } else if (KF.arrowFocus(e, pauseScreen.root)) audio.play('uiMove');
    } else if (koScreen.visible) {
      // Enter rematches, unless it's being pressed on one of the other buttons.
      if (e.code === 'Enter' && !['menu-btn', 'fighters-btn'].includes(document.activeElement?.id)) {
        e.preventDefault(); // also while held, or the repeat would click the focused button
        if (once) {
          audio.play('uiSelect');
          game.rematch();
        }
      } else if (once && e.code === 'Escape') toTitle();
      else if (KF.arrowFocus(e, koScreen.root)) audio.play('uiMove');
    } else if (pauseKey && once) {
      pause(); // does nothing on the title screen
    }
    if (once && letter === 'm') toggleSound();
    if (once && e.code === 'Backquote') game.debug = !game.debug;
  });

  // --- Touch ----------------------------------------------------------------

  // Phones get the on-screen buttons from the start; any other device gets
  // them the first time its screen is touched.
  const touchFirst = window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;
  body.classList.toggle('touch', !!touchFirst);
  window.addEventListener('touchstart', () => body.classList.add('touch'), { passive: true });
  nameSpecial();
  // Keep the page still under the thumbs: no pinch zoom, no double-tap zoom.
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());

  relabelKeys();

  KF.game = game; // handy for poking at state from the dev console
  KF.audio = audio;
  // Start once the arena and each fighter's standing drawing have loaded (or
  // failed, and fell back). The rest of the drawings carry on arriving behind
  // the title screen; a match waits for its two fighters' (see onDone above).
  const views = Object.values(KF.views).map((view) => view.essential || view.ready);
  Promise.all([...views, game.renderer.ready]).then(() => {
    toTitle();
    game.start();
  });

  // Controls are bound to physical key positions. Where the browser can tell
  // us the layout (Chrome, Edge), show the letters actually printed on those
  // keys, and drop the AZERTY note since the labels are already right.
  function relabelKeys() {
    if (!navigator.keyboard?.getLayoutMap) return;
    navigator.keyboard.getLayoutMap().then((layout) => {
      for (const kbd of document.querySelectorAll('kbd[data-code]')) {
        const key = layout.get(kbd.dataset.code);
        if (key) kbd.textContent = key.toUpperCase();
      }
      document.querySelector('.layout-note').hidden = true;
    }).catch(() => {}); // not allowed here: the footer's AZERTY note stays
  }

  // localStorage throws in some private modes and on some file:// pages.
  function safeStorage() {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }
})();
