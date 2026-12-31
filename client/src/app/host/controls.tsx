import { useEffect, useRef, useState } from "react";
import s from "./host.module.css";

export function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className={s.stepper} role="group" aria-label={label}>
      <span>{label}</span>
      <button aria-label="Decrease" disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <output>{value}</output>
      <button aria-label="Increase" disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}

/** Asks once more before doing something that can't be undone. */
export function ConfirmButton({
  label,
  confirm,
  onConfirm,
}: {
  label: string;
  confirm: string;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className={s.row}>
      <button autoFocus onClick={() => setAsking(false)}>
        Cancel
      </button>
      <button
        className={s.danger}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirm}
      </button>
    </span>
  );
}

const ARROWS: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→" };

/** A button that also has a one-key shortcut, shown on the button. */
export function KeyButton({
  shortcut,
  label,
  className,
  disabled = false,
  onPress,
}: {
  shortcut: string;
  label: string;
  className?: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const press = useRef(onPress);
  press.current = onPress;
  useEffect(() => {
    if (disabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.target as HTMLElement).closest("input, select")) return;
      if ((ARROWS[event.key] ?? event.key.toUpperCase()) === shortcut) press.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut, disabled]);
  return (
    <button
      className={`${s.keyButton} ${className ?? ""}`}
      disabled={disabled}
      aria-keyshortcuts={shortcut}
      onClick={onPress}
    >
      {label} <kbd>{shortcut}</kbd>
    </button>
  );
}
