"use client";

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { count, money } from "@/lib/format";
import type { HostCommand, HostView, Settings, Team } from "@/lib/protocol";
import { useHostGame } from "@/lib/useGame";
import { CluePanel } from "./CluePanel";
import { ConfirmButton, Stepper } from "./controls";
import { IntroPanel } from "./IntroPanel";
import s from "./host.module.css";

export type Send = (command: HostCommand) => void;
export const teamColor = (team: Team | undefined) => ({ "--team": team?.color }) as CSSProperties;

const SECRET_KEY = "jugaady-host-passcode";

export function Host() {
  // undefined until we have looked in storage, null if there is nothing there.
  const [secret, setSecret] = useState<string | null | undefined>(undefined);
  useEffect(() => setSecret(localStorage.getItem(SECRET_KEY)), []);
  const { connection, snapshot, send } = useHostGame(secret ?? null);

  if (secret === undefined) return null;
  if (secret === null || connection === "denied") {
    return (
      <SignIn
        wrong={connection === "denied"}
        onSubmit={(value) => {
          localStorage.setItem(SECRET_KEY, value);
          setSecret(value);
        }}
      />
    );
  }
  if (!snapshot) return <main className={s.signIn}>Connecting to the game…</main>;

  const { state: game, receivedAt } = snapshot;
  const { phase } = game;
  return (
    <main className={s.page}>
      <Header game={game} online={connection === "online"} send={send} />
      <div className={s.main}>
        {phase.kind === "lobby" && <Lobby game={game} send={send} />}
        {phase.kind === "intro" && <IntroPanel game={game} slide={phase.slide} send={send} />}
        {phase.kind === "board" && <Board game={game} send={send} />}
        {phase.kind === "clue" && (
          <CluePanel game={game} clue={phase.clue} receivedAt={receivedAt} send={send} />
        )}
        {phase.kind === "gameOver" && <GameOver game={game} winnerIds={phase.winnerTeamIds} />}
      </div>
      <aside className={s.side}>
        {phase.kind !== "lobby" && <Scores game={game} send={send} />}
        {phase.kind !== "lobby" && (
          <details className={s.card}>
            <summary>Timers and players</summary>
            <TimerSettings settings={game.settings} send={send} />
            <Players game={game} send={send} />
          </details>
        )}
        {game.testPlayers && <TestPlayers game={game} send={send} />}
      </aside>
    </main>
  );
}

function SignIn({ wrong, onSubmit }: { wrong: boolean; onSubmit: (secret: string) => void }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit(String(new FormData(event.currentTarget).get("passcode")));
  };
  return (
    <main className={s.signIn}>
      <form onSubmit={submit}>
        <h1>Jugaady host</h1>
        <label>
          Passcode
          <input name="passcode" type="password" required autoFocus />
        </label>
        {wrong && <p role="alert">That passcode is wrong.</p>}
        <button className={s.primary}>Continue</button>
      </form>
    </main>
  );
}

function Header({ game, online, send }: { game: HostView; online: boolean; send: Send }) {
  const { tvConnected, phase } = game;
  const tvWindow = useRef<Window | null>(null);
  const showTv = () => {
    // Bring an open TV forward instead of reloading it. After this page has been
    // refreshed it does reload, but Chrome still lets it play sound.
    if (tvWindow.current && !tvWindow.current.closed) tvWindow.current.focus();
    else tvWindow.current = window.open("/tv", "jugaady-tv", "popup,width=1280,height=720");
  };
  return (
    <header className={s.header}>
      <h1>Jugaady</h1>
      {!online && <span className={s.bad}>Reconnecting…</span>}
      <span className={tvConnected ? s.good : s.warn}>
        {tvConnected ? "TV ready" : "TV window not open"}
      </span>
      <span className={s.spacer} />
      <button onClick={showTv}>{tvConnected ? "Show TV window" : "Open TV window"}</button>
      {phase.kind !== "lobby" && phase.kind !== "gameOver" && (
        <ConfirmButton label="End game" confirm="End it now" onConfirm={() => send({ type: "endGame" })} />
      )}
      {phase.kind === "gameOver" && (
        <ConfirmButton
          label="New game"
          confirm="Clear scores and start over"
          onConfirm={() => send({ type: "newGame" })}
        />
      )}
    </header>
  );
}

function TimerSettings({ settings, send }: { settings: Settings; send: Send }) {
  const set = (change: Partial<Settings>) =>
    send({ type: "updateSettings", settings: { ...settings, ...change } });
  return (
    <>
      <Stepper
        label="Seconds to buzz in"
        value={settings.buzzSeconds}
        min={1}
        max={10}
        onChange={(buzzSeconds) => set({ buzzSeconds })}
      />
      <Stepper
        label="Seconds to answer"
        value={settings.answerSeconds}
        min={1}
        max={10}
        onChange={(answerSeconds) => set({ answerSeconds })}
      />
    </>
  );
}

function Lobby({ game, send }: { game: HostView; send: Send }) {
  const { settings, players, teams } = game;
  const waiting = players.filter((p) => p.teamId === null).length;
  const sizes = teams.map((t) => players.filter((p) => p.teamId === t.id).length);
  const anyPicked = waiting < players.length;
  const tooFew = players.length < teams.length;
  // Whoever is waiting is put on the smallest teams at the start.
  const canStart = sizes.filter((size) => size === 0).length <= waiting;
  return (
    <div className={s.lobby}>
      <section className={s.card}>
        <h2>Setup</h2>
        <ClueFile game={game} send={send} />
        <Stepper
          label="Teams"
          value={settings.teamCount}
          min={2}
          max={10}
          onChange={(teamCount) =>
            send({ type: "updateSettings", settings: { ...settings, teamCount } })
          }
        />
        <TimerSettings settings={settings} send={send} />
        <label className={s.switch}>
          Intro music
          <input
            type="checkbox"
            role="switch"
            checked={settings.playIntroMusic}
            onChange={(e) =>
              send({
                type: "updateSettings",
                settings: { ...settings, playIntroMusic: e.target.checked },
              })
            }
          />
        </label>
        {settings.playIntroMusic && !game.introMusic && (
          <p className={s.hint}>These clues have no intro music. Load a file that has some.</p>
        )}
        <button
          className={anyPicked ? undefined : s.primary}
          disabled={tooFew}
          onClick={() => send({ type: "assignTeams" })}
        >
          Shuffle everyone into teams
        </button>
        <p className={s.hint}>Or pick each player’s team from the list.</p>
        <button
          className={anyPicked ? s.primary : undefined}
          disabled={!canStart}
          onClick={() => send({ type: "startGame" })}
        >
          Start game
        </button>
        {!canStart && <p className={s.hint}>Every team needs at least one player.</p>}
        {canStart && waiting > 0 && (
          <p className={s.hint}>
            {count(waiting, "player")} without a team will go to the smallest teams.
          </p>
        )}
      </section>
      <section className={s.card}>
        <h2>{count(players.length, "player")}</h2>
        {anyPicked && (
          <p className={s.hint}>{teams.map((t, i) => `${t.name} ${sizes[i]}`).join(" · ")}</p>
        )}
        <Players game={game} send={send} />
        {players.length > 0 && (
          <ConfirmButton
            label="Remove everyone"
            confirm="Remove all players"
            onConfirm={() => send({ type: "removeAllPlayers" })}
          />
        )}
      </section>
    </div>
  );
}

function ClueFile({ game, send }: { game: HostView; send: Send }) {
  const input = useRef<HTMLInputElement>(null);
  const { boardFile, boardError } = game;
  const load = async () => {
    const file = input.current?.files?.[0];
    if (!file) return;
    const json = await file.text();
    input.current!.value = ""; // so the same file can be picked again after a fix
    send({ type: "loadBoard", name: file.name, json });
  };
  return (
    <div className={s.clueFile}>
      <p>
        Categories: <b>{game.categories.map((c) => c.title).join(", ")}</b>
      </p>
      {/* The file input is hidden because clearing it makes it say "No file chosen". */}
      <input ref={input} type="file" accept=".json" hidden onChange={load} />
      <button onClick={() => input.current!.click()}>Load clues from a file</button>
      {boardError && (
        <p role="alert" className={s.bad}>
          Those clues were not loaded. {boardError}
        </p>
      )}
      {boardFile && (
        <p role="status" className={boardError ? s.hint : s.good}>
          {boardError ? "Still using" : "Using"} {boardFile.name}, loaded{" "}
          {new Date(boardFile.loadedAt).toLocaleString([], {
            dateStyle: "long",
            timeStyle: "medium",
          })}
        </p>
      )}
    </div>
  );
}

function Players({ game, send }: { game: HostView; send: Send }) {
  const { players, teams } = game;
  const sorted = [...players].sort(
    (a, b) => (a.teamId ?? 0) - (b.teamId ?? 0) || a.name.localeCompare(b.name),
  );
  return (
    <ul className={s.players}>
      {sorted.map((p) => (
        <li key={p.id} style={teamColor(teams.find((t) => t.id === p.teamId))}>
          <span>{p.name}</span>
          <select
            aria-label={`Team for ${p.name}`}
            value={p.teamId ?? ""}
            onChange={(e) =>
              send({
                type: "movePlayer",
                playerId: p.id,
                teamId: e.target.value ? Number(e.target.value) : null,
              })
            }
          >
            {game.phase.kind === "lobby" && <option value="">No team</option>}
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <button
            className={s.quiet}
            aria-label={`Remove ${p.name}`}
            onClick={() => send({ type: "removePlayer", playerId: p.id })}
          >
            ✕
          </button>
        </li>
      ))}
    </ul>
  );
}

function Board({ game, send }: { game: HostView; send: Send }) {
  const control = game.teams.find((t) => t.id === game.controlTeamId);
  const rows = game.categories[0]?.cells ?? [];
  return (
    <section className={s.boardPanel}>
      <p className={s.control} style={teamColor(control)}>
        <b>{control?.name}</b> picks the next clue
        <span className={s.row}>
          {game.canUndo && (
            <button onClick={() => send({ type: "undoRuling" })}>Undo last ruling</button>
          )}
          <button onClick={() => send({ type: "showSlide", index: 0 })}>Show intro</button>
        </span>
      </p>
      <div className={s.board}>
        {game.categories.map((c) => (
          <h3 key={c.title}>{c.title}</h3>
        ))}
        {rows.map((_, row) =>
          game.categories.map((c) => {
            const cell = c.cells[row]!;
            return (
              <button
                key={cell.clueId}
                disabled={cell.played}
                aria-label={`${c.title} for ${money(cell.value)}`}
                onClick={() => send({ type: "openClue", clueId: cell.clueId })}
              >
                {cell.played ? "" : money(cell.value)}
              </button>
            );
          }),
        )}
      </div>
    </section>
  );
}

function GameOver({ game, winnerIds }: { game: HostView; winnerIds: number[] }) {
  const winners = game.teams.filter((t) => winnerIds.includes(t.id)).map((t) => t.name);
  return (
    <section className={s.card}>
      <h2>Game over</h2>
      <p className={s.big}>
        {winners.length === 1 ? `${winners[0]} wins` : `Tie: ${winners.join(", ")}`}
      </p>
      <p className={s.hint}>
        Fix a score on the right and the TV updates too. A new game keeps everyone connected.
      </p>
    </section>
  );
}

function Scores({ game, send }: { game: HostView; send: Send }) {
  const [editing, setEditing] = useState<number | null>(null);
  const sorted = [...game.teams].sort((a, b) => b.score - a.score || a.id - b.id);
  return (
    <section className={s.card}>
      <h2>Scores</h2>
      <ul className={s.scores}>
        {sorted.map((team) => (
          <li key={team.id} style={teamColor(team)}>
            <span>{team.name}</span>
            {editing === team.id ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const score = Number(new FormData(event.currentTarget).get("score"));
                  send({ type: "setScore", teamId: team.id, score });
                  setEditing(null);
                }}
              >
                <input
                  name="score"
                  type="number"
                  step={100}
                  required
                  autoFocus
                  aria-label={`Score for ${team.name}`}
                  defaultValue={team.score}
                  onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                />
                <button>Save</button>
              </form>
            ) : (
              <button
                className={s.quiet}
                title="Change this score"
                onClick={() => setEditing(team.id)}
              >
                {money(team.score)}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function TestPlayers({ game, send }: { game: HostView; send: Send }) {
  const clue = game.phase.kind === "clue" ? game.phase.clue : null;
  const live = clue?.step.kind === "live";
  return (
    <section className={s.testing}>
      <h2>Fake players</h2>
      <p className={s.hint}>For testing without a room full of phones. Only shown in development.</p>
      <div className={s.row}>
        <button onClick={() => send({ type: "addTestPlayers", count: 1 })}>Add player</button>
        <button onClick={() => send({ type: "addTestPlayers", count: 10 })}>Add 10</button>
      </div>
      {clue?.poll?.step.kind === "open" && (
        <button onClick={() => send({ type: "testVotes" })}>Fake players vote</button>
      )}
      {clue && (
        <div className={s.row}>
          <button disabled={!live} onClick={() => send({ type: "testBuzz", teamId: null })}>
            Random buzz
          </button>
          {game.teams.map((t) => (
            <button
              key={t.id}
              className={s.swatch}
              style={teamColor(t)}
              disabled={!live || clue.lockedOutTeamIds.includes(t.id)}
              onClick={() => send({ type: "testBuzz", teamId: t.id })}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
