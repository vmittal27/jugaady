import { useEffect, useRef, useState } from "react";
import type { Media, Playback } from "@/lib/protocol";
import { mediaUrl } from "./media";
import s from "./tv.module.css";

export function ClueMedia({
  media,
  playback: { playing, restarts },
  onEnded,
  onError,
}: {
  media: Media;
  playback: Playback;
  onEnded: () => void;
  onError: (message: string) => void;
}) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [src] = useState(() => mediaUrl(media.src)); // changing it would stop the clip
  const seenRestarts = useRef(restarts);

  useEffect(() => {
    const el = ref.current!;
    if (seenRestarts.current !== restarts) {
      seenRestarts.current = restarts;
      el.currentTime = 0;
    }
    if (!playing) {
      el.pause();
      return;
    }
    if (el.error) {
      const position = el.currentTime;
      el.load();
      el.currentTime = position;
    }
    el.play().catch((error: DOMException) => {
      if (error.name === "NotAllowedError") {
        onError("The browser blocked the sound. Click the TV window once, then press play.");
      }
      // Load failures arrive through the element's error event instead.
    });
    // The callbacks are new on every render and must not restart playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, restarts]);

  const props = {
    ref,
    src,
    preload: "auto",
    onEnded,
    onError: () =>
      onError(
        ref.current?.error?.code === MediaError.MEDIA_ERR_DECODE
          ? "The TV could not play the sound. Check its sound output, then press play again."
          : `Could not load ${media.src}`,
      ),
  };
  if (media.kind === "video") return <video {...props} className={s.video} playsInline />;
  return (
    <>
      <audio {...props} />
      <div className={s.soundBars} data-playing={playing} aria-hidden>
        {Array.from({ length: 9 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
    </>
  );
}
