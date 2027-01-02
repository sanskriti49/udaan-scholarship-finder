import { useEffect, useRef } from "react";
import { reducedMotion } from "../utils/motionPreferences";

/**
 * Paper kites over the home page search. The first one is tied to the search button.
 * `wide` and `narrow` are [x, y, width]: x and y are shares of the sky, width is in pixels.
 * `end` is where the other strings leave the sky, so nobody else's string crosses the words.
 */
const KITES = [
	{ id: "ours", wide: [0.8, 0.31, 250], narrow: [0.7, 0.13, 124], tilt: 13, pace: 0.55, drift: 13 },
	{ id: "moon", wide: [0.945, 0.13, 92], narrow: [0.93, 0.05, 44], end: { wide: [1.05, 0.6], narrow: [1.06, 0.3] }, tilt: 22, pace: 0.8, drift: 9 },
	{ id: "band", wide: [0.955, 0.55, 62], narrow: [0.27, 0.085, 54], end: { wide: [1.05, 0.84], narrow: [-0.06, 0.2] }, tilt: -12, pace: 0.7, drift: 8 },
];
const RISE_MS = 1500;
const mix = (from, to, share) => from + (to - from) * share;

const PAPER = "M0-46 50-4 0 50-50-4Z";
const PATTERNS = {
	ours: <><path d={PAPER} fill="var(--pink)" /><path d="M0-46 50-4 0 50Z" fill="var(--marigold)" /></>,
	moon: <><path d={PAPER} fill="var(--leaf)" /><circle cy="-2" r="17" fill="var(--paper)" /></>,
	band: <><path d={PAPER} fill="var(--saffron)" /><path d="M-50-4 0 50 50-4 0 16Z" fill="var(--paper)" /></>,
};
const FINS = { ours: "var(--ink)", moon: "var(--marigold)", band: "var(--pink)" };

export default function KiteSky({ knotRef }) {
	const sky = useRef(null);

	useEffect(() => {
		const svg = sky.current, hero = svg.parentElement, knot = knotRef.current, button = knot.closest("button");
		const parts = KITES.map(({ id }) => ({ kite: svg.querySelector(`[data-kite="${id}"]`), string: svg.querySelector(`[data-string="${id}"]`) }));
		const still = reducedMotion();
		const wind = { x: 0, y: 0, toX: 0, toY: 0 };
		let pull = 0, pullTo = 0, frame = 0, began = null;

		function draw(now) {
			began ??= now;
			const box = svg.getBoundingClientRect(), tied = knot.getBoundingClientRect(), narrow = box.width < 760, time = still ? 0 : now / 1000;
			wind.x = mix(wind.x, wind.toX, 0.04);
			wind.y = mix(wind.y, wind.toY, 0.04);
			pull = mix(pull, pullTo, 0.12);

			KITES.forEach(({ wide, narrow: small, end, tilt, pace, drift }, index) => {
				const [x, y, width] = narrow ? small : wide, { kite, string } = parts[index];
				const size = narrow ? width : width * Math.min(1, box.width / 1280);
				const away = end && (narrow ? end.narrow : end.wide);
				const endX = away ? away[0] * box.width : tied.left - box.left + tied.width / 2;
				const endY = away ? away[1] * box.height : tied.top - box.top + tied.height / 2;
				const share = still ? 1 : Math.min(1, Math.max(0, (now - began - index * 140) / RISE_MS)), risen = 1 - (1 - share) ** 3;
				const swing = Math.sin(time * pace + index * 2), bob = Math.cos(time * pace * 1.4 + index);
				const reach = narrow ? 0.5 : 1, tug = end ? 0 : pull;
				const kiteX = mix(endX, x * box.width + (swing * drift + wind.x * size * 0.16) * reach, risen);
				const kiteY = mix(endY, y * box.height + (bob * drift * 0.6 + wind.y * size * 0.1 + tug * 26) * reach, risen);
				const angle = tilt + swing * 4 + wind.x * 7 - tug * 9;

				kite.setAttribute("transform", `translate(${kiteX.toFixed(1)} ${kiteY.toFixed(1)}) rotate(${angle.toFixed(2)}) scale(${(size / 100 * mix(0.3, 1, risen)).toFixed(3)})`);
				// A pulled string is a straighter string.
				const slack = (1 - tug * 0.8) * (narrow ? 0.1 : 0.17) * Math.hypot(kiteX - endX, kiteY - endY);
				const bendX = narrow && !end ? box.width * 1.02 : mix(kiteX, endX, 0.5) + slack * (end ? -0.3 : 0.9);
				string.setAttribute("d", `M${kiteX.toFixed(1)} ${kiteY.toFixed(1)}Q${bendX.toFixed(1)} ${(mix(kiteY, endY, 0.55) + slack * 0.5).toFixed(1)} ${endX.toFixed(1)} ${endY.toFixed(1)}`);
			});
			svg.style.opacity = 1;
		}

		const redraw = () => draw(performance.now());
		const resize = new ResizeObserver(redraw);
		resize.observe(hero);
		resize.observe(button);
		if (still) return () => resize.disconnect();

		const loop = (now) => { draw(now); frame = requestAnimationFrame(loop); };
		const inView = new IntersectionObserver(([entry]) => {
			cancelAnimationFrame(frame);
			if (entry.isIntersecting) frame = requestAnimationFrame(loop);
		});
		inView.observe(hero);

		const blow = (event) => {
			if (event.pointerType !== "mouse") return;
			const box = hero.getBoundingClientRect();
			wind.toX = (event.clientX - box.left) / box.width * 2 - 1;
			wind.toY = (event.clientY - box.top) / box.height * 2 - 1;
		};
		const calm = () => { wind.toX = 0; wind.toY = 0; };
		const tighten = () => { pullTo = 1; };
		const release = () => { pullTo = 0; };
		const listeners = [[hero, "pointermove", blow], [hero, "pointerleave", calm], [button, "pointerenter", tighten], [button, "pointerleave", release], [button, "focus", tighten], [button, "blur", release]];
		listeners.forEach(([target, type, run]) => target.addEventListener(type, run));
		return () => {
			cancelAnimationFrame(frame);
			resize.disconnect();
			inView.disconnect();
			listeners.forEach(([target, type, run]) => target.removeEventListener(type, run));
		};
	}, [knotRef]);

	return (
		<svg ref={sky} className="kite-sky" aria-hidden="true" focusable="false">
			{KITES.map(({ id }) => <path key={id} data-string={id} className="kite-string" />)}
			{KITES.map(({ id }) => (
				<g key={id} data-kite={id}>
					<path d="M0 42-11 62H11Z" fill={FINS[id]} />
					{PATTERNS[id]}
					<path d="M0-46V50M-50-4Q0-47 50-4" className="kite-sticks" />
				</g>
			)).reverse()}
		</svg>
	);
}
