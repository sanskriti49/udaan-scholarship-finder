import { useState } from "react";
import { X } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useResendConfirmation } from "../hooks/useResendConfirmation";

const HIDDEN = "udaan-confirm-email-hidden";
const wasHidden = () => { try { return sessionStorage.getItem(HIDDEN) === "1"; } catch { return false; } };

/** Reminders by email wait until the address is confirmed, so students are told. Closing it lasts for this visit. */
export default function ConfirmEmailNotice() {
	const { user } = useAuth();
	const { sending, resend } = useResendConfirmation();
	const [hidden, setHidden] = useState(wasHidden);
	if (!user?.canConfirmEmail || hidden) return null;
	const hide = () => { try { sessionStorage.setItem(HIDDEN, "1"); } catch { /* It just comes back on the next page load. */ } setHidden(true); };
	return (
		<aside aria-label="Confirm your email" className="bg-yellow-100 border-b border-emerald-950/15 text-emerald-950">
			<div className="max-w-6xl mx-auto flex items-start sm:items-center gap-3 px-5 py-2.5 text-[15px] leading-relaxed">
				<p className="flex-1 min-w-0">Confirm your email to get reminders before a last date. We sent a link to <strong className="break-all">{user.email}</strong>.{" "}
					<button type="button" className="font-semibold underline cursor-pointer disabled:opacity-60" onClick={resend} disabled={sending}>{sending ? "Sending…" : "Send it again"}</button></p>
				<button type="button" aria-label="Hide this message" className="shrink-0 grid place-items-center size-9 rounded-lg hover:bg-yellow-200 cursor-pointer" onClick={hide}><X size={18} aria-hidden="true" /></button>
			</div>
		</aside>
	);
}
