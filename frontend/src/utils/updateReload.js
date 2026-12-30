const KEY = "udaan_reloaded_at", QUIET_MS = 60000;

/**
 * Each deploy replaces the page files, so a tab left open can ask for one that no longer exists.
 * Loading the page again fixes that. It happens at most once a minute, so a real fault cannot loop.
 */
export function reloadAfterUpdate(target = window, { storage = () => target.sessionStorage, now = Date.now } = {}) {
	target.addEventListener("vite:preloadError", (event) => {
		try {
			const last = Number(storage().getItem(KEY));
			if (last && now() - last < QUIET_MS) return;
			storage().setItem(KEY, String(now()));
		} catch { return; }
		event.preventDefault();
		target.location.reload();
	});
}
