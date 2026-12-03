// HTML overlay to choose who fights: first your fighter, then your opponent
// (in 2 PLAYERS, player one's and then player two's). One card per fighter in
// KF.FIGHTERS. ←/→ (or A/D) move between the cards, Enter, Space or a punch
// key picks one, and so does a click or a tap. Esc (or the Back button) steps
// back: from the second choice to the first, from the first to the title.
// The same fighter may be chosen twice.
KF.SelectScreen = class SelectScreen {
  // onPreview(picks): the highlight moved, show these two on the stage.
  // onDone(picks): both are chosen. onBack(): back to the title screen.
  // onMove(): the highlight moved by hand (main.js plays a blip).
  constructor(root, { onPreview, onDone, onBack, onMove }) {
    this.root = root;
    this.heading = root.querySelector('#select-title');
    this.handlers = { onPreview, onDone, onBack, onMove };
    this.names = Object.keys(KF.FIGHTERS);
    this.mode = 1;
    this.step = 0;            // 0: the first choice, 1: the second
    this.picks = [this.names[0], this.names[0]];
    this.selected = 0;
    this.waiting = false;
    this.since = 0;

    const roster = root.querySelector('#roster');
    this.cards = this.names.map((name, i) => {
      const card = SelectScreen.card(name, KF.FIGHTERS[name]);
      roster.appendChild(card);
      card.addEventListener('click', () => this.choose(i));
      card.addEventListener('focus', () => this.select(i));
      card.addEventListener('mouseenter', () => card.focus({ preventScroll: true }));
      return card;
    });
    root.querySelector('#select-back').addEventListener('click', () => this.back());
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
  }

  // A card: the fighter's face (a window on its idle drawing), name and style,
  // and the tags that say who has picked it.
  static card(name, def) {
    const el = (tag, className, text) => {
      const node = document.createElement(tag);
      node.className = className;
      if (text) node.textContent = text;
      return node;
    };
    const card = el('button', 'card');
    card.type = 'button';
    card.dataset.fighter = name;
    const face = el('span', 'face');
    // `portrait` is a square of the 512 px drawing, [left, top, side], holding
    // the whole head. The drawing is sized so that square is exactly as tall
    // as the frame and centered in it: whatever shape the frame takes on a
    // given screen, the head is all there, with more of the drawing either side.
    const [x, y, side] = def.portrait || [128, 64, 256];
    const art = el('span', 'art');
    art.style.backgroundImage = `url("assets/sprites/${def.view}/idle.png")`;
    art.style.height = `${(512 / side) * 100}%`;
    art.style.transform = `translate(${-((x + side / 2) / 512) * 100}%, ${-((y + side / 2) / 512) * 100}%)`;
    face.append(art);
    const tags = el('span', 'tags');
    tags.append(el('span', 'tag one'), el('span', 'tag two'));
    card.append(face, el('span', 'name', def.name), el('span', 'style', def.style || ''), tags);
    return card;
  }

  get visible() {
    return !this.root.classList.contains('hidden');
  }

  // `picks`: the two fighters to start on (the last match's).
  show(mode, picks) {
    this.mode = mode;
    this.picks = picks.map((name) => (this.names.includes(name) ? name : this.names[0]));
    this.waiting = false;
    // The key press that opened this screen is still on its way round the
    // page's listeners; it mustn't also choose a fighter here.
    this.since = typeof performance === 'undefined' ? 0 : performance.now();
    this.root.classList.remove('hidden');
    this.begin(0);
  }

  hide() {
    this.root.classList.add('hidden');
    this.root.querySelector(':focus')?.blur();
  }

  // Both are chosen but their drawings are still arriving.
  wait() {
    this.waiting = true;
    this.heading.textContent = 'Loading…';
  }

  begin(step) {
    this.step = step;
    const who = this.mode === 1 ? ['Choose your fighter', 'Choose your opponent'] : ['Player 1: choose your fighter', 'Player 2: choose your fighter'];
    this.heading.textContent = who[step];
    this.root.classList.toggle('second', step === 1);
    this.focus(this.names.indexOf(this.picks[step]));
    this.mark();
  }

  focus(i) {
    this.selected = i; // also when focus() itself is refused (a hidden page, say)
    this.cards[i].focus({ preventScroll: true });
  }

  // The highlight is on card `i`: it becomes this step's fighter for now.
  select(i) {
    if (this.waiting) return;
    const moved = this.picks[this.step] !== this.names[i];
    this.selected = i;
    this.picks[this.step] = this.names[i];
    this.mark();
    this.handlers.onPreview([...this.picks]);
    if (moved) this.handlers.onMove?.();
  }

  choose(i) {
    if (!this.visible || this.waiting) return;
    this.select(i);
    if (this.step === 0) this.begin(1);
    else this.handlers.onDone([...this.picks]);
  }

  back() {
    if (!this.visible || this.waiting) return;
    if (this.step === 1) this.begin(0);
    else this.handlers.onBack();
  }

  // Tag the cards: who has picked which (the second only once it's their turn).
  mark() {
    const [one, two] = this.mode === 1 ? ['You', 'CPU'] : ['P1', 'P2'];
    this.cards.forEach((card, i) => {
      const first = this.names[i] === this.picks[0];
      const second = this.step === 1 && this.names[i] === this.picks[1];
      card.classList.toggle('picked-one', first);
      card.classList.toggle('picked-two', second);
      card.querySelector('.tag.one').textContent = first ? one : '';
      card.querySelector('.tag.two').textContent = second ? two : '';
    });
  }

  onKeyDown(e) {
    if (!this.visible || e.metaKey || e.ctrlKey || e.altKey || e.timeStamp <= this.since) return;
    const n = this.cards.length;
    const confirm = ['Enter', 'Space', 'NumpadEnter', 'KeyF', 'KeyK'].includes(e.code);
    if (e.repeat) {
      // A key still held from the screen before mustn't choose here too.
      if (confirm) e.preventDefault();
      return;
    }
    if (['ArrowLeft', 'KeyA', 'ArrowUp', 'KeyW'].includes(e.code)) this.focus((this.selected + n - 1) % n);
    else if (['ArrowRight', 'KeyD', 'ArrowDown', 'KeyS'].includes(e.code)) this.focus((this.selected + 1) % n);
    else if (e.code === 'Escape' || e.code === 'Backspace') {
      e.preventDefault();
      this.back();
    } else if (confirm) {
      // A focused card would take Enter and Space itself; choosing here covers
      // the punch keys, and focus having wandered off.
      e.preventDefault();
      this.choose(this.selected);
    }
  }
};
