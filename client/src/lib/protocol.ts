// Messages between the client and the game server. The types are generated from
// server/game/src/protocol.rs by `npm run types`.

import type { Hello, HostCommand, PlayerCommand, TvCommand } from "./generated/protocol";

export type * from "./generated/protocol";

export type ClientMessage = Hello | HostCommand | PlayerCommand | TvCommand;

/** Longest player name, in characters. The server shortens anything longer. */
export const MAX_NAME_LENGTH = 16;
