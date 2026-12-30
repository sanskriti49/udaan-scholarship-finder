import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import AuthPage from "../components/AuthPage";
import { authButton, authInput, authLink } from "../components/authStyles";
import { useAuth } from "../hooks/useAuth";
import { useLinkToken } from "../hooks/useLinkToken";
import { resetPassword } from "../services/authService";

export default function ResetPassword() {
	const token = useLinkToken(), navigate = useNavigate(), { adopt } = useAuth();
	const [password, setPassword] = useState("");
	const [shown, setShown] = useState(false);
	const [saving, setSaving] = useState(false);
	const [problem, setProblem] = useState("");
	const [expired, setExpired] = useState(!token);
	const submit = async (event) => {
		event.preventDefault();
		setSaving(true);
		setProblem("");
		try {
			adopt(await resetPassword(token, password));
			toast.success("Your new password is saved, and you’re signed in.");
			navigate("/", { replace: true });
		} catch (error) {
			const answer = error.response?.data;
			if (answer?.error?.code === "LINK_EXPIRED") setExpired(true);
			else setProblem(answer?.message || "We couldn’t reach Udaan. Check your connection and try again.");
			setSaving(false);
		}
	};
	if (expired) return (
		<AuthPage title="This link doesn’t work any more.">
			<p>Links work once, for one hour. You can ask for a new one.</p>
			<Link className={authButton} to="/forgot-password">Send me a new link</Link>
			<p><Link className={authLink} to="/login">Back to sign in</Link></p>
		</AuthPage>
	);
	return (
		<AuthPage title="Set a new password.">
			<p>This signs you out everywhere else.</p>
			<form onSubmit={submit} className="space-y-4">
				<div className="space-y-1.5">
					<label htmlFor="reset-password" className="block font-semibold">New password</label>
					<input id="reset-password" type={shown ? "text" : "password"} autoComplete="new-password" required minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} className={authInput} aria-describedby={problem ? "reset-hint reset-problem" : "reset-hint"} />
					<p id="reset-hint" className="text-sm">At least 8 characters.</p>
					<label className="flex items-center gap-2 min-h-11 cursor-pointer"><input type="checkbox" className="size-4" checked={shown} onChange={(event) => setShown(event.target.checked)} /> Show password</label>
				</div>
				{problem && <p id="reset-problem" role="alert" className="text-rose-700 font-medium">{problem}</p>}
				<button type="submit" className={authButton} disabled={saving}>{saving ? "Saving…" : "Save new password"}</button>
			</form>
		</AuthPage>
	);
}
