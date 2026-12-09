import { useEffect, useState } from 'react';

const COLORS = ['#f59e0b', '#10b981', '#3b82f6', '#ef4444', '#a855f7', '#ec4899'];

export default function ConfettiBurst({ triggerKey }) {
  const [pieces, setPieces] = useState([]);

  useEffect(() => {
    if (!triggerKey) return;
    const next = Array.from({ length: 28 }, (_, i) => ({
      id: `${triggerKey}-${i}`,
      left: `${Math.random() * 100}%`,
      delay: `${Math.random() * 0.35}s`,
      duration: `${1.2 + Math.random() * 0.9}s`,
      color: COLORS[i % COLORS.length],
    }));
    setPieces(next);
    const t = setTimeout(() => setPieces([]), 2400);
    return () => clearTimeout(t);
  }, [triggerKey]);

  if (!pieces.length) return null;

  return (
    <div className="confetti-layer" aria-hidden="true">
      {pieces.map((p) => (
        <span
          key={p.id}
          className="confetti-piece"
          style={{
            left: p.left,
            backgroundColor: p.color,
            animationDelay: p.delay,
            animationDuration: p.duration,
          }}
        />
      ))}
    </div>
  );
}
