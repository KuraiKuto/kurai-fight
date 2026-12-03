// HTML overlay shown while the game is paused: resume, restart the match,
// sound on/off, back to the title screen.
KF.PauseScreen = class PauseScreen {
  // handlers: { onResume, onRestart, onSound, onQuit }
  constructor(root, handlers) {
    this.root = root;
    this.resume = root.querySelector('#resume-btn');
    this.sound = root.querySelector('#pause-sound-btn');
    this.resume.addEventListener('click', handlers.onResume);
    root.querySelector('#restart-btn').addEventListener('click', handlers.onRestart);
    this.sound.addEventListener('click', handlers.onSound);
    root.querySelector('#quit-btn').addEventListener('click', handlers.onQuit);
  }

  get visible() {
    return !this.root.classList.contains('hidden');
  }

  show() {
    this.root.classList.remove('hidden');
    this.resume.focus({ preventScroll: true });
  }

  hide() {
    this.root.classList.add('hidden');
    this.root.querySelector(':focus')?.blur();
  }

  setMuted(muted) {
    this.sound.textContent = `Sound: ${muted ? 'off' : 'on'}`;
  }
};

// Arrow keys move the focus between an overlay's buttons (results, pause),
// as they do on the title screen. Returns true if it moved.
KF.arrowFocus = (e, root) => {
  const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.code];
  if (!step) return false;
  const buttons = [...root.querySelectorAll('button')];
  const at = buttons.indexOf(document.activeElement);
  buttons[(at + step + buttons.length) % buttons.length].focus({ preventScroll: true });
  e.preventDefault();
  return true;
};
