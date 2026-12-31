import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AuthPage from "../components/AuthPage";
import { authButton } from "../components/authStyles";
import { useAuth } from "../hooks/useAuth";
import { useLinkToken } from "../hooks/useLinkToken";
import { confirmEmail } from "../services/authService";

export default function ConfirmEmail() {
	const token = useLinkToken(), { user, adopt } = useAuth();
	const [state, setState] = useState(token ? "checking" : "expired");
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		if (!token) return;
		let live = true;
		confirmEmail(token).then(() => live && setState("done")).catch((error) => live && setState(error.response?.data?.error?.code === "LINK_EXPIRED" ? "expired" : "offline"));
		return () => { live = false; };
	}, [token, attempt]);
	useEffect(() => {
		if (state === "done" && user && user.emailVerified === false) adopt({ user: { ...user, emailVerified: true, canConfirmEmail: false } });
	}, [state, user, adopt]);

	if (state === "checking") return <AuthPage title="Confirming your email…"><p role="status">This can take a minute if Udaan has been quiet for a while.</p></AuthPage>;
	if (state === "done") return (
		<AuthPage title="Your email is confirmed.">
			<p role="status">We can now write to you before a last date.</p>
			<Link className={authButton} to={user ? "/scholarships" : "/login"}>{user ? "See scholarships" : "Sign in"}</Link>
		</AuthPage>
	);
	if (state === "offline") return (
		<AuthPage title="We couldn’t check that just now.">
			<p role="alert">Check your connection and try again. Your link still works.</p>
			<button type="button" className={authButton} onClick={() => { setState("checking"); setAttempt((n) => n + 1); }}>Try again</button>
		</AuthPage>
	);
	return (
		<AuthPage title="This link doesn’t work any more.">
			<p>Links work for 48 hours. {user ? "You can ask for a new one in your settings." : "Sign in and you can ask for a new one."}</p>
			<Link className={authButton} to={user ? "/settings?tab=security" : "/login?redirect=%2Fsettings%3Ftab%3Dsecurity"}>{user ? "Open settings" : "Sign in"}</Link>
		</AuthPage>
	);
}
