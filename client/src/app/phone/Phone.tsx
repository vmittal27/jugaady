"use client";

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { money } from "@/lib/format";
import {
  MAX_NAME_LENGTH,
  type PlayerCommand,
  type PlayerPhase,
  type PlayerPoll,
  type PlayerView,
  type Team,
} from "@/lib/protocol";
import { usePlayerGame } from "@/lib/useGame";
import s from "./phone.module.css";

type Send = (command: PlayerCommand) => void;

const NAME_KEY = "jugaady-player-name";
const BUZZ_INTERVAL_MS = 100;

const teamColor = (team: Team | null) => ({ "--team": team?.color }) as CSSProperties;

export function Phone() {
  const { connection, snapshot, send } = usePlayerGame();
  const view = snapshot?.state;
  const joined = view?.me != null;
  useWakeLock(joined);
  // Any teammate can answer, so the whole team is up, whoever pressed first.
  const teamIsUp =
    view?.phase.kind === "answering" && view.phase.team.id === view.me?.team?.id;
  useEffect(() => {
    // Android only: iPhones don't let web pages vibrate.
    if (teamIsUp) navigator.vibrate?.([80, 50, 200]);
  }, [teamIsUp]);

  return (
    <main className={s.phone}>
      {!view && (
        <section className={s.welcome}>
          <h1>Jugaady</h1>
        </section>
      )}
      {view && !view.me && (
        <section className={s.welcome}>
          <h1>Jugaady</h1>
          <NameForm button="Join" onSubmit={(name) => send({ type: "join", name })} />
        </section>
      )}
      {view?.me && <Header me={view.me} />}
      {view?.me &&
        (view.phase.kind === "lobby" ? (
          <Lobby me={view.me} send={send} />
        ) : view.poll ? (
          <Poll poll={view.poll} send={send} />
        ) : (
          <Buzzer
            phase={view.phase}
            teamIsUp={teamIsUp}
            online={connection === "online"}
            send={send}
          />
        ))}
      {view && connection !== "online" && (
        <p className={s.offline} role="status">
          Reconnecting…
        </p>
      )}
    </main>
  );
}

type Me = NonNullable<PlayerView["me"]>;

function NameForm({
  button,
  initial,
  onSubmit,
}: {
  button: string;
  initial?: string;
  onSubmit: (name: string) => void;
}) {
  // Offer the last name used here, in case the game was restarted.
  const [name, setName] = useState(initial ?? "");
  useEffect(() => {
    if (initial === undefined) setName(localStorage.getItem(NAME_KEY) ?? "");
  }, [initial]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    localStorage.setItem(NAME_KEY, name.trim());
    onSubmit(name);
  };
  return (
    <form className={s.nameForm} onSubmit={submit}>
      <label htmlFor="name">Your name</label>
      <input
        id="name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={MAX_NAME_LENGTH}
        autoComplete="given-name"
        autoCapitalize="words"
        spellCheck={false}
        enterKeyHint="go"
      />
      <button disabled={!name.trim()}>{button}</button>
    </form>
  );
}

function Header({ me }: { me: Me }) {
  return (
    <header className={s.header} style={teamColor(me.team)}>
      <b>{me.name}</b>
      {me.team && (
        <>
          <span className={s.teamName}>{me.team.name}</span>
          <span data-negative={me.team.score < 0}>{money(me.team.score)}</span>
        </>
      )}
    </header>
  );
}

function Lobby({ me, send }: { me: Me; send: Send }) {
  const [renaming, setRenaming] = useState(false);
  if (renaming) {
    return (
      <section className={s.lobby}>
        <NameForm
          button="Save"
          initial={me.name}
          onSubmit={(name) => {
            send({ type: "join", name });
            setRenaming(false);
          }}
        />
      </section>
    );
  }
  return (
    <section className={s.lobby} style={teamColor(me.team)} data-team={me.team !== null}>
      <h1>{me.team ? `You’re on ${me.team.name}` : "You’re in!"}</h1>
      {me.teammates.length > 0 && <p>With {me.teammates.join(", ")}</p>}
      <button className={s.link} onClick={() => setRenaming(true)}>
        Change my name
      </button>
    </section>
  );
}

function Poll({ poll, send }: { poll: PlayerPoll; send: Send }) {
  return (
    <section className={s.poll}>
      <h2>{poll.question}</h2>
      {poll.options.map((option, i) => (
        <button
          key={i}
          aria-pressed={poll.choice === i}
          onClick={() => send({ type: "vote", pollId: poll.id, option: i })}
        >
          {option}
        </button>
      ))}
      <p role="status">{poll.choice === null ? "" : "You can change your vote until it closes."}</p>
    </section>
  );
}

type BuzzerPhase = Exclude<PlayerPhase, { kind: "lobby" }>;

function Buzzer({
  phase,
  teamIsUp,
  online,
  send,
}: {
  phase: BuzzerPhase;
  teamIsUp: boolean;
  online: boolean;
  send: Send;
}) {
  const [down, setDown] = useState(false);
  const lastSent = useRef(-BUZZ_INTERVAL_MS);
  const live = phase.kind === "live" && online;

  // Mashing the button is fine; it just doesn't send more than 10 a second.
  const press = () => {
    if (phase.kind !== "live" || performance.now() - lastSent.current < BUZZ_INTERVAL_MS) return;
    lastSent.current = performance.now();
    send({ type: "buzz", clueId: phase.clueId, attempt: phase.attempt });
  };
  const release = () => setDown(false);

  return (
    <section className={s.play}>
      <p className={s.turn} role="status" style={phase.kind === "answering" ? teamColor(phase.team) : undefined}>
        {phase.kind === "answering" && (teamIsUp ? "You’re up" : `It’s ${phase.team.name}’s turn`)}
      </p>
      <button
        className={s.buzzer}
        aria-label="Buzz"
        aria-disabled={!live}
        data-lit={live || teamIsUp}
        data-down={down}
        onPointerDown={() => {
          setDown(true);
          press();
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={release}
        // Touch and mouse are handled above, on the way down. This is for keyboards
        // and screen readers, whose clicks have a detail of 0.
        onClick={(event) => event.detail === 0 && press()}
        onContextMenu={(event) => event.preventDefault()}
      >
        <span className={s.dome} />
      </button>
    </section>
  );
}

/** Keeps the screen on. Browsers only allow this over HTTPS or on localhost. */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    // The browser drops the lock whenever the page is hidden.
    const request = async () => {
      if (document.hidden) return;
      try {
        const granted = await navigator.wakeLock.request("screen");
        if (done) void granted.release();
        else lock = granted;
      } catch {
        // Refused, for example in low power mode. The game works without it.
      }
    };
    void request();
    document.addEventListener("visibilitychange", request);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, [active]);
}
