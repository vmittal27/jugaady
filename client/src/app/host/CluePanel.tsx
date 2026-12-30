import { count, money, pollResults } from "@/lib/format";
import type { ActiveClue, HostView, Media, Poll } from "@/lib/protocol";
import { useCountdown } from "@/lib/useGame";
import { KeyButton } from "./controls";
import { teamColor, type Send } from "./Host";
import s from "./host.module.css";

const MEDIA_NAMES: Record<Media["kind"], string> = {
  audio: "Audio clip",
  video: "Video clip",
};

export function CluePanel({
  game,
  clue,
  receivedAt,
  send,
}: {
  game: HostView;
  clue: ActiveClue;
  receivedAt: number;
  send: Send;
}) {
  const { step, playback, media } = clue;
  const out = game.teams.filter((t) => clue.lockedOutTeamIds.includes(t.id));
  const value = money(clue.value);
  const revealed = step.kind === "closed" && step.revealed;
  const pollOpen = clue.poll?.step.kind === "open";

  return (
    <section className={s.clue}>
      <p className={s.clueHeading}>
        {clue.category} · {value}
      </p>
      <p className={s.clueText}>{clue.text}</p>
      <p className={s.answer}>
        <small>Answer</small>
        {clue.answer}
      </p>
      {clue.answerHasMedia && !revealed && (
        <p className={s.hint}>This answer has its own clip. You can play it after the reveal.</p>
      )}

      {media && (
        <div className={s.media}>
          <span>
            {clue.answerHasMedia && revealed && "Answer: "}
            {MEDIA_NAMES[media.kind]}
          </span>
          <KeyButton
            shortcut="P"
            label={playback.playing ? "Pause" : "Play"}
            onPress={() => send({ type: "mediaControl", action: playback.playing ? "pause" : "play" })}
          />
          <button onClick={() => send({ type: "mediaControl", action: "restart" })}>
            Play from start
          </button>
          {!game.tvConnected && <span className={s.warn}>Open the TV window to hear it</span>}
          {playback.error && (
            <p className={s.bad} role="alert">
              {playback.error}
            </p>
          )}
        </div>
      )}

      {clue.poll && (
        <PollControls
          poll={clue.poll}
          canOpen={step.kind === "closed" && step.reason === "correct"}
          playerCount={game.players.length}
          send={send}
        />
      )}

      <Status game={game} clue={clue} receivedAt={receivedAt} />

      <div className={s.actions}>
        {step.kind === "live" && (
          <>
            <KeyButton
              className={s.primary}
              shortcut="T"
              label={step.timer ? "Timer running" : `Start ${game.settings.buzzSeconds}s timer`}
              disabled={step.timer !== null || pollOpen}
              onPress={() => send({ type: "startTimer" })}
            />
            <KeyButton shortcut="S" label="Skip clue" onPress={() => send({ type: "skipClue" })} />
            {out.length === 0 && (
              <button onClick={() => send({ type: "putBackClue" })}>
                Wrong square, put it back
              </button>
            )}
          </>
        )}
        {step.kind === "answering" && (
          <>
            <KeyButton
              className={s.correct}
              shortcut="C"
              label={`Correct, +${value}`}
              onPress={() => send({ type: "judge", correct: true })}
            />
            <KeyButton
              className={s.danger}
              shortcut="X"
              label={`Incorrect, -${value}`}
              onPress={() => send({ type: "judge", correct: false })}
            />
            <KeyButton
              shortcut="T"
              label={step.timer ? "Timer running" : `Start ${game.settings.answerSeconds}s timer`}
              disabled={step.timer !== null}
              onPress={() => send({ type: "startTimer" })}
            />
          </>
        )}
        {step.kind === "closed" && (
          <>
            <KeyButton
              className={step.revealed ? undefined : s.primary}
              shortcut="R"
              label={step.revealed ? "Answer is on the TV" : "Reveal answer"}
              disabled={step.revealed}
              onPress={() => send({ type: "revealAnswer" })}
            />
            <KeyButton
              className={step.revealed ? s.primary : undefined}
              shortcut="B"
              label="Back to board"
              onPress={() => send({ type: "backToBoard" })}
            />
          </>
        )}
        {game.canUndo && (
          <button onClick={() => send({ type: "undoRuling" })}>Undo last ruling</button>
        )}
      </div>

      {out.length > 0 && (
        <p className={s.hint}>Already missed it: {out.map((t) => t.name).join(", ")}</p>
      )}
    </section>
  );
}

function PollControls({
  poll: { question, options, step },
  canOpen,
  playerCount,
  send,
}: {
  poll: Poll;
  canOpen: boolean;
  playerCount: number;
  send: Send;
}) {
  const results = step.kind === "closed" ? pollResults(step.counts) : null;
  return (
    <div className={s.poll}>
      <p>
        <small>Poll</small>
        {question}
      </p>
      {results ? (
        <ul>
          {options.map((option, i) => (
            <li key={i} data-top={results[i]!.top}>
              <span>{option}</span>
              <b>{results[i]!.votes}</b>
              <span>{Math.round(results[i]!.share * 100)}%</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className={s.hint}>{options.join(" · ")}</p>
      )}
      <div className={s.row}>
        {step.kind === "ready" && (
          <KeyButton
            shortcut="O"
            label="Open poll"
            disabled={!canOpen}
            onPress={() => send({ type: "openPoll" })}
          />
        )}
        {step.kind === "open" && (
          <KeyButton
            className={s.primary}
            shortcut="O"
            label="Close poll and show results"
            onPress={() => send({ type: "closePoll" })}
          />
        )}
        {/* No shortcut, because this throws the results away. */}
        {step.kind === "closed" && (
          <button disabled={!canOpen} onClick={() => send({ type: "openPoll" })}>
            Ask again from zero
          </button>
        )}
        {step.kind === "ready" && !canOpen && (
          <span className={s.hint}>You can open it once someone gets this right.</span>
        )}
        {step.kind === "open" && (
          <span>
            {step.votes} of {count(playerCount, "player")} voted
          </span>
        )}
      </div>
    </div>
  );
}

function Status({
  game,
  clue,
  receivedAt,
}: {
  game: HostView;
  clue: ActiveClue;
  receivedAt: number;
}) {
  const { step } = clue;
  const remaining = useCountdown(step.kind === "closed" ? null : step.timer, receivedAt);
  const seconds = remaining === null ? null : <output>{(remaining / 1000).toFixed(1)}</output>;

  if (step.kind === "live") {
    return (
      <p className={s.status}>
        <b>
          {clue.poll?.step.kind === "open"
            ? "Buzzers are off until you close the poll"
            : "Buzzers are live"}
        </b>
        {seconds}
      </p>
    );
  }
  const team = game.teams.find((t) => t.id === step.teamId);
  if (step.kind === "answering") {
    return (
      <p className={s.status} style={teamColor(team)}>
        <b>
          {step.playerName} buzzed for {team?.name}
        </b>
        {step.timeUp ? <span>Time’s up, your call</span> : seconds}
      </p>
    );
  }
  const text = {
    correct: `${team?.name} got it, +${money(clue.value)}`,
    timeUp: "Nobody buzzed in time",
    allMissed: "Every team missed it",
    skipped: "Skipped",
  }[step.reason];
  return (
    <p className={s.status} style={teamColor(team)}>
      <b>{text}</b>
    </p>
  );
}
