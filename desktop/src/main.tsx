import ReactDOM from "react-dom/client";
import App from "./App";
import EulaGate from "./components/EulaGate";
import PostsApp from "./PostsApp";
import LeadsApp from "./LeadsApp";
import "./styles.css";

const params = new URLSearchParams(window.location.search);
const view = params.get("view");
const uiPage = window.location.pathname.startsWith("/ui");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <EulaGate>
    {view === "leads" ? <LeadsApp /> : (uiPage || view === "posts") ? <PostsApp /> : <App />}
  </EulaGate>,
);