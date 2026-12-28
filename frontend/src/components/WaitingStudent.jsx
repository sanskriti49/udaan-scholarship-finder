import { useId } from "react";
import "./waiting-student.css";

const INK = "#193D34", HAIR = "#4A3B35", SKIN = "#F6CFAE", CREAM = "#FFFBF1";

/** A student at their laptop. `waiting` works away contentedly, `worried` has noticed that something went wrong. */
export default function WaitingStudent({ size = 132, mood = "waiting", className = "" }) {
	const worried = mood === "worried", clip = `ws-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
	const eye = (x) => (
		<g className="ws-eye">
			<ellipse cx={x} cy="56" rx="4.300" ry="5.400" fill={INK} />
			<circle cx={x + 1.500} cy="53.700" r="1.700" fill="#fff" />
			<circle cx={x - 1.500} cy="58.200" r=".8" fill="#fff" />
		</g>
	);
	return (
		<svg className={`waiting-student is-${mood} ${className}`} width={size} height={size * 0.86} viewBox="0 0 160 138" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
			<defs><clipPath id={clip}><path d="M0 0H160V128H0Z" /></clipPath></defs>
			<ellipse cx="80" cy="74" rx="66" ry="54" fill={worried ? "#FBE3D8" : "#FFE9A8"} />
			<g clipPath={`url(#${clip})`}>
				<g className="ws-body">
					{/* hair behind the shoulders */}
					<path d="M49 48C46 68 45 83 50 94C60 99 100 99 110 94C115 83 114 68 111 48Z" fill={HAIR} stroke={INK} strokeWidth="2.400" />
					<path d="M33 130C33 101 47 88 66 85H94C113 88 127 101 127 130Z" fill="#7FC2A0" stroke={INK} strokeWidth="2.400" />
					<path d="M71 76V87C74 93 86 93 89 87V76Z" fill="#E9B892" stroke={INK} strokeWidth="2.200" />
					<path d="M65 86C69 98 91 98 95 86" stroke={INK} strokeWidth="2.200" />
				</g>
				<g className="ws-head">
					<path d="M53 48C53 32 64 25 80 25C96 25 107 32 107 48V56C107 73 95 82 80 82C65 82 53 73 53 56Z" fill={SKIN} stroke={INK} strokeWidth="2.400" />
					<path d="M50 58C45 34 58 17 80 17C102 17 115 34 110 58C106 53 104 47 103 41C92 42 80 38 73 31C70 40 62 46 56 47C55 51 53 55 50 58Z" fill={HAIR} stroke={INK} strokeWidth="2.400" />
					<path d="M66 23C71 20 77 19 82 20" stroke="#7A655B" strokeWidth="2.400" />
					<rect x="96" y="27" width="16" height="6.500" rx="3.200" transform="rotate(38 104 30)" fill="#FF8F78" stroke={INK} strokeWidth="1.900" />
					{eye(69)}{eye(91)}
					{worried ? <path d="M63 47L73 44M97 47L87 44" stroke={INK} strokeWidth="2.200" /> : <path d="M64 45C67 42.500 71 42.500 74 44.500M86 44.500C89 42.500 93 42.500 96 45" stroke={INK} strokeWidth="2.200" />}
					<ellipse cx="61" cy="65" rx="4.400" ry="2.600" fill="#FF9AA8" opacity=".75" /><ellipse cx="99" cy="65" rx="4.400" ry="2.600" fill="#FF9AA8" opacity=".75" />
					{worried ? <path d="M75 71.500C78 68.500 82 68.500 85 71.500" stroke={INK} strokeWidth="2.200" /> : <path d="M73 66.500C75 74.500 85 74.500 87 66.500Z" fill="#8B3A4A" stroke={INK} strokeWidth="2" />}
				</g>
				{/* sleeves reach the keyboard behind the screen */}
				<path d="M40 128C40 114 43 106 50 103M120 128C120 114 117 106 110 103" stroke={INK} strokeWidth="2.200" />
			</g>
			<g>
				<rect x="49" y="88" width="62" height="34" rx="4.500" fill="#D9D6FF" stroke={INK} strokeWidth="2.400" />
				{worried
					? <path d="M80 97V106M80 112V112.200" stroke={INK} strokeWidth="3.200" />
					: <g fill={INK}>{[68, 80, 92].map((x) => <circle key={x} className="ws-dot" cx={x} cy="105" r="3.200" />)}</g>}
				<path d="M41 122H119C119 126 116 128 112 128H48C44 128 41 126 41 122Z" fill={CREAM} stroke={INK} strokeWidth="2.400" />
			</g>
			<g>
				<path className="ws-steam" d="M133 99C130 96 136 94 133 90M139 99C136 96 142 94 139 90" stroke="#7E9B8C" strokeWidth="2" />
				<path d="M144 109H147C152 109 152 118 146 118H144" stroke={INK} strokeWidth="2.200" />
				<path d="M127 104H145V121C145 125 142 128 138 128H134C130 128 127 125 127 121Z" fill="#FF8F78" stroke={INK} strokeWidth="2.400" />
			</g>
			<path d="M14 128H152" stroke={INK} strokeWidth="2.600" />
		</svg>
	);
}
