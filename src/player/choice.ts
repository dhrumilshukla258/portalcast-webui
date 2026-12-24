// Which of the two players this device uses. The one place that decides: `?player=new` or `?player=old` in the
// address chooses and is remembered on the device; without a choice it is the old one.
export type PlayerChoice = 'old' | 'new';

const KEY = 'player';
const DEFAULT: PlayerChoice = 'old';
const isChoice = (value: unknown): value is PlayerChoice => value === 'old' || value === 'new';

export function playerChoice(): PlayerChoice {
  try {
    const asked = new URLSearchParams(window.location.search).get('player');
    if (isChoice(asked)) {
      localStorage.setItem(KEY, asked);
      return asked;
    }
    const saved = localStorage.getItem(KEY);
    return isChoice(saved) ? saved : DEFAULT;
  } catch {
    return DEFAULT; // no storage (private mode)
  }
}
