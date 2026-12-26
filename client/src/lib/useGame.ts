"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ClientMessage, GameView, HostView, ServerMessage, Timer } from "./protocol";

export type Connection = "connecting" | "online" | "denied";

/** `receivedAt` is on the performance.now() clock, for running timers locally. */
export type Snapshot<S> = { state: S; receivedAt: number };

function serverUrl() {
  if (process.env.NODE_ENV === "development") return `ws://${location.hostname}:8787/ws`;
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
}

function useSocket<S>(hello: ClientMessage | null, stateType: "hostState" | "tvState") {
  const [connection, setConnection] = useState<Connection>("connecting");
  const [snapshot, setSnapshot] = useState<Snapshot<S> | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const helloJson = hello && JSON.stringify(hello);

  useEffect(() => {
    if (!helloJson) return;
    let stopped = false;
    let failures = 0;
    let retry: number | undefined;

    const connect = () => {
      const socket = new WebSocket(serverUrl());
      socketRef.current = socket;
      socket.onopen = () => socket.send(helloJson);
      socket.onmessage = (event) => {
        if (stopped) return;
        const message = JSON.parse(event.data) as ServerMessage;
        if (message.type === "denied") {
          stopped = true;
          setConnection("denied");
          socket.close();
        } else if (message.type === stateType) {
          failures = 0;
          setConnection("online");
          setSnapshot({ state: message.state as S, receivedAt: performance.now() });
        } else {
          console.warn("Unexpected message from the server:", message);
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        setConnection("connecting");
        retry = window.setTimeout(connect, Math.min(5000, 300 * 2 ** failures++));
      };
    };

    setConnection("connecting");
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socketRef.current?.close();
    };
  }, [helloJson, stateType]);

  const send = useCallback((message: ClientMessage) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }, []);

  return { connection, snapshot, send };
}

export const useTvGame = () => useSocket<GameView>({ type: "hello", role: "tv" }, "tvState");

export const useHostGame = (secret: string | null) =>
  useSocket<HostView>(secret === null ? null : { type: "hello", role: "host", secret }, "hostState");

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
