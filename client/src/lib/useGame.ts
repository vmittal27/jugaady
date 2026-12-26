"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ClientMessage,
  GameView,
  HostView,
  PlayerView,
  ServerMessage,
  Timer,
} from "./protocol";

export type Connection = "connecting" | "online" | "denied";

/** `receivedAt` is on the performance.now() clock, for running timers locally. */
export type Snapshot<S> = { state: S; receivedAt: number };

function serverUrl() {
  if (process.env.NODE_ENV === "development") return `ws://${location.hostname}:8787/ws`;
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
}

const PLAYER_TOKEN_KEY = "juggardy-player-token";
const PING_EVERY_MS = 5000;

/**
 * Keeps a connection open and holds the latest state from the server. `hello` is
 * called on every connection and must keep the same identity between renders.
 */
function useSocket<S>(
  hello: (() => ClientMessage) | null,
  stateType: "hostState" | "tvState" | "playerState",
) {
  const [connection, setConnection] = useState<Connection>("connecting");
  const [snapshot, setSnapshot] = useState<Snapshot<S> | null>(null);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!hello) return;
    let stopped = false;
    let failures = 0;
    let retry: number | undefined;
    let awaitingPong = false;

    const connect = () => {
      const socket = new WebSocket(serverUrl());
      socketRef.current = socket;
      awaitingPong = false;
      socket.onopen = () => socket.send(JSON.stringify(hello()));
      socket.onmessage = (event) => {
        if (stopped || socket !== socketRef.current) return;
        awaitingPong = false;
        if (event.data === "pong") return;
        const message = JSON.parse(event.data) as ServerMessage;
        if (message.type === "denied") {
          stopped = true;
          setConnection("denied");
          socket.close();
        } else if (message.type === stateType) {
          failures = 0;
          setConnection("online");
          setSnapshot({ state: message.state as S, receivedAt: performance.now() });
        } else if (message.type === "joined") {
          localStorage.setItem(PLAYER_TOKEN_KEY, message.token);
        } else {
          console.warn("Unexpected message from the server:", message);
        }
      };
      socket.onclose = () => {
        if (stopped || socket !== socketRef.current) return;
        setConnection("connecting");
        retry = window.setTimeout(connect, Math.min(5000, 300 * 2 ** failures++));
      };
    };

    const reconnect = () => {
      clearTimeout(retry);
      failures = 0;
      const old = socketRef.current;
      setConnection("connecting");
      connect();
      old?.close();
    };

    // When Wi-Fi drops, a dead connection can look open for minutes.
    const heartbeat = window.setInterval(() => {
      const socket = socketRef.current;
      if (stopped || socket?.readyState !== WebSocket.OPEN) return;
      if (awaitingPong) return reconnect();
      awaitingPong = true;
      socket.send("ping");
    }, PING_EVERY_MS);

    // A phone that was locked can wake up with a dead connection too, so start a
    // new one instead of waiting to find out.
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (stateType === "playerState" && Date.now() - hiddenAt > 2000) reconnect();
    };
    document.addEventListener("visibilitychange", onVisibility);

    setConnection("connecting");
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", onVisibility);
      socketRef.current?.close();
    };
  }, [hello, stateType]);

  const send = useCallback((message: ClientMessage) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }, []);

  return { connection, snapshot, send };
}

const tvHello = (): ClientMessage => ({ role: "tv" });
export const useTvGame = () => useSocket<GameView>(tvHello, "tvState");

export function useHostGame(secret: string | null) {
  const hello = useMemo(
    () => (secret === null ? null : (): ClientMessage => ({ role: "host", secret })),
    [secret],
  );
  return useSocket<HostView>(hello, "hostState");
}

const playerHello = (): ClientMessage => ({
  role: "player",
  token: localStorage.getItem(PLAYER_TOKEN_KEY),
});
export const usePlayerGame = () => useSocket<PlayerView>(playerHello, "playerState");

/** Milliseconds left. Only for display: the server decides when time is up. */
export function useCountdown(timer: Timer | null, receivedAt: number) {
  const [now, setNow] = useState(receivedAt);
  const running = timer !== null;
  useEffect(() => {
    if (!running) return;
    setNow(performance.now());
    const id = setInterval(() => setNow(performance.now()), 50);
    return () => clearInterval(id);
  }, [running, receivedAt]);
  return timer ? Math.max(0, timer.remainingMs - Math.max(0, now - receivedAt)) : null;
}
