import { useEffect, useState } from "react";

const RETRY_MS = 2000;

/** Files that are downloaded, or on their way, by their address on the server. */
const files = new Map<string, { ready: Promise<string>; url?: string }>();

/**
 * Downloads a file once, and gives a URL that plays it from memory. Keeps trying while
 * the network is down, and only fails if the file does not exist.
 */
export function fetchMedia(src: string): Promise<string> {
  const known = files.get(src);
  if (known) return known.ready;
  const file: { ready: Promise<string>; url?: string } = {
    ready: download(src, () => files.get(src) === file).then((url) => (file.url = url)),
  };
  files.set(src, file);
  return file.ready;
}

async function download(src: string, isWanted: () => boolean): Promise<string> {
  for (;;) {
    try {
      const response = await fetch(src);
      if (response.ok) return URL.createObjectURL(await response.blob());
      if (response.status < 500) break;
    } catch {
      // The network is down.
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    if (!isWanted()) break;
  }
  throw new Error(`Could not download ${src}`);
}

/** The copy in memory, or the server's if that is not here yet. */
export const mediaUrl = (src: string) => files.get(src)?.url ?? src;

/**
 * Downloads everything the game will play, one file at a time, so that clips start at
 * once and don't depend on the network. Returns how many files are here.
 */
export function usePreload(media: string[] = []): number {
  const [loaded, setLoaded] = useState(0);
  const list = media.join("\n");
  useEffect(() => {
    // Otherwise each font waits for the first text that uses it. The optional ones fail.
    for (const font of document.fonts) font.load().catch(() => {});
  }, []);
  useEffect(() => {
    const wanted = list ? list.split("\n") : [];
    let stopped = false;
    for (const [src, { url }] of files) {
      if (wanted.includes(src)) continue;
      files.delete(src);
      if (url) URL.revokeObjectURL(url);
    }
    const run = async () => {
      setLoaded(0);
      for (const src of wanted) {
        const here = await fetchMedia(src).then(
          () => true,
          (error) => console.warn(error),
        );
        if (stopped) return;
        if (here) setLoaded((n) => n + 1);
      }
    };
    void run();
    return () => {
      stopped = true;
    };
  }, [list]);
  return loaded;
}
