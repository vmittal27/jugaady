import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Game, type Board } from "./game.ts";

const board: Board = JSON.parse(readFileSync(new URL("./board.json", import.meta.url), "utf8"));

function setUp({ teams = 2, players = 6 } = {}) {
  const clock = { now: 1000 };
  const game = new Game(board, () => clock.now);
  for (let i = 0; i < players; i++) game.join(`P${i}`);
  game.handle({
    type: "updateSettings",
    settings: { teamCount: teams, buzzSeconds: 5, answerSeconds: 5 },
  });
  game.handle({ type: "assignTeams" });
  game.handle({ type: "startGame" });
  const score = (teamId: number) => game.teams.find((t) => t.id === teamId)!.score;
  const member = (teamId: number) => game.players.find((p) => p.teamId === teamId)!.id;
  const buzz = (teamId: number) =>
    game.buzz(member(teamId), game.clue?.clueId ?? -1, game.clue?.attempt ?? -1);
  return { game, clock, score, member, buzz };
}

test("the board is 5 categories by 8 rows, $100 to $800", () => {
  assert.equal(board.categories.length, 5);
  assert.deepEqual(board.values, [100, 200, 300, 400, 500, 600, 700, 800]);
  for (const c of board.categories) assert.equal(c.clues.length, 8);
});

test("teams differ in size by at most one, and late joiners go to the smallest", () => {
  const { game } = setUp({ teams: 10, players: 47 });
  const sizes = () => game.teams.map((t) => game.players.filter((p) => p.teamId === t.id).length);
  assert.ok(Math.max(...sizes()) - Math.min(...sizes()) <= 1);
  for (let i = 0; i < 3; i++) game.join("Late");
  assert.deepEqual(sizes(), Array(10).fill(5));
});

test("buzzers are live as soon as the clue opens, with no countdown running", () => {
  const { game, clock, buzz } = setUp();
  game.handle({ type: "openClue", clueId: 0 });
  clock.now += 60_000;
  game.tick();
  assert.equal(game.clue?.step.kind, "live");
  assert.equal(buzz(1), true);
});

test("only the first buzz wins, and the answer timer waits for the host", () => {
  const { game, clock, buzz } = setUp();
  game.handle({
    type: "updateSettings",
    settings: { teamCount: 2, buzzSeconds: 5, answerSeconds: 8 },
  });
  game.handle({ type: "openClue", clueId: 0 });
  game.handle({ type: "startTimer" });
  assert.equal(buzz(2), true);
  assert.equal(buzz(1), false);
  clock.now += 60_000;
  game.tick();
  const waiting = game.clue!.step;
  assert.ok(waiting.kind === "answering" && waiting.teamId === 2);
  assert.ok(waiting.timer === null && !waiting.timeUp);
  game.handle({ type: "startTimer" });
  const running = game.clue!.step;
  assert.ok(running.kind === "answering" && running.timer?.durationMs === 8000);
});

test("correct adds the value and gives that team control", () => {
  const { game, score, buzz } = setUp();
  game.handle({ type: "openClue", clueId: 7 });
  buzz(2);
  game.handle({ type: "judge", correct: true });
  assert.equal(score(2), 800);
  assert.equal(game.controlTeamId, 2);
});

test("incorrect deducts, locks out the whole team, and reopens for the rest", () => {
  const { game, score, buzz, member } = setUp({ teams: 3 });
  game.handle({ type: "openClue", clueId: 1 });
  buzz(1);
  const stale = game.clue!.attempt;
  game.handle({ type: "judge", correct: false });
  assert.equal(score(1), -200);
  assert.equal(buzz(1), false);
  assert.equal(game.buzz(member(2), 1, stale), false, "a buzz from the last attempt is ignored");
  assert.equal(game.nextDeadline(), null, "the countdown waits for the host");
  assert.equal(buzz(2), true);
});

test("the clue closes when every team has missed", () => {
  const { game, buzz } = setUp();
  game.handle({ type: "openClue", clueId: 1 });
  for (const team of [1, 2]) {
    buzz(team);
    game.handle({ type: "judge", correct: false });
  }
  assert.ok(game.clue?.step.kind === "closed" && game.clue.step.reason === "allMissed");
});

test("buzzes at or after the buzz-in deadline are too late", () => {
  const { game, clock, buzz } = setUp();
  game.handle({ type: "openClue", clueId: 1 });
  game.handle({ type: "startTimer" });
  clock.now += 5000;
  assert.equal(buzz(1), false);
  assert.ok(game.clue?.step.kind === "closed" && game.clue.step.reason === "timeUp");
});

test("when answer time runs out, the host still rules", () => {
  const { game, clock, score, buzz } = setUp();
  game.handle({ type: "openClue", clueId: 1 });
  buzz(1);
  game.handle({ type: "startTimer" });
  clock.now += 5000;
  game.tick();
  assert.ok(game.clue?.step.kind === "answering" && game.clue.step.timeUp);
  game.handle({ type: "judge", correct: true });
  assert.equal(score(1), 200);
});

test("undo reverses a ruling but keeps score edits made since", () => {
  const { game, score, buzz } = setUp();
  const control = game.controlTeamId;
  game.handle({ type: "openClue", clueId: 1 });
  buzz(1);
  game.handle({ type: "judge", correct: true });
  game.handle({ type: "setScore", teamId: 2, score: 50 });
  game.handle({ type: "backToBoard" });
  game.handle({ type: "undoRuling" });
  assert.deepEqual([score(1), score(2), game.controlTeamId], [0, 50, control]);
  assert.equal(game.clue?.step.kind, "answering");
  assert.equal(game.played.size, 0);
});

test("the TV never gets the answer before the reveal", () => {
  const { game, buzz } = setUp();
  const answer = board.categories[2]!.clues[7]!.answer;
  const leaked = () => JSON.stringify(game.tvView()).includes(answer);
  game.handle({ type: "openClue", clueId: 23 });
  assert.equal(leaked(), false);
  buzz(1);
  assert.equal(leaked(), false);
  game.handle({ type: "judge", correct: false });
  assert.equal(leaked(), false);
  game.handle({ type: "skipClue" });
  assert.equal(leaked(), false);
  game.handle({ type: "revealAnswer" });
  assert.equal(leaked(), true);
});

test("a correct ruling reveals the answer by itself, and undo hides it again", () => {
  const { game, buzz } = setUp();
  const shown = () => {
    const { phase } = game.tvView();
    return phase.kind === "clue" ? phase.clue.answer : undefined;
  };
  game.handle({ type: "openClue", clueId: 23 });
  buzz(1);
  game.handle({ type: "judge", correct: true });
  assert.equal(shown(), board.categories[2]!.clues[7]!.answer);
  game.handle({ type: "undoRuling" });
  assert.equal(shown(), null);
});

test("a full game ends by itself, and ties share the win", () => {
  const { game } = setUp();
  for (let clueId = 0; clueId < 40; clueId++) {
    game.handle({ type: "openClue", clueId });
    game.handle({ type: "skipClue" });
    game.handle({ type: "backToBoard" });
  }
  const { phase } = game.tvView();
  assert.ok(phase.kind === "gameOver");
  assert.deepEqual(phase.winnerTeamIds, [1, 2]);
});

test("ending early picks the leader, even with negative scores", () => {
  const { game } = setUp();
  game.handle({ type: "setScore", teamId: 1, score: -300 });
  game.handle({ type: "setScore", teamId: 2, score: -100 });
  game.handle({ type: "endGame" });
  const { phase } = game.tvView();
  assert.ok(phase.kind === "gameOver");
  assert.deepEqual(phase.winnerTeamIds, [2]);
});

test("names are tidied, shortened and made unique", () => {
  const game = new Game(board);
  const name = (wanted: string) => game.join(wanted)?.name;
  assert.equal(name("  Sam   Lee "), "Sam Lee");
  assert.equal(name("sam lee"), "sam lee 2");
  assert.equal(name("   "), undefined);
  assert.equal(name("A name that is far too long"), "A name that is f");
  assert.equal(name("A name that is far too long"), "A name that is 2");
  game.rename(1, "SAM LEE");
  assert.equal(game.players[0]?.name, "SAM LEE", "your own name does not count as taken");
});

test("names are fixed once the game starts", () => {
  const { game } = setUp();
  game.rename(1, "New");
  assert.equal(game.players[0]?.name, "P0");
});

test("phones see which team is up, and only teams still in can buzz", () => {
  const { game, buzz } = setUp({ teams: 3 });
  const [winner, teammate] = game.players.filter((p) => p.teamId === 1);
  const other = game.players.find((p) => p.teamId === 2)!;
  const seen = () =>
    [winner!, teammate!, other].map((p) => {
      const { phase } = game.playerView(p.id);
      return phase.kind === "answering" ? phase.team.name : phase.kind;
    });
  assert.deepEqual(seen(), ["waiting", "waiting", "waiting"]);
  game.handle({ type: "openClue", clueId: 1 });
  assert.deepEqual(seen(), ["live", "live", "live"]);
  buzz(1);
  assert.deepEqual(seen(), ["Red", "Red", "Red"]);
  game.handle({ type: "judge", correct: false });
  assert.deepEqual(seen(), ["waiting", "waiting", "live"]);
  buzz(2);
  assert.deepEqual(seen(), ["Yellow", "Yellow", "Yellow"]);
  game.handle({ type: "judge", correct: true });
  assert.deepEqual(seen(), ["waiting", "waiting", "waiting"]);
});

test("a removed player is sent back to the join screen", () => {
  const { game } = setUp();
  assert.equal(game.playerView(1).me?.name, "P0");
  game.handle({ type: "removePlayer", playerId: 1 });
  assert.equal(game.playerView(1).me, null);
});

test("phones never get the clue or its answer", () => {
  const { game, buzz } = setUp();
  const { text, answer } = board.categories[2]!.clues[7]!;
  const check = () => {
    const sent = JSON.stringify(game.players.map((p) => game.playerView(p.id)));
    assert.ok(!sent.includes(answer) && !sent.includes(text));
  };
  game.handle({ type: "openClue", clueId: 23 });
  check();
  buzz(1);
  check();
  game.handle({ type: "judge", correct: true });
  check();
});
