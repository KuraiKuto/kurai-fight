// HTML overlay shown when a round ends, with the rematch button.
KF.KoScreen = class KoScreen {
  constructor(root, onRematch) {
    this.root = root;
    this.title = root.querySelector('#ko-title');
    this.winner = root.querySelector('#ko-winner');
    this.score = root.querySelector('#ko-score');
    this.button = root.querySelector('#rematch-btn');
    this.button.addEventListener('click', onRematch);
  }

  // `mode` 1 means P1 played the computer, so a P1 win reads "YOU WIN!".
  show(result, fighters, wins, mode = 2) {
    const [a, b] = fighters.map((f) => f.def.name);
    this.title.textContent = result.reason === 'TIME' ? 'TIME UP' : result.double ? 'DOUBLE K.O.' : 'K.O.';
    if (result.winner === null) this.winner.textContent = 'DRAW';
    else if (mode === 1 && result.winner === 0) this.winner.textContent = 'YOU WIN!';
    else this.winner.textContent = `${fighters[result.winner].def.name} WINS`;
    this.score.textContent = `${a} ${wins[0]} – ${wins[1]} ${b}`;
    this.root.classList.remove('hidden');
    this.button.focus({ preventScroll: true });
  }

  hide() {
    this.root.classList.add('hidden');
    this.button.blur();
  }
};
