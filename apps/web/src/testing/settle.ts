// Waits for a page under test to come to rest: answers that are ready have arrived and are drawn. A fixed
// wait is too short on a busy computer; this one ends once the page has stopped changing.
import { act } from '@testing-library/react';

const TURN_MS = 15;
/** Three quiet turns in a row; a page that never rests is a failure of its own, so there is an end. */
const QUIET_TURNS = 3;
const MAX_TURNS = 200;

export async function settle(): Promise<void> {
  let before = '';
  let quiet = 0;
  for (let turn = 0; quiet < QUIET_TURNS; turn += 1) {
    if (turn === MAX_TURNS) throw new Error('The page never came to rest');
    await act(() => new Promise((resolve) => setTimeout(resolve, TURN_MS)));
    const now = document.body.innerHTML;
    quiet = now === before ? quiet + 1 : 0;
    before = now;
  }
}
