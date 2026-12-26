import assert from "node:assert/strict";
import { test } from "node:test";
import { Game } from "../../../mock/game.ts";
import type { HostCommand } from "../../lib/protocol.ts";
import { soundFor } from "./sounds.ts";

function setUp() {
  const clock = { now: 0 };
  const board = { values: [100], categories: [{ title: "T", clues: [{ text: "?", answer: "!" }] }] };
  const game = new Game(board, () => clock.now);
  for (const name of ["A", "B"]) game.join(name);
  const heard = (change: () => void) => {
    const before = game.tvView().phase;
    change();
    return soundFor(before, game.tvView().phase);
  };
  const run = (command: HostCommand) => heard(() => game.handle(command));
  const buzz = (teamId: number) =>
    heard(() => {
      game.buzz(game.players.find((p) => p.teamId === teamId)!.id, 0, game.clue!.attempt);
    });
  const wait = (ms: number) =>
    heard(() => {
      clock.now += ms;
      game.tick();
    });
  run({ type: "updateSettings", settings: { teamCount: 2, buzzSeconds: 5, answerSeconds: 5 } });
  run({ type: "assignTeams" });
  run({ type: "startGame" });
  assert.equal(run({ type: "openClue", clueId: 0 }), null);
  return { run, buzz, wait };
}

test("a winning buzz plays the buzz sound, and a losing one is silent", () => {
  const { buzz } = setUp();
  assert.equal(buzz(1), "buzz");
  assert.equal(buzz(2), null);
});

test("both timers play the time's-up sound once", () => {
  const { run, buzz, wait } = setUp();
  buzz(1);
  assert.equal(run({ type: "startTimer" }), null);
  assert.equal(wait(5000), "times-up");
  assert.equal(wait(5000), null);
  assert.equal(run({ type: "judge", correct: false }), null);
  assert.equal(run({ type: "startTimer" }), null);
  assert.equal(wait(5000), "times-up");
});

test("rulings, undo and skipping are silent", () => {
  const { run, buzz } = setUp();
  buzz(1);
  assert.equal(run({ type: "judge", correct: false }), null);
  assert.equal(run({ type: "undoRuling" }), null);
  assert.equal(run({ type: "judge", correct: false }), null);
  assert.equal(run({ type: "skipClue" }), null);
});
