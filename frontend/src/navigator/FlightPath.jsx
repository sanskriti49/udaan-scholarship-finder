/** Udaan means flight, so a paper plane marks how far along something is. Decorative: the words beside it say the same. */
export function PaperPlane({ size = 26, className = "" }) {
	return (
		<svg className={className} width={size} height={size} viewBox="0 0 40 40" fill="none" stroke="#193d34" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
			<path d="M4 17 36 5 25 35l-7-12Z" fill="#fffdf2" />
			<path d="M36 5 18 23l-2 10 5-5" fill="#c5b9f2" />
		</svg>
	);
}

/** A looping trail for page headers. */
export function PlaneTrail({ className = "" }) {
	return (
		<svg className={className} viewBox="0 0 220 120" fill="none" stroke="#193d34" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
			<path d="M4 104c42 10 78-8 88-38 8-26-24-32-28-10-4 26 44 34 92-14" strokeDasharray="2 8" />
			<g transform="translate(152 8) rotate(6)">
				<path d="M4 20 46 4 32 44l-9-16Z" fill="#fffdf2" />
				<path d="M46 4 23 28l-2 13 6-7" fill="#c5b9f2" />
			</g>
		</svg>
	);
}
