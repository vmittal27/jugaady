// Stand-in for the Rust game server: same messages, plus fake players. Real phones
// can join too.
// Nothing is saved, so restarting it starts a new game.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { WebSocketServer, type WebSocket } from "ws";
import { Game, type Board } from "./game.ts";
import type { ClientMessage, ServerMessage } from "../src/lib/protocol.ts";

const PORT = Number(process.env.MOCK_PORT ?? 8787);
const SECRET = process.env.HOST_SECRET ?? "party";

const NAMES = (
  "Maya Theo Priya Sam Jules Omar Nina Leo Zoe Kai Ravi Ella Marcus Ines Dev Tara Felix Aisha " +
  "Noah Lena Hugo Mina Cole Anya Rafa Beth Yuki Dante Iris Owen Sofia Jin Clara Amir Tess Milo " +
  "Freya Luis Nora Wes Pia Gabe Lucia Finn Rosa Eli Hana Max Vera Quinn"
).split(" ");

const board: Board = JSON.parse(readFileSync(new URL("./board.json", import.meta.url), "utf8"));
const game = new Game(board);
const hosts = new Set<WebSocket>();
const tvs = new Set<WebSocket>();
/** Each phone's player, or null if it has not joined yet. */
const phones = new Map<WebSocket, number | null>();
const tokens = new Map<string, number>();
let timeout: NodeJS.Timeout | undefined;

function addPlayers(count: number) {
  for (let i = 0; i < count && game.players.length < NAMES.length; i++) {
    const taken = new Set(game.players.map((p) => p.name));
    game.join(NAMES.find((n) => !taken.has(n))!);
  }
}

function fakeBuzz(teamId: number | null) {
  const clue = game.clue;
  if (!clue) return;
  const real = new Set(tokens.values());
  const eligible = game.players.filter(
    (p) =>
      !real.has(p.id) &&
      p.teamId !== null &&
      !clue.lockedOut.includes(p.teamId) &&
      (teamId === null || p.teamId === teamId),
  );
  const player = eligible[Math.floor(Math.random() * eligible.length)];
  if (player) game.buzz(player.id, clue.clueId, clue.attempt);
}

const send = (socket: WebSocket, message: ServerMessage) => socket.send(JSON.stringify(message));

function broadcast() {
  const hostState = game.hostView(tvs.size > 0);
  const tvState = game.tvView();
  for (const socket of hosts) send(socket, { type: "hostState", state: hostState });
  for (const socket of tvs) send(socket, { type: "tvState", state: tvState });
  for (const [socket, playerId] of phones) {
    send(socket, { type: "playerState", state: game.playerView(playerId) });
  }

  clearTimeout(timeout);
  const at = game.nextDeadline();
  if (at !== null) {
    timeout = setTimeout(
      () => {
        game.tick();
        broadcast();
      },
      Math.max(0, at - Date.now()),
    );
  }
}

function join(socket: WebSocket, name: string) {
  const playerId = phones.get(socket);
  if (playerId != null && game.players.some((p) => p.id === playerId)) {
    return game.rename(playerId, name);
  }
  const player = game.join(name);
  if (!player) return;
  const token = randomUUID();
  tokens.set(token, player.id);
  phones.set(socket, player.id);
  send(socket, { type: "joined", token });
}

function handle(socket: WebSocket, message: ClientMessage) {
  if (message.type === "hello") {
    if (message.role === "tv") tvs.add(socket);
    else if (message.role === "player") {
      phones.set(socket, tokens.get(message.token ?? "") ?? null);
      // Only this phone has anything new to show.
      const state = game.playerView(phones.get(socket)!);
      return send(socket, { type: "playerState", state });
    }
    else if (message.secret === SECRET) hosts.add(socket);
    else return send(socket, { type: "denied" });
  } else if (message.type === "join" || message.type === "buzz") {
    const playerId = phones.get(socket);
    if (playerId === undefined) return;
    if (message.type === "join") join(socket, String(message.name));
    // Losing buzzes change nothing, so nobody needs to hear about them.
    else if (playerId === null || !game.buzz(playerId, message.clueId, message.attempt)) return;
  } else if (message.type === "mediaEnded" || message.type === "mediaError") {
    if (!tvs.has(socket)) return;
    game.mediaStopped(message.clueId, message.type === "mediaError" ? message.message : null);
  } else {
    if (!hosts.has(socket)) return console.warn(`Ignored ${message.type} from a non-host`);
    if (message.type === "mockAddPlayers") addPlayers(message.count);
    else if (message.type === "mockBuzz") fakeBuzz(message.teamId);
    else game.handle(message);
  }
  broadcast();
}

const server = new WebSocketServer({ port: PORT, path: "/ws" });
server.on("connection", (socket) => {
  socket.on("message", (data) => {
    let message: ClientMessage;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return console.warn("Ignored a message that was not JSON");
    }
    handle(socket, message);
  });
  socket.on("close", () => {
    hosts.delete(socket);
    phones.delete(socket);
    if (tvs.delete(socket)) broadcast();
  });
});

addPlayers(14);
console.log(`Mock game server on ws://localhost:${PORT}/ws, host passcode "${SECRET}"`);
