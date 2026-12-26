// Messages between the client and the game server.
//
// Written by hand for now. Once the Rust server exists, ts-rs generates these
// from its enums, so keep the shapes serde-friendly: `type`/`kind` tags,
// camelCase fields, `null` instead of missing, and 32-bit integers.

/** `src` is a file shipped with the app, such as "/media/tune-1.m4a". */
export type Media = { kind: "audio" | "video"; src: string };

/** `remainingMs` is measured when the message is sent, so clocks needn't agree. */
export type Timer = { remainingMs: number; durationMs: number };

export type Playback = {
  playing: boolean;
  /** Goes up each time the host restarts the clip. */
  restarts: number;
  /** Set when the TV reports that it could not play the clip. */
  error: string | null;
};

export type ClosedReason = "correct" | "timeUp" | "allMissed" | "skipped";

export type ClueStep =
  | { kind: "live"; attempt: number; timer: Timer | null }
  | {
      kind: "answering";
      playerName: string;
      teamId: number;
      /** Null until the host starts it, and again once time is up. */
      timer: Timer | null;
      timeUp: boolean;
    }
  | {
      kind: "closed";
      reason: ClosedReason;
      teamId: number | null;
      revealed: boolean;
    };

export type ActiveClue = {
  clueId: number;
  category: string;
  value: number;
  text: string;
  /** Always set for the host. Null for the TV until the host reveals it. */
  answer: string | null;
  media: Media | null;
  playback: Playback;
  lockedOutTeamIds: number[];
  step: ClueStep;
};

export type Phase =
  | { kind: "lobby" }
  | { kind: "board" }
  | { kind: "clue"; clue: ActiveClue }
  | { kind: "gameOver"; winnerTeamIds: number[] };

export type Player = { id: number; name: string; teamId: number | null };
export type Team = { id: number; name: string; color: string; score: number };
export type Cell = { clueId: number; value: number; played: boolean };
export type Category = { title: string; cells: Cell[] };

export type Settings = {
  teamCount: number;
  buzzSeconds: number;
  answerSeconds: number;
};

export type GameView = {
  categories: Category[];
  teams: Team[];
  players: Player[];
  /** The team that picks the next clue. */
  controlTeamId: number | null;
  phase: Phase;
};

export type HostView = GameView & {
  settings: Settings;
  tvConnected: boolean;
  canUndo: boolean;
  /** True when talking to the mock server, which adds fake-player controls. */
  mock: boolean;
};

export type ServerMessage =
  | { type: "hostState"; state: HostView }
  | { type: "tvState"; state: GameView }
  | { type: "denied" };

export type HostCommand =
  | { type: "updateSettings"; settings: Settings }
  | { type: "assignTeams" }
  | { type: "movePlayer"; playerId: number; teamId: number }
  | { type: "removePlayer"; playerId: number }
  | { type: "startGame" }
  | { type: "openClue"; clueId: number }
  | { type: "startTimer" }
  | { type: "judge"; correct: boolean }
  | { type: "undoRuling" }
  | { type: "skipClue" }
  | { type: "putBackClue" }
  | { type: "revealAnswer" }
  | { type: "backToBoard" }
  | { type: "mediaControl"; action: "play" | "pause" | "restart" }
  | { type: "setScore"; teamId: number; score: number }
  | { type: "endGame" }
  | { type: "newGame" }
  // Mock server only; the Rust server will not have these.
  | { type: "mockAddPlayers"; count: number }
  | { type: "mockBuzz"; teamId: number | null };

export type TvCommand =
  | { type: "mediaEnded"; clueId: number }
  | { type: "mediaError"; clueId: number; message: string };

export type ClientMessage =
  | { type: "hello"; role: "host"; secret: string }
  | { type: "hello"; role: "tv" }
  | HostCommand
  | TvCommand;
