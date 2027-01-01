import { useState } from "react";
import { GoogleOAuthProvider, useGoogleLogin } from "@react-oauth/google";
import { toast } from "sonner";
import { useAuth } from "../hooks/useAuth";
import { linkGoogle } from "../services/authService";

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID;

function ConnectForm() {
	const { user, adopt } = useAuth();
	const [open, setOpen] = useState(false);
	const [password, setPassword] = useState("");
	const [working, setWorking] = useState(false);
	const [problem, setProblem] = useState(null);
	const stop = (text) => { setProblem(text); setWorking(false); };
	const askGoogle = useGoogleLogin({
		hint: user.email,
		onSuccess: async ({ access_token: credential }) => {
			try {
				adopt(await linkGoogle(credential, password));
				toast.success("Google is connected. You can sign in either way now.");
			} catch (error) {
				stop(error.response?.data?.message || "We couldn’t connect Google. Please try again.");
			}
		},
		onError: () => stop("Google didn’t finish signing you in. Please try again."),
		onNonOAuthError: () => stop("The Google window was closed or blocked. Please try again."),
	});
	if (!open) return <button type="button" className="nva-button is-small is-plain st-next" onClick={() => setOpen(true)}>Connect Google</button>;
	return (
		<form className="st-password" onSubmit={(event) => { event.preventDefault(); setWorking(true); setProblem(null); askGoogle(); }}>
			<label className="st-field">Your Udaan password
				<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
			</label>
			<p>Then choose the Google account for {user.email}.</p>
			{problem && <p role="alert" className="st-problem">{problem}</p>}
			<div className="st-actions">
				<button type="submit" className="nva-button is-small" disabled={working}>{working ? "Waiting for Google…" : "Continue with Google"}</button>
				<button type="button" className="nva-button is-small is-plain" onClick={() => { setOpen(false); setPassword(""); setWorking(false); setProblem(null); }}>Cancel</button>
			</div>
		</form>
	);
}

/** For students who signed up with a password. Google must give the same email address. */
export default function ConnectGoogle() {
	return CLIENT_ID ? <GoogleOAuthProvider clientId={CLIENT_ID}><ConnectForm /></GoogleOAuthProvider> : null;
}
