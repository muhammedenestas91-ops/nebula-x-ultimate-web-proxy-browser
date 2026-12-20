import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./index.css";

// StrictMode is intentionally not used: its double-mounted effects would open and
// close server-side Remote Browser pages twice in development.
createRoot(document.getElementById("root")!).render(<App />);
