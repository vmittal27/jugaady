import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Centers text in its box at the largest size that fits, up to `max` stage units. */
export function Fit({
  max,
  className,
  children,
}: {
  max: number;
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const fit = () => {
      if (!box.current || !text.current) return;
      const { clientHeight } = box.current;
      const el = text.current;
      const unit = Math.min(innerWidth, (innerHeight * 16) / 9) / 1920;
      let low = 4;
      let high = Math.max(low, max * unit);
      for (let i = 0; i < 12; i++) {
        const size = i === 0 ? high : (low + high) / 2;
        el.style.fontSize = `${size}px`;
        const fits = el.offsetHeight <= clientHeight && el.scrollWidth <= el.clientWidth;
        if (fits && i === 0) return;
        if (fits) low = size;
        else high = size;
      }
      el.style.fontSize = `${low}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box.current!);
    document.fonts.addEventListener("loadingdone", fit);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", fit);
    };
  }, [max, children]);

  return (
    <div
      ref={box}
      className={className}
      style={{ display: "flex", alignItems: "center", overflow: "hidden" }}
    >
      <div
        ref={text}
        style={{
          width: "100%",
          textAlign: "center",
          textWrap: "balance",
          // Set here, not on the box, so em offsets follow the fitted size.
          textShadow: "var(--fit-shadow)",
        }}
      >
        {children}
      </div>
    </div>
  );
}
