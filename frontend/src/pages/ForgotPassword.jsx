import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AuthPage from "../components/AuthPage";
import { authButton, authInput, authLink } from "../components/authStyles";
import { requestPasswordReset } from "../services/authService";

export default function ForgotPassword() {
	const [searchParams] = useSearchParams();
	const [email, setEmail] = useState(searchParams.get("email") || "");
	const [state, setState] = useState("ready");
	const [problem, setProblem] = useState("");
	const submit = async (event) => {
		event.preventDefault();
		setState("sending");
		setProblem("");
		try {
			await requestPasswordReset(email.trim());
			setState("sent");
		} catch (error) {
			setProblem(error.response?.data?.message || "We couldn’t reach Udaan. Check your connection and try again.");
			setState("ready");
		}
	};
	if (state === "sent") return (
		<AuthPage title="Check your email.">
			<p role="status">If there’s an account for <strong className="break-all">{email.trim()}</strong>, we’ve sent it a link. It works for one hour.</p>
			<p>Nothing after a few minutes? Look in your spam folder, or check the address and try again.</p>
			<button type="button" className={authButton} onClick={() => setState("ready")}>Try again</button>
			<p><Link className={authLink} to="/login">Back to sign in</Link></p>
		</AuthPage>
	);
	return (
		<AuthPage title="Forgot your password?">
			<p>Enter the email you signed up with. We’ll send you a link to set a new one.</p>
			<form onSubmit={submit} className="space-y-4">
				<div className="space-y-1.5">
					<label htmlFor="forgot-email" className="block font-semibold">Email address</label>
					<input id="forgot-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} className={authInput} aria-describedby={problem ? "forgot-problem" : undefined} />
				</div>
				{problem && <p id="forgot-problem" role="alert" className="text-rose-700 font-medium">{problem}</p>}
				<button type="submit" className={authButton} disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send me a link"}</button>
			</form>
			<p><Link className={authLink} to="/login">Back to sign in</Link></p>
		</AuthPage>
	);
}
