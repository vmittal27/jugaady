// The game rules, with no networking. This stands in for the Rust rules library
// and is the reference for it: game.test.ts describes the expected behavior.

import { MAX_NAME_LENGTH } from "../src/lib/protocol.ts";
import type {
  ClosedReason,
  GameView,
  HostCommand,
  HostView,
  Media,
  Phase,
  Player,
  PlayerPhase,
  PlayerView,
  Settings,
  Team,
  Timer,
} from "../src/lib/protocol.ts";

export type Board = {
  values: number[];
  categories: {
    title: string;
    clues: { text: string; answer: string; media?: Media }[];
  }[];
};

const TEAM_STYLES = [
  ["Red", "#e5383b"],
  ["Yellow", "#ffd23f"],
  ["Green", "#2fbf71"],
  ["Orange", "#ff8c2b"],
  ["Purple", "#a26bf0"],
  ["Pink", "#ff74b1"],
  ["Teal", "#25c9c9"],
  ["Silver", "#c3cad6"],
  ["Lime", "#b5e550"],
  ["Brown", "#b07a4b"],
] as const;

type Deadline = { at: number; durationMs: number };

type Step =
  | { kind: "live"; timer: Deadline | null }
  | {
      kind: "answering";
      playerName: string;
      teamId: number;
      timer: Deadline | null;
      timeUp: boolean;
    }
  | { kind: "closed"; reason: ClosedReason; teamId: number | null; revealed: boolean };

type OpenClue = {
  clueId: number;
  attempt: number;
  lockedOut: number[];
  playing: boolean;
  restarts: number;
  mediaError: string | null;
  step: Step;
};

type Undo = {
  teamId: number;
  delta: number;
  controlTeamId: number | null;
  clue: OpenClue;
};

const clamp = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(n)));

export class Game {
  board: Board;
  now: () => number;
  random: () => number;

  settings: Settings = { teamCount: 4, buzzSeconds: 5, answerSeconds: 5 };
  players: Player[] = [];
  teams: Team[] = [];
  controlTeamId: number | null = null;
  stage: "lobby" | "playing" | "gameOver" = "lobby";
  clue: OpenClue | null = null;
  played = new Set<number>();
  undo: Undo | null = null;
  nextPlayerId = 1;

  constructor(board: Board, now: () => number = Date.now, random: () => number = Math.random) {
    this.board = board;
    this.now = now;
    this.random = random;
  }

  // Clue IDs count down each category in turn: category 0 is 0-7, category 1 is 8-15...
  private lookUp(clueId: number) {
    const rows = this.board.values.length;
    const category = this.board.categories[Math.floor(clueId / rows)];
    const clue = category?.clues[clueId % rows];
    const value = this.board.values[clueId % rows];
    return category && clue && value !== undefined ? { category, clue, value } : null;
  }

  private get clueCount() {
    return this.board.categories.length * this.board.values.length;
  }

  private team(id: number) {
    return this.teams.find((t) => t.id === id);
  }

  private teamSize(id: number) {
    return this.players.filter((p) => p.teamId === id).length;
  }

  private smallestTeamId() {
    const sizes = this.teams.map((t) => ({ id: t.id, size: this.teamSize(t.id) }));
    return sizes.sort((a, b) => a.size - b.size)[0]?.id ?? null;
  }

  /** Returns null if the name is blank. Two people called Sam become "Sam" and "Sam 2". */
  join(name: string): Player | null {
    const free = this.freeName(name);
    if (!free) return null;
    const player = { id: this.nextPlayerId++, name: free, teamId: this.smallestTeamId() };
    this.players.push(player);
    return player;
  }

  /** Names are fixed once the game starts, so the host and TV stay in step. */
  rename(playerId: number, name: string) {
    const player = this.players.find((p) => p.id === playerId);
    const free = this.stage === "lobby" && this.freeName(name, playerId);
    if (player && free) player.name = free;
  }

  private freeName(wanted: string, exceptId?: number): string | null {
    const tidy = (s: string, max: number) => [...s].slice(0, max).join("").trim();
    const base = tidy(wanted.replace(/\s+/g, " ").trim(), MAX_NAME_LENGTH);
    if (!base) return null;
    const taken = new Set(
      this.players.filter((p) => p.id !== exceptId).map((p) => p.name.toLowerCase()),
    );
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) {
      const suffix = ` ${n}`;
      name = tidy(base, MAX_NAME_LENGTH - suffix.length) + suffix;
    }
    return name;
  }

  /** Returns true if this buzz won. The first valid one always does. */
  buzz(playerId: number, clueId: number, attempt: number): boolean {
    this.tick();
    const player = this.players.find((p) => p.id === playerId);
    const clue = this.clue;
    if (!player || player.teamId === null || !clue || clue.step.kind !== "live") return false;
    if (clue.clueId !== clueId || clue.attempt !== attempt) return false;
    if (clue.lockedOut.includes(player.teamId)) return false;
    clue.step = {
      kind: "answering",
      playerName: player.name,
      teamId: player.teamId,
      timer: null, // the host starts it
      timeUp: false,
    };
    clue.playing = false; // so the room can hear the answer
    return true;
  }

  private deadline(seconds: number): Deadline {
    return { at: this.now() + seconds * 1000, durationMs: seconds * 1000 };
  }

  /** When `tick` next has something to do, or null. */
  nextDeadline(): number | null {
    const step = this.clue?.step;
    return step && step.kind !== "closed" ? (step.timer?.at ?? null) : null;
  }

  /** Applies any timer that has run out. */
  tick() {
    const at = this.nextDeadline();
    if (at === null || this.now() < at || !this.clue) return;
    const { step } = this.clue;
    if (step.kind === "live") this.close("timeUp", null);
    if (step.kind === "answering") this.clue.step = { ...step, timer: null, timeUp: true };
  }

  private close(reason: ClosedReason, teamId: number | null) {
    if (!this.clue) return;
    // A correct answer has just been said out loud, so show it straight away.
    this.clue.step = { kind: "closed", reason, teamId, revealed: reason === "correct" };
    this.clue.playing = false;
  }

  /** The clip finished, or failed if there is an error message. */
  mediaStopped(clueId: number, error: string | null) {
    if (this.clue?.clueId !== clueId) return;
    this.clue.mediaError = error;
    this.clue.playing = false;
  }

  /** Commands that make no sense right now are ignored. */
  handle(cmd: HostCommand) {
    this.tick();
    const clue = this.clue;
    switch (cmd.type) {
      case "updateSettings":
        this.settings = {
          teamCount: clamp(cmd.settings.teamCount, 2, 10),
          buzzSeconds: clamp(cmd.settings.buzzSeconds, 1, 10),
          answerSeconds: clamp(cmd.settings.answerSeconds, 1, 10),
        };
        return;

      case "assignTeams": {
        if (this.stage !== "lobby" || this.players.length < this.settings.teamCount) return;
        this.teams = TEAM_STYLES.slice(0, this.settings.teamCount).map(([name, color], i) => ({
          id: i + 1,
          name,
          color,
          score: 0,
        }));
        const order = [...this.players];
        for (let i = order.length - 1; i > 0; i--) {
          const j = Math.floor(this.random() * (i + 1));
          [order[i], order[j]] = [order[j]!, order[i]!];
        }
        order.forEach((p, i) => (p.teamId = (i % this.teams.length) + 1));
        return;
      }

      case "movePlayer": {
        const player = this.players.find((p) => p.id === cmd.playerId);
        if (player && this.team(cmd.teamId)) player.teamId = cmd.teamId;
        return;
      }

      case "removePlayer":
        this.players = this.players.filter((p) => p.id !== cmd.playerId);
        return;

      case "startGame":
        if (this.stage !== "lobby" || this.teams.length === 0) return;
        this.stage = "playing";
        this.controlTeamId = this.teams[Math.floor(this.random() * this.teams.length)]!.id;
        return;

      case "openClue":
        if (this.stage !== "playing" || clue) return;
        if (!this.lookUp(cmd.clueId) || this.played.has(cmd.clueId)) return;
        this.undo = null;
        this.clue = {
          clueId: cmd.clueId,
          attempt: 1,
          lockedOut: [],
          playing: false,
          restarts: 0,
          mediaError: null,
          step: { kind: "live", timer: null },
        };
        return;

      case "startTimer":
        // One button for both: time to buzz in, or time to answer.
        if (!clue || clue.step.kind === "closed" || clue.step.timer) return;
        if (clue.step.kind === "live") {
          clue.step.timer = this.deadline(this.settings.buzzSeconds);
        } else {
          clue.step.timer = this.deadline(this.settings.answerSeconds);
          clue.step.timeUp = false;
        }
        return;

      case "judge": {
        if (clue?.step.kind !== "answering") return;
        const team = this.team(clue.step.teamId);
        const value = this.lookUp(clue.clueId)?.value;
        if (!team || value === undefined) return;
        const delta = cmd.correct ? value : -value;
        this.undo = {
          teamId: team.id,
          delta,
          controlTeamId: this.controlTeamId,
          clue: structuredClone(clue),
        };
        team.score += delta;
        if (cmd.correct) {
          this.controlTeamId = team.id;
          this.close("correct", team.id);
          return;
        }
        clue.lockedOut.push(team.id);
        const anyoneLeft = this.teams.some(
          (t) => !clue.lockedOut.includes(t.id) && this.teamSize(t.id) > 0,
        );
        if (!anyoneLeft) {
          this.close("allMissed", null);
          return;
        }
        clue.attempt += 1;
        clue.step = { kind: "live", timer: null };
        return;
      }

      case "undoRuling": {
        if (!this.undo) return;
        const { teamId, delta, controlTeamId, clue: before } = this.undo;
        const team = this.team(teamId);
        if (team) team.score -= delta;
        this.controlTeamId = controlTeamId;
        // Attempts only go up, so buzzes sent before the undo stay stale.
        const attempt = Math.max(before.attempt, clue?.attempt ?? 0) + 1;
        const step =
          before.step.kind === "answering" ? { ...before.step, timer: null } : before.step;
        this.clue = { ...before, attempt, step };
        this.played.delete(before.clueId);
        this.stage = "playing";
        this.undo = null;
        return;
      }

      case "skipClue":
        if (clue?.step.kind === "live") this.close("skipped", null);
        return;

      case "putBackClue":
        if (clue?.step.kind === "live" && clue.lockedOut.length === 0) this.clue = null;
        return;

      case "revealAnswer":
        if (clue?.step.kind === "closed") clue.step.revealed = true;
        return;

      case "backToBoard":
        if (clue?.step.kind !== "closed") return;
        this.played.add(clue.clueId);
        this.clue = null;
        if (this.played.size === this.clueCount) this.stage = "gameOver";
        return;

      case "mediaControl":
        if (!clue || !this.lookUp(clue.clueId)?.clue.media) return;
        clue.mediaError = null;
        clue.playing = cmd.action !== "pause";
        if (cmd.action === "restart") clue.restarts += 1;
        return;

      case "setScore": {
        const team = this.team(cmd.teamId);
        if (team && Number.isFinite(cmd.score)) team.score = Math.round(cmd.score);
        return;
      }

      case "endGame":
        if (this.stage !== "playing") return;
        this.clue = null;
        this.undo = null;
        this.stage = "gameOver";
        return;

      case "newGame":
        this.stage = "lobby";
        this.clue = null;
        this.undo = null;
        this.controlTeamId = null;
        this.teams = [];
        this.played.clear();
        for (const p of this.players) p.teamId = null;
        return;
    }
  }

  private timerView(timer: Deadline | null): Timer | null {
    return (
      timer && {
        remainingMs: Math.max(0, timer.at - this.now()),
        durationMs: timer.durationMs,
      }
    );
  }

  private phaseView(forHost: boolean): Phase {
    if (this.stage === "lobby") return { kind: "lobby" };
    if (this.stage === "gameOver") {
      const best = Math.max(...this.teams.map((t) => t.score));
      return {
        kind: "gameOver",
        winnerTeamIds: this.teams.filter((t) => t.score === best).map((t) => t.id),
      };
    }
    const open = this.clue;
    const found = open && this.lookUp(open.clueId);
    if (!open || !found) return { kind: "board" };
    const { step } = open;
    const revealed = step.kind === "closed" && step.revealed;
    return {
      kind: "clue",
      clue: {
        clueId: open.clueId,
        category: found.category.title,
        value: found.value,
        text: found.clue.text,
        answer: forHost || revealed ? found.clue.answer : null,
        media: found.clue.media ?? null,
        playback: { playing: open.playing, restarts: open.restarts, error: open.mediaError },
        lockedOutTeamIds: [...open.lockedOut],
        step:
          step.kind === "live"
            ? { kind: "live", attempt: open.attempt, timer: this.timerView(step.timer) }
            : step.kind === "answering"
              ? { ...step, timer: this.timerView(step.timer) }
              : { ...step },
      },
    };
  }

  private view(forHost: boolean): GameView {
    const rows = this.board.values.length;
    return {
      categories: this.board.categories.map((c, ci) => ({
        title: c.title,
        cells: this.board.values.map((value, ri) => {
          const clueId = ci * rows + ri;
          return { clueId, value, played: this.played.has(clueId) };
        }),
      })),
      teams: this.teams.map((t) => ({ ...t })),
      players: this.players.map((p) => ({ ...p })),
      controlTeamId: this.controlTeamId,
      phase: this.phaseView(forHost),
    };
  }

  playerView(playerId: number | null): PlayerView {
    const me = this.players.find((p) => p.id === playerId);
    const team = (id: number | null) => {
      const found = this.teams.find((t) => t.id === id);
      return found ? { ...found } : null;
    };
    return {
      me: me
        ? {
            name: me.name,
            team: team(me.teamId),
            teammates: this.players
              .filter((p) => p.teamId !== null && p.teamId === me.teamId && p.id !== me.id)
              .map((p) => p.name),
          }
        : null,
      phase: this.playerPhase(me, team),
    };
  }

  private playerPhase(me: Player | undefined, team: (id: number | null) => Team | null): PlayerPhase {
    const phase = this.phaseView(false);
    if (phase.kind === "lobby") return { kind: "lobby" };
    if (phase.kind !== "clue") return { kind: "waiting" };
    const { clueId, lockedOutTeamIds, step } = phase.clue;
    if (step.kind === "answering") {
      return { kind: "answering", team: team(step.teamId)! };
    }
    const canBuzz = me?.teamId != null && !lockedOutTeamIds.includes(me.teamId);
    return step.kind === "live" && canBuzz
      ? { kind: "live", clueId, attempt: step.attempt }
      : { kind: "waiting" };
  }

  tvView(): GameView {
    return this.view(false);
  }

  hostView(tvConnected: boolean): HostView {
    return {
      ...this.view(true),
      settings: { ...this.settings },
      tvConnected,
      canUndo: this.undo !== null,
      mock: true,
    };
  }
}
