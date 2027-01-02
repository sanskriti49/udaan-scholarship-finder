import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";
import { wakeServer } from "./services/api.js";
import { reloadAfterUpdate } from "./utils/updateReload.js";

reloadAfterUpdate();
wakeServer();

createRoot(document.getElementById("root")).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
