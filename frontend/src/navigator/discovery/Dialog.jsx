import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import useBodyScrollLock from "../../hooks/useBodyScrollLock";
import useDialogFocus from "../../hooks/useDialogFocus";

/** A side drawer, or a centred sheet when `wide`. */
export default function Dialog({ title, onClose, wide = false, children, footer }) {
	const ref = useDialogFocus(true);
	useBodyScrollLock(true);
	useEffect(() => {
		const onKey = (event) => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); onClose(); } };
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onClose]);
	return createPortal(
		<div className="dsc-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
			<div ref={ref} className={`dsc dsc-dialog${wide ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby="dsc-dialog-title" tabIndex={-1}>
				<header><h2 id="dsc-dialog-title">{title}</h2><button type="button" className="dsc-icon" onClick={onClose} aria-label="Close"><X size={20} aria-hidden="true" /></button></header>
				<div className="dsc-dialog-body">{children}</div>
				{footer && <footer>{footer}</footer>}
			</div>
		</div>, document.body);
}
