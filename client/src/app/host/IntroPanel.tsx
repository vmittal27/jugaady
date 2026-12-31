import type { HostView, Slide } from "@/lib/protocol";
import { KeyButton } from "./controls";
import type { Send } from "./Host";
import s from "./host.module.css";

const KIND_NAMES: Record<Slide["kind"], string> = {
  title: "Title",
  rule: "How to play",
  transition: "On to the categories",
  category: "Category",
};

/** Has the slide's words too, so the host can read them out from here. */
export function IntroPanel({
  game,
  slide,
  send,
}: {
  game: HostView;
  slide: Slide;
  send: Send;
}) {
  const { index, count, kind, title, text } = slide;
  const { introMusic, settings } = game;
  const { playIntroMusic } = settings;
  const last = index === count - 1;
  const end = () => send({ type: "endIntro" });
  return (
    <section className={s.clue}>
      <p className={s.clueHeading}>
        Intro, slide {index + 1} of {count} · {KIND_NAMES[kind]}
      </p>
      <p className={s.answer}>{title}</p>
      {text && <p className={s.clueText}>{text}</p>}
      {!text && <p className={s.hint}>This category has no instructions in the clue file.</p>}
      <div className={`${s.actions} ${s.atBottom}`}>
        <KeyButton
          shortcut="←"
          label="Back"
          disabled={index === 0}
          onPress={() => send({ type: "showSlide", index: index - 1 })}
        />
        <KeyButton
          className={s.primary}
          shortcut="→"
          label={last ? "Go to the board" : "Next"}
          onPress={() => (last ? end() : send({ type: "showSlide", index: index + 1 }))}
        />
        {!last && <button onClick={end}>Skip intro</button>}
        {introMusic && (
          <KeyButton
            shortcut="M"
            label={playIntroMusic ? "Stop music" : "Play music"}
            onPress={() =>
              send({
                type: "updateSettings",
                settings: { ...settings, playIntroMusic: !playIntroMusic },
              })
            }
          />
        )}
      </div>
    </section>
  );
}
