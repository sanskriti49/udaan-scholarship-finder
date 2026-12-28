import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Bell, Download, Shield, User } from "lucide-react";
import { toast } from "sonner";
import AlertPreferences from "../components/AlertPreferences";
import ProfileForm from "../components/ProfileForm";
import { useAuth } from "../hooks/useAuth";
import { getUserProfile } from "../services/scholarshipService";
import { getPreferences, sendTestNotification, updatePreferences } from "../services/notificationService";
import { isHomeState } from "../utils/indianStates";
import "../navigator/navigator-assistant.css";
import "./settings.css";

const TABS = [
	{ id: "profile", label: "My details", icon: User },
	{ id: "notifications", label: "Alerts", icon: Bell },
	{ id: "security", label: "Account", icon: Shield },
];
const INTRO = {
	profile: "We match scholarships against these, so you only fill them in once.",
	notifications: "Choose what you’d like to hear about, and where.",
	security: "How you sign in, your data, and closing your account.",
};

export default function Settings() {
	const { user } = useAuth();
	const [searchParams, setSearchParams] = useSearchParams();
	const requestedTab = searchParams.get("tab");
	const activeTab = TABS.some((tab) => tab.id === requestedTab) ? requestedTab : "profile";
	const openTab = (tab) => {
		const next = new URLSearchParams(searchParams);
		next.set("tab", tab);
		setSearchParams(next, { replace: true });
	};
	const [homeState, setHomeState] = useState("");
	useEffect(() => {
		if (activeTab !== "notifications") return;
		let live = true;
		getUserProfile().then((response) => live && setHomeState(isHomeState(response?.data?.state) ? response.data.state : "")).catch(() => {});
		return () => { live = false; };
	}, [activeTab]);
	const [notifications, setNotifications] = useState({
		instantMatch: true,
		eligibilityChanges: false,
		deadlineAlerts: true,
		deadline7Days: true,
		deadline48Hours: true,
		newGrantsInState: true,
		weeklyDigest: true,
		channels: {
			inApp: true,
			email: true,
		},
		timezone: "Asia/Kolkata",
		minMatchScore: 70,
	});
	const [notifLoading, setNotifLoading] = useState(Boolean(user));
	const [savedNotifications, setSavedNotifications] = useState(null);
	const [notifError, setNotifError] = useState(false);
	const [notifSaving, setNotifSaving] = useState(false);
	const [testingAlert, setTestingAlert] = useState(false);
	const [exporting, setExporting] = useState(false);

	const loadNotificationPreferences = useCallback(() => {
		const token = localStorage.getItem("token");
		if (user && token) {
			setNotifLoading(true);
			setNotifError(false);
			getPreferences()
				.then((res) => {
					if (res.success && res.preferences) {
						const preferences = {
							instantMatch: res.preferences.instantMatch ?? true,
							eligibilityChanges: res.preferences.eligibilityChanges === true,
							deadlineAlerts: res.preferences.deadlineAlerts ?? true,
							deadline7Days: res.preferences.deadline7Days ?? true,
							deadline48Hours: res.preferences.deadline48Hours ?? true,
							newGrantsInState: res.preferences.newGrantsInState ?? true,
							weeklyDigest: res.preferences.weeklyDigest ?? true,
							channels: {
								inApp: res.preferences.channels?.inApp ?? true,
								email: res.preferences.channels?.email ?? true,
							},
							timezone: res.preferences.timezone || "Asia/Kolkata",
							minMatchScore: res.preferences.minMatchScore || 70,
						};
						setNotifications(preferences);
						setSavedNotifications(preferences);
					} else {
						setNotifError(true);
					}
				})
				.catch((err) => {
					setNotifError(true);
					if (err.response?.status !== 401) {
						console.warn("Could not load alert settings:", err?.message);
					}
				})
				.finally(() => setNotifLoading(false));
		}
	}, [user]);

	useEffect(() => {
		const start = setTimeout(loadNotificationPreferences, 0);
		return () => clearTimeout(start);
	}, [loadNotificationPreferences]);

	const saveNotifications = async () => {
		setNotifSaving(true);
		try {
			const res = await updatePreferences(notifications);
			if (!res.success) throw new Error("Not saved");
			setSavedNotifications(notifications);
			toast.success("Your alert settings are saved.");
		} catch {
			toast.error("We couldn’t save your alert settings. Please try again.");
		} finally {
			setNotifSaving(false);
		}
	};

	const sendTestAlert = async () => {
		setTestingAlert(true);
		try {
			const res = await sendTestNotification();
			if (!res.success) throw new Error("Not sent");
			window.dispatchEvent(new Event("notifications-updated"));
			const { inApp, email } = notifications.channels;
			if (!inApp && !email) toast.warning("Both places are off, so you won’t see the test alert. Turn one on first.");
			else toast.success(inApp ? "Test alert sent. Look for it under the bell at the top." : "Test alert sent to your email.");
		} catch (error) {
			toast.error(error.response?.status === 401 ? "Please sign in again to send a test alert." : "We couldn’t send the test alert. Please try again.");
		} finally {
			setTestingAlert(false);
		}
	};

	const exportData = async () => {
		setExporting(true);
		try {
			const [profile, alerts] = await Promise.all([getUserProfile(), getPreferences()]);
			const details = Object.fromEntries(Object.entries(profile?.data ?? {}).filter(([key]) => !["_id", "__v", "user"].includes(key)));
			const file = new Blob([JSON.stringify({ name: user.name, email: user.email, details, alerts: alerts?.preferences ?? null, savedOn: new Date().toISOString() }, null, 2)], { type: "application/json" });
			const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: "my-udaan-details.json" });
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 1000);
			toast.success("Your copy is downloaded.");
		} catch {
			toast.error("We couldn’t prepare your copy. Please try again.");
		} finally {
			setExporting(false);
		}
	};

	const google = user?.authProvider === "google" || Boolean(user?.googleId);
	return (
		<div className="settings-page nva-kit">
			<div className="st-wrap">
				<header className="st-header">
					<h1>Settings</h1>
					<p>{INTRO[activeTab]}</p>
				</header>

				<nav aria-label="Settings sections" className="settings-tabs">
					{TABS.map(({ id, label, icon: Icon }) => (
						<button key={id} type="button" aria-pressed={activeTab === id} onClick={() => openTab(id)}><Icon size={17} aria-hidden="true" /> {label}</button>
					))}
				</nav>

				<div className="nva">
					{activeTab === "profile" ? <ProfileForm user={user} />
						: activeTab === "notifications" ? (
							<AlertPreferences value={notifications} onChange={setNotifications} savedValue={savedNotifications} loading={notifLoading} saving={notifSaving} testing={testingAlert}
								onSave={saveNotifications} onTest={sendTestAlert} error={notifError} onRetry={loadNotificationPreferences} email={user.email} state={homeState} />
						) : (
							<div className="st-stack">
								<section className="nva-card st-group">
									<h2>How you sign in</h2>
									<p><strong>{user.email}</strong></p>
									<p>{google ? "You sign in with Google, so there’s no Udaan password to manage." : "You sign in with your email and password. You can’t change your password here yet. If you need to, our support page can help."}</p>
								</section>
								<section className="nva-card st-group st-row">
									<div><h2>Your data</h2><p>Download your saved details and alert settings as a file.</p></div>
									<button type="button" className="nva-button is-small is-plain" onClick={exportData} disabled={exporting}><Download size={16} aria-hidden="true" /> {exporting ? "Preparing…" : "Download my data"}</button>
								</section>
								<section className="nva-card st-group st-row">
									<div><h2>Close your account</h2><p>Contact us and we’ll help you delete your account and everything saved in it.</p></div>
									<Link className="nva-button is-small is-plain" to="/support">Go to support</Link>
								</section>
							</div>
						)}
				</div>
			</div>
		</div>
	);
}
