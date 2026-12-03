// Entry point: wires the DOM to the game and starts the loop.
(() => {
  const koScreen = new KF.KoScreen(document.getElementById('ko-screen'), () => game.rematch());
  const game = new KF.Game(document.getElementById('game'), koScreen);

  // The footer shows the controls for the mode being played (or highlighted).
  const showControls = (mode) => {
    document.body.classList.toggle('mode-1', mode === 1);
    document.body.classList.toggle('mode-2', mode === 2);
  };
  let lastMode = 1; // the title screen starts on 1 PLAYER, then remembers the last choice
  const title = new KF.TitleScreen(document.getElementById('title-screen'), {
    onSelect: showControls,
    onChoose: (mode) => {
      lastMode = mode;
      title.hide();
      showControls(mode);
      game.newMatch(mode);
    },
  });
  const toTitle = () => {
    game.showTitle();
    title.show(lastMode);
  };
  document.getElementById('menu-btn').addEventListener('click', toTitle);

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Enter') game.rematch(); // no-op unless the results screen is up
    if (e.code === 'Escape' && game.phase !== 'title') toTitle();
    if (e.code === 'Backquote') game.debug = !game.debug;
  });

  relabelKeys();

  KF.game = game; // handy for poking at state from the dev console
  // Start once the arena and sprites have loaded (or failed, and fell back).
  const views = Object.values(KF.views).map((view) => view.ready);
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
})();
