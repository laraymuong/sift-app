import { useEffect, useState } from "react";
import { fmt } from "./api";
import { Layers } from "lucide-react";

const preference = matchMedia("(prefers-reduced-motion: reduce)");
export function Intro({ done }: { done: () => void }) {
  useEffect(() => {
    if (preference.matches) {
      done();
      return;
    }
    const timer = window.setTimeout(done, 1400);
    window.addEventListener("keydown", done);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", done);
    };
  }, [done]);
  return (
    <div
      className="intro"
      aria-hidden
      onPointerDown={done}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) done();
      }}
    >
      <Layers size={116} strokeWidth={2.15} />
    </div>
  );
}

// One clock per visible panel keeps all its values and bars in sync.
export function useRise(ready: boolean, duration = 1050) {
  const [ratio, setRatio] = useState(preference.matches ? 1 : 0);
  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    const start = performance.now();
    const draw = (now: number) => {
      const t = preference.matches
        ? 1
        : Math.max(0, Math.min(1, (now - start) / duration));
      setRatio(t * t * (3 - 2 * t));
      if (t < 1) frame = requestAnimationFrame(draw);
    };
    const skip = () => {
      if (preference.matches) {
        cancelAnimationFrame(frame);
        setRatio(1);
      }
    };
    preference.addEventListener("change", skip);
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      preference.removeEventListener("change", skip);
    };
  }, [ready, duration]);
  return ratio;
}
export function risingSize(value: number, ratio: number) {
  const k =
    value > 0 ? Math.min(5, Math.floor(Math.log(value) / Math.log(1024))) : 0;
  return (
    fmt((value * ratio) / 1024 ** k, 1) +
    " " +
    ["B", "KB", "MB", "GB", "TB", "PB"][k]
  );
}
