// HTML overlay with the logo and the 1 PLAYER / 2 PLAYERS choice.
// ↑/↓ (or W/S) move between the buttons, Enter or Space picks one, and so
// does a click. 1 and 2 pick a mode directly.
KF.TitleScreen = class TitleScreen {
  // onChoose(mode): a mode was picked. onSelect(mode): the highlight moved
  // (main.js uses it to show that mode's controls in the footer).
  constructor(root, { onChoose, onSelect }) {
    this.root = root;
    this.buttons = [...root.querySelectorAll('button[data-mode]')];
    this.onChoose = onChoose;
    this.onSelect = onSelect;
    this.selected = 0;

    this.buttons.forEach((button, i) => {
      button.addEventListener('click', () => this.choose(i));
      button.addEventListener('focus', () => this.select(i));
      button.addEventListener('mouseenter', () => button.focus({ preventScroll: true }));
    });
    window.addEventListener('keydown', (e) => this.onKeyDown(e));

    // If the logo can't load, show the game's name as text instead.
    const logo = root.querySelector('#logo');
    logo.addEventListener('error', () => logo.replaceWith(Object.assign(document.createElement('h1'), {
      className: 'logo-text', textContent: logo.alt,
    })));
  }

  get visible() {
    return !this.root.classList.contains('hidden');
  }

  show(mode = 1) {
    this.root.classList.remove('hidden');
    this.focus(this.buttons.findIndex((b) => Number(b.dataset.mode) === mode));
  }

  hide() {
    this.root.classList.add('hidden');
    document.activeElement?.blur();
  }

  focus(i) {
    this.buttons[Math.max(0, i)].focus({ preventScroll: true });
  }

  select(i) {
    this.selected = i;
    this.onSelect(Number(this.buttons[i].dataset.mode));
  }

  choose(i) {
    if (this.visible) this.onChoose(Number(this.buttons[i].dataset.mode));
  }

  onKeyDown(e) {
    if (!this.visible || e.metaKey || e.ctrlKey || e.altKey) return;
    const n = this.buttons.length;
    if (['ArrowUp', 'KeyW', 'ArrowLeft', 'KeyA'].includes(e.code)) this.focus((this.selected + n - 1) % n);
    else if (['ArrowDown', 'KeyS', 'ArrowRight', 'KeyD'].includes(e.code)) this.focus((this.selected + 1) % n);
    else if (e.code === 'Digit1' || e.code === 'Numpad1') this.choose(0);
    else if (e.code === 'Digit2' || e.code === 'Numpad2') this.choose(1);
    // A focused button handles Enter and Space itself; this covers focus
    // having wandered off (a click on the page background, say).
    else if ((e.code === 'Enter' || e.code === 'Space') && !this.buttons.includes(document.activeElement)) {
      e.preventDefault();
      this.choose(this.selected);
    }
  }
};
