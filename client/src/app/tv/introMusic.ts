import { useEffect, useRef } from "react";
import type { GameView } from "@/lib/protocol";

/** Quiet enough for the host to talk over. */
const BACKGROUND_VOLUME = 0.25;
const FADE_STEP_MS = 50;
const FADE_STEP = 0.04;
const RETRY_MS = 1000;

/** Loud for the title, quieter once the talking starts, then fades out with the intro. */
export function useIntroMusic(game: GameView | undefined) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const wanted = useRef(false);
  const src = game?.introMusic;
  const intro = game?.phase.kind === "intro" ? game.phase : null;
  const inIntro = intro !== null;
  const volume = !intro?.musicPlaying ? 0 : intro.slide.kind === "title" ? 1 : BACKGROUND_VOLUME;

  // Loads it as soon as there is a clue file, so that it starts on time.
  useEffect(() => {
    if (!src) return;
    const element = new Audio();
    element.loop = true;
    audio.current = element;
    let file = src;
    let position = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      element.src = file;
      element.currentTime = position;
      if (wanted.current) play(element);
    };
    element.ontimeupdate = () => {
      if (element.currentTime) position = element.currentTime; // loading makes it 0
    };
    // If the sound output fails, as a TV's can when it is connecting or waking up,
    // Chrome gives up on everything that is loaded, even if it was not playing.
    element.onerror = () => {
      console.warn("Intro music stopped, trying again:", element.error?.message);
      retry = setTimeout(load, RETRY_MS);
    };
    // Keep the whole file, so that trying again doesn't download it again.
    const download = new AbortController();
    fetch(src, { signal: download.signal })
      .then((response) => (response.ok ? response.blob() : Promise.reject(response.status)))
      .then((blob) => {
        file = URL.createObjectURL(blob);
      })
      .catch((error) => console.warn("Could not download the intro music:", error))
      .finally(() => {
        if (!download.signal.aborted) load();
      });
    return () => {
      audio.current = null;
      download.abort();
      clearTimeout(retry);
      element.onerror = null;
      fade(element, 0);
      if (file !== src) URL.revokeObjectURL(file);
    };
  }, [src]);

  useEffect(() => {
    if (inIntro && audio.current?.currentTime) audio.current.currentTime = 0;
  }, [inIntro]);

  useEffect(() => {
    wanted.current = volume > 0;
    const element = audio.current;
    if (!element) return;
    if (volume > 0 && element.paused) {
      element.volume = volume;
      play(element);
    }
    return fade(element, volume);
  }, [src, volume]);
}

function play(element: HTMLAudioElement) {
  element.play().catch((error: DOMException) => {
    // Loading it again interrupts it, and then carries on.
    if (error.name !== "AbortError") console.warn("Could not play the intro music:", error);
  });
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
