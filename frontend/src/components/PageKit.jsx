import { useEffect, useMemo, useState } from "react";

const CSS = `
.ud-display {
  font-family: "Bricolage Grotesque", sans-serif;
  letter-spacing: -0.02em;
}

.ud-root :is(a, button, summary):focus-visible {
  outline: 3px solid #143621;
  outline-offset: 2px;
  border-radius: 8px;
}

.ud-stamp {
  display: inline-block;
  color: #1b432a;
  border: 3px double #1b432a;
  border-radius: 8px;
  padding: 0.2rem 0.65rem;
  font-family: "ClashDisplay-Bold", "Geist", sans-serif;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  line-height: 1.1;
  transform: rotate(var(--tilt, -8deg));
  mix-blend-mode: multiply;
  opacity: 0.92;
  user-select: none;
  pointer-events: none;
  white-space: nowrap;
}
.ud-slam {
  animation: ud-slam 0.45s cubic-bezier(0.16, 1, 0.3, 1) var(--delay, 0s) both;
}
@keyframes ud-slam {
  0%   { transform: rotate(calc(var(--tilt, -8deg) - 8deg)) scale(1.18); opacity: 0; }
  65%  { transform: rotate(var(--tilt, -8deg)) scale(0.98); opacity: 0.98; }
  100% { transform: rotate(var(--tilt, -8deg)) scale(1); opacity: var(--ink, 0.92); }
}
/* A label rather than ink: nothing underneath shows through it. */
.ud-stamp-solid { --ink: 1; mix-blend-mode: normal; opacity: 1; }
.ud-stamp-bad { color: #be123c; border-color: #be123c; }
.ud-stamp-unsure { color: #92400e; border-color: #b45309; }

.ud-fade-in { animation: ud-fade 0.35s cubic-bezier(0.16, 1, 0.3, 1) both; }
@keyframes ud-fade {
  from { opacity: 0; transform: translateY(8px); }
  to   { opacity: 1; transform: none; }
}
.ud-pop-in { animation: ud-pop 0.35s cubic-bezier(0.16, 1, 0.3, 1) both; }
@keyframes ud-pop {
  0%   { transform: scale(0.92); opacity: 0; }
  100% { transform: scale(1); opacity: 1; }
}
.ud-spin {
  display: inline-block; width: 16px; height: 16px; border-radius: 50%;
  border: 2.5px solid currentColor; border-right-color: transparent;
  animation: ud-rot 0.7s linear infinite;
}
@keyframes ud-rot { to { transform: rotate(360deg); } }

.ud-fold {
  position: absolute; top: -1.5px; right: -1.5px; width: 26px; height: 26px;
  background: linear-gradient(225deg, #E9F0EA calc(50% - .75px), #022c22 calc(50% - .75px), #022c22 calc(50% + .75px), #d3e3d8 calc(50% + .75px));
  border-left: 1.5px solid #022c22; border-bottom: 1.5px solid #022c22;
}

.ud-scrap {
  position: absolute; left: 50%; top: 35%; width: 9px; height: 13px; border-radius: 2px;
  animation: ud-scrap 1.7s cubic-bezier(0.15, 0.7, 0.3, 1) var(--d, 0s) forwards;
}
@keyframes ud-scrap {
  0%   { transform: translate3d(0, 0, 0) rotate(0); opacity: 1; }
  100% { transform: translate3d(var(--dx), var(--dy), 0) rotate(var(--rot)); opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .ud-slam, .ud-fade-in, .ud-pop-in, .ud-scrap { animation: none !important; }
  .ud-scrap { display: none; }
}
`;

export function PageStyles() {
	return <style>{CSS}</style>;
}

export function Stamp({
	children,
	className = "",
	slam = false,
	tilt = -8,
	delay = 0,
}) {
	return (
		<span
			className={`ud-stamp ${slam ? "ud-slam" : ""} ${className}`}
			style={{ "--tilt": `${tilt}deg`, "--delay": `${delay}s` }}
		>
			{children}
		</span>
	);
}

const SCRAP_COLORS = [
	"#065f46",
	"#fde047",
	"#4338ca",
	"#34d399",
	"#ffffff",
	"#f97316",
];

export function Confetti({ burst }) {
	const [expiredBurst, setExpiredBurst] = useState(null);

	useEffect(() => {
		if (!burst) return;
		const t = setTimeout(() => setExpiredBurst(burst), 2400);
		return () => clearTimeout(t);
	}, [burst]);

	const scraps = useMemo(
		() =>
			Array.from({ length: 70 }, (_, i) => ({
				id: i,
				dx: (((i * 37 + burst * 13) % 101) / 100 - 0.5) * 1000,
				dy: 120 + ((i * 43 + burst * 17) % 621),
				rot: ((i * 97 + burst * 29) % 901) - 450,
				d: ((i * 7 + burst) % 16) / 100,
				color: SCRAP_COLORS[i % SCRAP_COLORS.length],
			})),
		[burst],
	);

	if (!burst || expiredBurst === burst) return null;
	return (
		<div
			aria-hidden
			className="pointer-events-none fixed inset-0 z-[60] overflow-hidden"
		>
			{scraps.map((s) => (
				<span
					key={s.id}
					className="ud-scrap"
					style={{
						background: s.color,
						"--dx": `${s.dx}px`,
						"--dy": `${s.dy}px`,
						"--rot": `${s.rot}deg`,
						"--d": `${s.d}s`,
					}}
				/>
			))}
		</div>
	);
}
