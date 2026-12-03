// HTML overlay shown when a match ends, with the rematch button.
KF.KoScreen = class KoScreen {
  constructor(root, onRematch) {
    this.root = root;
    this.title = root.querySelector('#ko-title');
    this.winner = root.querySelector('#ko-winner');
    this.score = root.querySelector('#ko-score');
    this.series = root.querySelector('#ko-series'); // optional line: matches won so far
    this.button = root.querySelector('#rematch-btn');
    this.button.addEventListener('click', onRematch);
  }

  get visible() {
    return !this.root.classList.contains('hidden');
  }

  // `result` is how the last round ended, with the match winner as `winner`.
  // `wins` is the score to show: rounds won in this match. `mode` 1 means P1
  // played the computer, so a P1 win reads "YOU WIN!". `matches`, if given,
  // is matches won since the title screen; it's shown from the second match on.
  show(result, fighters, wins, mode = 2, matches = null) {
    const [a, b] = fighters.map((f) => f.def.name);
    this.title.textContent = result.reason === 'TIME' ? 'TIME UP' : result.double ? 'DOUBLE K.O.' : 'K.O.';
    if (result.winner === null) this.winner.textContent = 'DRAW';
    else if (mode === 1 && result.winner === 0) this.winner.textContent = 'YOU WIN!';
    else this.winner.textContent = `${fighters[result.winner].def.name} WINS`;
    this.score.textContent = `${a} ${wins[0]} – ${wins[1]} ${b}`;
    if (this.series) {
      const played = matches && matches[0] + matches[1] > 1;
      this.series.textContent = played ? `Matches ${matches[0]} – ${matches[1]}` : '';
    }
    this.root.classList.remove('hidden');
    this.button.focus({ preventScroll: true });
  }

  hide() {
    this.root.classList.add('hidden');
    this.button.blur();
  }
};
