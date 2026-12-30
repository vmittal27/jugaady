import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClueStep, Phase } from "../../lib/protocol.ts";
import { soundFor } from "./sounds.ts";

const clue = (step: ClueStep, lockedOutTeamIds: number[] = [], clueId = 0): Phase => ({
  kind: "clue",
  clue: {
    clueId,
    category: "T",
    value: 100,
    text: "?",
    answer: null,
    media: null,
    answerHasMedia: false,
    playback: { playing: false, restarts: 0, error: null },
    lockedOutTeamIds,
    step,
    poll: null,
  },
});
const timer = { remainingMs: 5000, durationMs: 5000 };
const live: ClueStep = { kind: "live", attempt: 1, timer: null };
const answering: ClueStep = {
  kind: "answering",
  playerName: "A",
  teamId: 1,
  timer: null,
  timeUp: false,
};
const closed = (reason: "timeUp" | "skipped" | "correct"): ClueStep => ({
  kind: "closed",
  reason,
  teamId: null,
  revealed: false,
});

test("a winning buzz plays the buzz sound", () => {
  assert.equal(soundFor(clue(live), clue(answering)), "buzz");
  assert.equal(soundFor(clue(answering), clue(answering)), null);
});

test("both timers play the time's-up sound once", () => {
  const late: ClueStep = { ...answering, timeUp: true };
  assert.equal(soundFor(clue(live), clue({ ...live, timer })), null);
  assert.equal(soundFor(clue({ ...live, timer }), clue(closed("timeUp"))), "times-up");
  assert.equal(soundFor(clue({ ...answering, timer }), clue(late)), "times-up");
  assert.equal(soundFor(clue(late), clue(late)), null);
});

test("rulings, undo, skipping and changing clue are silent", () => {
  assert.equal(soundFor(clue(answering), clue(live, [1])), null);
  assert.equal(soundFor(clue(live, [1]), clue(answering)), null, "undoing a miss");
  assert.equal(soundFor(clue(answering), clue(closed("correct"))), null);
  assert.equal(soundFor(clue(live), clue(closed("skipped"))), null);
  assert.equal(soundFor(clue(live), clue(answering, [], 1)), null);
  assert.equal(soundFor({ kind: "board" }, clue(live)), null);
});
