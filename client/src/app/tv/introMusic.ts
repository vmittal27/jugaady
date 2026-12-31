import { useEffect, useRef } from "react";
import type { GameView } from "@/lib/protocol";

/** Quiet enough for the host to talk over. */
const BACKGROUND_VOLUME = 0.25;
const FADE_STEP_MS = 50;
const FADE_STEP = 0.04;

/** Loud for the title, quieter once the talking starts, then fades out with the intro. */
export function useIntroMusic(game: GameView | undefined) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const src = game?.introMusic;
  const intro = game?.phase.kind === "intro" ? game.phase : null;
  const inIntro = intro !== null;
  const volume = !intro?.musicPlaying ? 0 : intro.slide.kind === "title" ? 1 : BACKGROUND_VOLUME;

  // Loads it as soon as there is a clue file, so that it starts on time.
  useEffect(() => {
    if (!src) return;
    const element = new Audio(src);
    element.preload = "auto";
    element.loop = true;
    audio.current = element;
    return () => {
      audio.current = null;
      fade(element, 0);
    };
  }, [src]);

  useEffect(() => {
    if (inIntro && audio.current?.currentTime) audio.current.currentTime = 0;
  }, [inIntro]);

  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    if (volume > 0 && element.paused) {
      element.volume = volume;
      element.play().catch((error) => console.warn("Could not play the intro music:", error));
    }
    return fade(element, volume);
  }, [src, volume]);
}

/** Pauses once it is silent. Returns a function that stops the fade where it is. */
function fade(element: HTMLAudioElement, to: number) {
  const timer = setInterval(() => {
    const gap = to - element.volume;
    element.volume = Math.abs(gap) <= FADE_STEP ? to : element.volume + Math.sign(gap) * FADE_STEP;
    if (element.volume !== to) return;
    clearInterval(timer);
    if (to === 0) element.pause();
  }, FADE_STEP_MS);
  return () => clearInterval(timer);
}
