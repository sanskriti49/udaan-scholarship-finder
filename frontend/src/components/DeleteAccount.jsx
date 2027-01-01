import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "../hooks/useAuth";
import { deleteAccount } from "../services/authService";

export default function DeleteAccount() {
	const { user, forget } = useAuth();
	const navigate = useNavigate();
	const [open, setOpen] = useState(false);
	const [answer, setAnswer] = useState("");
	const [working, setWorking] = useState(false);
	const [problem, setProblem] = useState(null);
	// The page changes to signed out only once it has closed. Any earlier, and it would send them to sign in again.
	const deleted = useRef(false);
	useEffect(() => () => { if (deleted.current) forget(); }, [forget]);
	const google = user.authProvider === "google";
	if (user.role === "admin") return null;
	const close = () => { setOpen(false); setAnswer(""); setProblem(null); };
	const submit = async (event) => {
		event.preventDefault();
		setWorking(true);
		setProblem(null);
		try {
			await deleteAccount(google ? { email: answer } : { password: answer });
		} catch (error) {
			setProblem(error.response?.data?.message || "We couldn’t delete your account. Please try again.");
			setWorking(false);
			return;
		}
		deleted.current = true;
		localStorage.removeItem("token");
		localStorage.removeItem("user");
		navigate("/", { replace: true });
		toast.success("Your account and everything saved in it are deleted.");
	};
	return (
		<section className={`nva-card st-group ${open ? "" : "st-row"}`} aria-labelledby="delete-title">
			<div>
				<h2 id="delete-title">Delete your account</h2>
				<p>This removes your details, saved scholarships, alerts, searches and research from Udaan. It can’t be undone.</p>
			</div>
			{open ? (
				<form className="st-password" onSubmit={submit}>
					<label className="st-field">{google ? `Type ${user.email} to confirm` : "Your password"}
						<input key={google ? "email" : "password"} type={google ? "email" : "password"} autoComplete={google ? "off" : "current-password"} required value={answer}
							onChange={(event) => setAnswer(event.target.value)} aria-invalid={Boolean(problem) || undefined} />
					</label>
					{problem && <p role="alert" className="st-problem">{problem}</p>}
					<div className="st-actions">
						<button type="submit" className="nva-button is-small st-danger" disabled={working}>{working ? "Deleting…" : "Delete my account for good"}</button>
						<button type="button" className="nva-button is-small is-plain" onClick={close} disabled={working}>Keep my account</button>
					</div>
				</form>
			) : <button type="button" className="nva-button is-small is-plain" onClick={() => setOpen(true)}>Delete account</button>}
		</section>
	);
}
