"use client";

import QRCode from "qrcode";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { count, money, pollResults } from "@/lib/format";
import type { ActiveClue, GameView, Phase, Poll, Slide, Team, Timer, TvCommand } from "@/lib/protocol";
import { useCountdown, useTvGame } from "@/lib/useGame";
import { ClueMedia } from "./ClueMedia";
import { Fit } from "./Fit";
import { useIntroMusic } from "./introMusic";
import { usePreload } from "./media";
import { soundFor, type SoundName } from "./sounds";
import s from "./tv.module.css";

const teamColor = (team: Team | undefined) => ({ "--team": team?.color }) as CSSProperties;

export function Tv() {
  const { connection, snapshot, send } = useTvGame();
  const game = snapshot?.state;
  useGameSounds(game?.phase);
  useIntroMusic(game);
  const clipsLoaded = usePreload(game?.media);
  return (
    <main className={s.screen}>
      <div className={s.stage}>
        {!game && <Fit className={s.title} max={260}>Jugaady</Fit>}
        {game?.phase.kind === "lobby" && <Lobby game={game} clipsLoaded={clipsLoaded} />}
        {game?.phase.kind === "intro" && <Intro slide={game.phase.slide} />}
        {(game?.phase.kind === "board" || game?.phase.kind === "clue") && (
          <>
            <Board game={game} />
            {game.phase.kind === "clue" && (
              <Clue
                key={game.phase.clue.clueId}
                clue={game.phase.clue}
                teams={game.teams}
                playerCount={game.players.length}
                receivedAt={snapshot!.receivedAt}
                send={send}
              />
            )}
            <Podiums game={game} />
          </>
        )}
        {game?.phase.kind === "gameOver" && (
          <GameOver game={game} winnerIds={game.phase.winnerTeamIds} />
        )}
        {game && connection !== "online" && <p className={s.offline}>Reconnecting…</p>}
      </div>
    </main>
  );
}

function useGameSounds(phase: Phase | undefined) {
  const sounds = useRef<Record<SoundName, HTMLAudioElement> | null>(null);
  const previous = useRef(phase);
  useEffect(() => {
    const load = (name: SoundName) => {
      const audio = new Audio(`/sounds/${name}.m4a`);
      audio.preload = "auto";
      return audio;
    };
    sounds.current = { buzz: load("buzz"), "times-up": load("times-up") };
  }, []);
  useEffect(() => {
    const name = previous.current && phase && soundFor(previous.current, phase);
    previous.current = phase;
    const audio = name && sounds.current?.[name];
    if (!audio) return;
    if (audio.error) audio.load(); // the sound output failed since it was loaded
    audio.currentTime = 0;
    audio.play().catch((error) => console.warn(`Could not play the ${name} sound:`, error));
  }, [phase]);
}

function useJoinCode() {
  const [join, setJoin] = useState<{ url: string; qr: string } | null>(null);
  useEffect(() => {
    const url = `${location.origin}/`;
    QRCode.toString(url, { type: "svg", margin: 2 }).then((qr) => setJoin({ url, qr }));
  }, []);
  return join;
}

function Lobby({ game, clipsLoaded }: { game: GameView; clipsLoaded: number }) {
  const join = useJoinCode();
  const { players, teams, media } = game;
  const waiting = players.filter((p) => p.teamId === null);

  return (
    <section className={s.lobby}>
      <Fit className={s.title} max={260}>Jugaady</Fit>
      <div className={s.join}>
        <div className={s.qr} dangerouslySetInnerHTML={{ __html: join?.qr ?? "" }} />
        <p>Scan to play</p>
        <p className={s.url}>{join?.url.replace(/^https?:\/\/|\/$/g, "")}</p>
      </div>
      <div className={s.roster}>
        <h2>{count(players.length, "player")}</h2>
        {waiting.length === players.length ? (
          <ul className={s.names}>
            {players.map((p) => (
              <li key={p.id}>{p.name}</li>
            ))}
          </ul>
        ) : (
          <>
            <div className={s.teams} data-many={teams.length > 5}>
              {teams.map((team) => (
                <div key={team.id} className={s.team} style={teamColor(team)}>
                  <h3>{team.name}</h3>
                  <Fit className={s.teamNames} max={40}>
                    {players
                      .filter((p) => p.teamId === team.id)
                      .map((p) => p.name)
                      .join(", ")}
                  </Fit>
                </div>
              ))}
            </div>
            {waiting.length > 0 && (
              <Fit className={s.waiting} max={32}>
                No team yet: {waiting.map((p) => p.name).join(", ")}
              </Fit>
            )}
          </>
        )}
      </div>
      {clipsLoaded < media.length && (
        <p className={s.loading}>
          Loading clips: {clipsLoaded} of {media.length}
        </p>
      )}
    </section>
  );
}

const SLIDE_LABELS: Partial<Record<Slide["kind"], string>> = {
  rule: "How to play",
  category: "Category",
};

function Intro({ slide: { index, count, kind, title, text } }: { slide: Slide }) {
  const label = SLIDE_LABELS[kind];
  return (
    <section className={s.intro}>
      <div key={index} className={s.slide} data-kind={kind}>
        {label && <p>{label}</p>}
        {kind === "title" && <DroppingTitle text={title} />}
        {/* The transition's words say it all. */}
        {(kind === "rule" || kind === "category") && (
          <Fit className={s.slideTitle} max={kind === "rule" ? 150 : 230}>
            {title}
          </Fit>
        )}
        {text && (
          <Fit className={s.slideText} max={kind === "transition" ? 110 : 78}>
            {text}
          </Fit>
        )}
      </div>
      <div className={s.progress} aria-hidden>
        {Array.from({ length: count }, (_, i) => (
          <i key={i} data-lit={i <= index} />
        ))}
      </div>
    </section>
  );
}

/** The letters land one at a time. */
function DroppingTitle({ text }: { text: string }) {
  return (
    <h1 className={s.dropping} aria-label={text}>
      {[...text].map((letter, i) => (
        <span key={i} style={{ "--i": i } as CSSProperties} aria-hidden>
          {letter}
        </span>
      ))}
    </h1>
  );
}

function Board({ game }: { game: GameView }) {
  const rows = game.categories[0]?.cells ?? [];
  return (
    <section className={s.board}>
      {game.categories.map((c) => (
        <Fit key={c.title} className={s.category} max={54}>
          {c.title}
        </Fit>
      ))}
      {rows.map((_, row) =>
        game.categories.map((c) => {
          const cell = c.cells[row]!;
          return (
            <div key={cell.clueId} className={s.cell} data-clue={cell.clueId}>
              {!cell.played && `$${cell.value}`}
            </div>
          );
        }),
      )}
    </section>
  );
}

function Clue({
  clue,
  teams,
  playerCount,
  receivedAt,
  send,
}: {
  clue: ActiveClue;
  teams: Team[];
  playerCount: number;
  receivedAt: number;
  send: (message: TvCommand) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const { clueId, media, step, answer } = clue;

  // Grow out of the clue's square on the board.
  useLayoutEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const from = document.querySelector(`[data-clue="${clueId}"]`)?.getBoundingClientRect();
    const to = panel.current!.getBoundingClientRect();
    if (!from) return;
    const x = from.left - to.left;
    const y = from.top - to.top;
    const scale = `scale(${from.width / to.width}, ${from.height / to.height})`;
    panel.current!.animate(
      [{ transform: `translate(${x}px, ${y}px) ${scale}` }, { transform: "none" }],
      { duration: 550, easing: "cubic-bezier(0.3, 0, 0.2, 1)" },
    );
  }, [clueId]);

  const showsPicture = media !== null && media.kind !== "audio";
  return (
    <section className={s.clue}>
      <div ref={panel} className={s.cluePanel} />
      <div className={s.clueContent} data-poll={clue.poll !== null}>
        {!(showsPicture && answer !== null) && (
          <Fit className={s.clueText} max={showsPicture ? 60 : 104}>
            {clue.text}
          </Fit>
        )}
        {answer !== null && (
          <Fit className={s.answer} max={104}>
            {answer}
          </Fit>
        )}
        {media && (
          <div className={showsPicture ? s.picture : s.sound}>
            <ClueMedia
              key={media.src}
              media={media}
              playback={clue.playback}
              onEnded={() => send({ type: "mediaEnded", clueId })}
              onError={(message) => send({ type: "mediaError", clueId, message })}
            />
          </div>
        )}
      </div>
      {clue.poll && <PollPanel poll={clue.poll} playerCount={playerCount} />}
      <Status clue={clue} teams={teams} />
      {step.kind !== "closed" && step.timer && (
        <CountdownLights
          timer={step.timer}
          receivedAt={receivedAt}
          team={step.kind === "answering" ? teams.find((t) => t.id === step.teamId) : undefined}
        />
      )}
    </section>
  );
}

/** Sits beside the clue, so the answer and its clip can still be shown. */
function PollPanel({
  poll: { question, options, step },
  playerCount,
}: {
  poll: Poll;
  playerCount: number;
}) {
  const results = step.kind === "closed" ? pollResults(step.counts) : null;
  return (
    <div className={s.poll}>
      <Fit className={s.pollQuestion} max={56}>
        {question}
      </Fit>
      <ul>
        {options.map((option, i) => (
          <li key={i} data-top={results?.[i]!.top ?? false}>
            {results && <i style={{ width: `${results[i]!.share * 100}%` }} />}
            <Fit className={s.pollOption} max={46}>
              {option}
            </Fit>
            {results && <b>{results[i]!.votes}</b>}
          </li>
        ))}
      </ul>
      <p>
        {step.kind === "open"
          ? `Vote on your phone: ${step.votes} of ${playerCount} in`
          : count(results?.reduce((sum, r) => sum + r.votes, 0) ?? 0, "vote")}
      </p>
    </div>
  );
}

function Status({ clue, teams }: { clue: ActiveClue; teams: Team[] }) {
  const { step } = clue;
  if (step.kind === "live") return null;
  const team = teams.find((t) => t.id === step.teamId);
  if (step.kind === "answering") {
    return (
      <div className={s.buzzed} style={teamColor(team)}>
        <b>{step.playerName}</b>
        <span>{step.timeUp ? "Time’s up" : team?.name}</span>
      </div>
    );
  }
  if (step.reason === "correct") {
    return (
      <div className={s.buzzed} style={teamColor(team)}>
        <b>{team?.name}</b>
        <span>+{money(clue.value)}</span>
      </div>
    );
  }
  if (step.reason === "timeUp") return <div className={s.notice}>Time’s up</div>;
  if (step.reason === "allMissed") return <div className={s.notice}>Nobody got it</div>;
  return null;
}

/** Like the lights on the show's podiums: they go out in pairs, from the ends in. */
function CountdownLights({
  timer,
  receivedAt,
  team,
}: {
  timer: Timer;
  receivedAt: number;
  team: Team | undefined;
}) {
  const remaining = useCountdown(timer, receivedAt) ?? 0;
  const seconds = Math.round(timer.durationMs / 1000);
  const litEachSide = Math.ceil(remaining / 1000);
  return (
    <div className={s.lights} style={teamColor(team)} role="timer">
      {Array.from({ length: seconds * 2 - 1 }, (_, i) => (
        <i key={i} data-lit={Math.abs(i - (seconds - 1)) < litEachSide} />
      ))}
    </div>
  );
}

function Podiums({ game }: { game: GameView }) {
  const clue = game.phase.kind === "clue" ? game.phase.clue : null;
  const answering = clue?.step.kind === "answering" ? clue.step.teamId : null;
  const join = useJoinCode();
  return (
    <section className={s.podiums}>
      {game.teams.map((team) => (
        <div
          key={team.id}
          className={s.podium}
          style={teamColor(team)}
          data-answering={team.id === answering}
          data-out={clue?.lockedOutTeamIds.includes(team.id) ?? false}
        >
          <Fit className={s.score} max={72}>
            <span data-negative={team.score < 0}>{money(team.score)}</span>
          </Fit>
          <p className={s.podiumName}>{team.name}</p>
          {!clue && team.id === game.controlTeamId && <p className={s.picks}>Your pick</p>}
        </div>
      ))}
      {/* For latecomers. They go to the smallest team. */}
      <div className={s.miniQr} dangerouslySetInnerHTML={{ __html: join?.qr ?? "" }} />
    </section>
  );
}

function GameOver({ game, winnerIds }: { game: GameView; winnerIds: number[] }) {
  const winners = game.teams.filter((t) => winnerIds.includes(t.id));
  const standings = [...game.teams].sort((a, b) => b.score - a.score);
  const only = winners.length === 1 ? winners[0] : undefined;
  return (
    <section className={s.gameOver}>
      <div className={s.winner} style={teamColor(only)}>
        <h2>{only ? "Winner" : "It’s a tie"}</h2>
        <Fit className={s.winnerName} max={300}>
          {winners.map((t) => t.name).join(" & ")}
        </Fit>
        {only && (
          <Fit className={s.winnerPlayers} max={52}>
            {game.players
              .filter((p) => p.teamId === only.id)
              .map((p) => p.name)
              .join(", ")}
          </Fit>
        )}
      </div>
      <ol className={s.standings}>
        {standings.map((team) => (
          <li key={team.id} style={teamColor(team)} data-winner={winnerIds.includes(team.id)}>
            <span>{team.name}</span>
            <b>{money(team.score)}</b>
          </li>
        ))}
      </ol>
    </section>
  );
}
