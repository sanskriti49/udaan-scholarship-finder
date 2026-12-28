import { useState } from "react";

const LONG = 150;

/** A question as it was asked. A long one starts at two lines, and screen readers always get all of it. */
export default function AskedQuestion({ text, as: Tag = "p", className = "" }) {
	const [open, setOpen] = useState(false), long = text.length > LONG;
	return (
		<>
			<Tag className={`${className}${long && !open ? " is-clamped" : ""}`}>{text}</Tag>
			{long && <button type="button" className="nva-text nva-reveal" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show full question"}</button>}
		</>
	);
}
