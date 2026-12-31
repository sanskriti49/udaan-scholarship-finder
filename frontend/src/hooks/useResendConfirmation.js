import { useState } from "react";
import { toast } from "sonner";
import { resendConfirmation } from "../services/authService";

export function useResendConfirmation() {
	const [sending, setSending] = useState(false);
	const resend = async () => {
		setSending(true);
		try {
			const { alreadyConfirmed } = await resendConfirmation();
			toast.success(alreadyConfirmed ? "Your email is already confirmed." : "Sent. Look in your inbox and your spam folder.");
		} catch (error) {
			toast.error(error.response?.data?.message || "We couldn’t send that email. Please try again.");
		} finally { setSending(false); }
	};
	return { sending, resend };
}
