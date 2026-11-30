import { useEffect, useRef, useState } from "react";
import Dashboard from "./components/Dashboard";
import Workspace from "./components/Workspace";
import Dialog from "./components/Dialog";
import ProjectDialog from "./components/ProjectDialog";
import LoginScreen from "./components/LoginScreen";
import useProjects from "./hooks/useProjects";
import useInference from "./hooks/useInference";
import {
  createProject,
  downloadFile,
  makeId,
  validateName,
} from "./lib/project";
import { loadSettings, SETTINGS_KEY } from "./lib/storage";
import { downloadProject } from "./lib/download";
import DownloadMenu from "./components/DownloadMenu";
import { loadSession, logout } from "./lib/auth";
import {
  clearInferenceSession,
  connectionLabel,
  loadCompanionBase,
  saveCompanionBase,
  setPairingToken,
  validateCompanionBase,
} from "./lib/api";
import { installExtensionBridge } from "./lib/extensionBridge";

function currentProjectId() {
  try {
    return window.location.hash.startsWith("#project/")
      ? decodeURIComponent(window.location.hash.slice(9))
      : null;
  } catch {
    return null;
  }
}

// Shows the login screen until someone logs in, then that account's projects.
export default function App() {
  const [session, setSession] = useState(loadSession);
  const bridge = useRef({
    phase: "logged-out",
    ready: false,
    reason: "Log in and open a project before importing.",
    lastId: "",
    onCapture() {},
  });

  useEffect(() => {
    if (!session) document.title = "CodeClip · Log in";
  }, [session]);
  useEffect(
    () =>
      installExtensionBridge({
        getStatus: () => bridge.current,
        onCapture: (payload) => bridge.current.onCapture(payload),
      }),
    [],
  );

  if (!session) {
    return (
      <div className={`app app--${loadSettings().theme}`}>
        <LoginScreen onLogin={setSession} />
      </div>
    );
  }
  // The key gives each account a fresh ProjectsApp, so no state carries over.
  return (
    <ProjectsApp
      key={session.userId}
      session={session}
      bridge={bridge}
      onLogout={() => {
        clearInferenceSession();
        bridge.current = {
          phase: "logged-out",
          ready: false,
          reason: "Log in and open a project before importing.",
          lastId: "",
          onCapture() {},
        };
        logout();
        window.location.hash = "projects";
        setSession(null);
      }}
    />
  );
}

function ProjectsApp({ session, onLogout, bridge }) {
  const { projects, setProjects, updateProject, saveError, saveStatus } =
    useProjects(session.userId);
  const [activeId, setActiveId] = useState(currentProjectId);
  const [dialog, setDialog] = useState(null);
  const [settings, setSettings] = useState(loadSettings);
  const [settingsError, setSettingsError] = useState("");
  const [message, setMessage] = useState("");
  const [exporting, setExporting] = useState(false);
  const [apiBase, setApiBase] = useState(loadCompanionBase);
  const [companionDraft, setCompanionDraft] = useState(apiBase);
  const [pairingDraft, setPairingDraft] = useState("");
  const [companionError, setCompanionError] = useState("");
  const [incoming, setIncoming] = useState(null);
  const { health, refresh } = useInference(apiBase);
  const toastTimer = useRef(null);
  const project = projects.find((item) => item.id === activeId);

  useEffect(() => {
    const handleHash = () => setActiveId(currentProjectId());
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, []);
  useEffect(() => {
    document.title = project
      ? `${project.name} · CodeClip`
      : "CodeClip · My projects";
  }, [project?.name]);
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      setSettingsError("");
    } catch {
      setSettingsError(
        "Display preferences could not be saved in this browser.",
      );
    }
  }, [settings]);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  useEffect(() => {
    bridge.current = {
      phase: project ? "ready" : "no-project",
      ready: Boolean(project),
      reason: project ? "" : "Open a project before importing a capture.",
      lastId: bridge.current.lastId || "",
      onCapture: (payload) => {
        if (payload?.id && payload.id === bridge.current.lastId) return false;
        if (payload?.id) bridge.current.lastId = payload.id;
        setIncoming({ ...payload, token: crypto.randomUUID() });
        return true;
      },
    };
  }, [bridge, project]);

  function notify(text) {
    clearTimeout(toastTimer.current);
    setMessage(text);
    toastTimer.current = setTimeout(() => setMessage(""), 4500);
  }
  async function exportZip() {
    setExporting(true);
    try {
      await downloadProject(project);
      notify("Project ZIP download started.");
    } catch (problem) {
      notify(
        problem.message ||
          "ZIP download failed. Try downloading individual files.",
      );
    } finally {
      setExporting(false);
    }
  }
  function saveProject(name, language) {
    if (dialog.project) {
      updateProject(dialog.project.id, () => ({ name, language }));
      notify("Project updated.");
    } else {
      const next = createProject(name, language);
      setProjects((current) => [next, ...current]);
      window.location.hash = `project/${next.id}`;
      notify("Project created. Add a capture or a file to get started.");
    }
    setDialog(null);
  }
  function duplicate(item) {
    let name = `${item.name.slice(0, 65)} Copy`;
    let suffix = 2;
    while (validateName(name, projects))
      name = `${item.name.slice(0, 65)} Copy ${suffix++}`;
    const copy = structuredClone(item);
    copy.id = makeId();
    copy.name = name;
    copy.updatedAt = Date.now();
    // File and capture IDs only need to be unique inside their own project.
    setProjects((current) => [copy, ...current]);
    notify("Project duplicated.");
  }
  function removeProject() {
    setProjects((current) =>
      current.filter((item) => item.id !== dialog.project.id),
    );
    if (dialog.project.id === activeId) window.location.hash = "projects";
    setDialog(null);
    notify("Project deleted.");
  }

  return (
    <div className={`app app--${settings.theme}`}>
      <a
        className="skip-link"
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main")?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="topbar">
        <div className="topbar__start">
          {activeId && (
            <a className="top-back" href="#projects">
              <span aria-hidden="true">←</span> Back to Projects
            </a>
          )}
          <a className="brand" href="#projects">
            <span className="brand__mark" aria-hidden="true">
              &lt;/&gt;
            </span>
            <strong>CodeClip</strong>
          </a>
        </div>
        <nav className="top-actions" aria-label="App actions">
          <button
            className="top-button"
            onClick={() => setDialog({ type: "settings" })}
          >
            Settings
          </button>
          {project && (
            <DownloadMenu
              file={project.files.find(
                (item) => item.id === project.selectedFileId,
              )}
              fileCount={project.files.length}
              busy={exporting}
              onAll={exportZip}
              onFile={() => {
                const file = project.files.find(
                  (item) => item.id === project.selectedFileId,
                );
                downloadFile(file);
                notify(`Download started: ${file.name}`);
              }}
            />
          )}
          <button
            className="top-button"
            aria-label={`Switch to ${settings.theme === "light" ? "dark" : "light"} mode`}
            onClick={() =>
              setSettings((current) => ({
                ...current,
                theme: current.theme === "light" ? "dark" : "light",
              }))
            }
          >
            <span className="top-button__icon" aria-hidden="true">
              {settings.theme === "light" ? "☾" : "☼"}
            </span>
            Light / Dark
          </button>
          <a className="top-button" href={`${import.meta.env.BASE_URL}privacy/`}>
            Privacy
          </a>
          <button
            className="top-button"
            onClick={() => setDialog({ type: "guide" })}
          >
            <span
              className="top-button__icon top-button__icon--round"
              aria-hidden="true"
            >
              ?
            </span>
            Demo Guide
          </button>
          <button
            className="top-button"
            onClick={onLogout}
            title={`Logged in as ${session.name} (${session.email})`}
          >
            Log out
          </button>
        </nav>
      </header>
      {(saveError || settingsError) && (
        <div className="save-warning" role="alert">
          {saveError || settingsError}
        </div>
      )}
      {project ? (
        <Workspace
          key={project.id}
          project={project}
          updateProject={updateProject}
          settings={settings}
          saveStatus={saveStatus}
          notify={notify}
          apiBase={apiBase}
          health={health}
          incomingCapture={incoming}
          onIncomingHandled={() => setIncoming(null)}
        />
      ) : activeId ? (
        <main id="main" tabIndex={-1} className="empty-state">
          <h1>Project not found</h1>
          <p>This project may have been deleted or saved in another browser.</p>
          <a className="button" href="#projects">
            Back to projects
          </a>
        </main>
      ) : (
        <Dashboard
          projects={projects}
          userName={session.name}
          onCreate={() => setDialog({ type: "project" })}
          onEdit={(item) => setDialog({ type: "project", project: item })}
          onDuplicate={duplicate}
          onDelete={(item) =>
            setDialog({ type: "delete-project", project: item })
          }
        />
      )}
      <div className="toast-region" role="status" aria-live="polite">
        {message && <div className="toast">{message}</div>}
      </div>
      {dialog?.type === "project" && (
        <ProjectDialog
          project={dialog.project}
          projects={projects}
          onSave={saveProject}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === "delete-project" && (
        <Dialog title="Delete project" onClose={() => setDialog(null)}>
          <div className="modal__body">
            <p>
              Delete <strong>{dialog.project.name}</strong> and all of its files
              and capture history? Download anything you want to keep first.
            </p>
          </div>
          <footer className="modal__footer">
            <button className="button" onClick={() => setDialog(null)}>
              Cancel
            </button>
            <button className="button button--danger" onClick={removeProject}>
              Delete project
            </button>
          </footer>
        </Dialog>
      )}
      {dialog?.type === "settings" && (
        <Dialog title="Settings" onClose={() => setDialog(null)}>
          <div className="modal__body stack">
            <label className="field">
              Font size
              <select
                value={settings.fontSize}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    fontSize: Number(event.target.value),
                  }))
                }
              >
                {[12, 14, 16, 18].map((size) => (
                  <option key={size} value={size}>
                    {size} px
                  </option>
                ))}
              </select>
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={settings.wordWrap}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    wordWrap: event.target.checked,
                  }))
                }
              />{" "}
              Wrap long lines (hides line numbers)
            </label>
            <p className="hint">Preferences apply immediately.</p>
            <label className="field">
              Local companion address
              <input
                value={companionDraft}
                placeholder="http://127.0.0.1:8787"
                onChange={(event) => {
                  setCompanionDraft(event.target.value);
                  setCompanionError("");
                }}
              />
            </label>
            <label className="field">
              Pairing token
              <input
                type="password"
                autoComplete="off"
                value={pairingDraft}
                placeholder="Shown in the companion terminal"
                onChange={(event) => {
                  setPairingDraft(event.target.value);
                  setPairingToken(event.target.value);
                }}
              />
            </label>
            <p className="hint">
              {connectionLabel(health)}. The token stays in this tab only and is
              required when this public page calls the local companion. Leave
              the address empty during local development.
            </p>
            <label className="field">
              AI mode
              <select
                value={settings.aiMode || "auto"}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    aiMode: event.target.value,
                  }))
                }
              >
                <option value="auto">Auto</option>
                <option value="local">Local AI</option>
                <option value="cloud">Cloud AI</option>
                <option value="manual">Manual</option>
              </select>
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={settings.cloudConsent === true}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    cloudConsent: event.target.checked,
                  }))
                }
              />{" "}
              Allow cloud processing
            </label>
            <p className="hint">
              Auto uses local Qwen when the companion is connected, and
              otherwise hosted Gemini. Cloud AI and cloud compilation send the
              screenshot or source, plus program input, to Google Gemini or
              OnlineCompiler.io. Free-tier Gemini content may be used to improve
              Google's products. Uncheck this box to stop those uploads. Manual
              mode never calls a model.{" "}
              <a href={`${import.meta.env.BASE_URL}privacy/`}>Privacy policy</a>
            </p>
            {companionError && (
              <p className="error-text" role="alert">
                {companionError}
              </p>
            )}
            <div className="action-row">
              <button
                className="button button--small"
                type="button"
                onClick={() => {
                  try {
                    const next = saveCompanionBase(companionDraft);
                    setApiBase(next);
                    setCompanionDraft(next);
                    setCompanionError("");
                    refresh();
                  } catch (problem) {
                    setCompanionError(problem.message);
                  }
                }}
              >
                Save companion address
              </button>
              <button
                className="button button--small"
                type="button"
                onClick={refresh}
              >
                Check connection
              </button>
            </div>
          </div>
          <footer className="modal__footer">
            <button
              className="button button--primary"
              onClick={() => setDialog(null)}
            >
              Done
            </button>
          </footer>
        </Dialog>
      )}
      {dialog?.type === "guide" && (
        <Dialog title="How CodeClip works" onClose={() => setDialog(null)}>
          <div className="modal__body stack">
            <ol className="guide-steps">
              <li>
                Create a project. Its language is a default; each file has its
                own language.
              </li>
              <li>
                Try a preset sample, extract a screenshot with the local Qwen
                model or a cloud model after you allow cloud processing,
                transcribe one manually, or save a YouTube reference.
              </li>
              <li>
                Review the code, language, and filename. You can change any of
                them before saving.
              </li>
              <li>
                Save a new file, or update an existing file after checking the
                proposed changes. Ambiguous merges can request a local or cloud
                AI suggestion. Nothing is overwritten until you accept it.
              </li>
              <li>
                Edit, copy, and download files, or download the whole project as
                a ZIP.
              </li>
              <li>
                Run JavaScript or Python in the browser. Java, C, and C++
                compile through the hosted service after you allow cloud
                execution. Add program input if the code reads from stdin,{" "}
                <code>input()</code>, or <code>prompt()</code>.
              </li>
            </ol>
            <p className="hint">
              Screenshot extraction uses a local Ollama model
              (qwen3-vl:4b-instruct) through the companion on 127.0.0.1, or
              hosted Gemini after you allow cloud processing in Settings. The
              public site keeps working without the companion: samples, manual
              transcription, YouTube references, editing, and browser execution
              stay available. The Chrome extension can send a visible page or
              YouTube frame into the open project. Code is stored in this
              browser. Image previews are not saved. Python downloads its
              runtime the first time you run it. Java, C, and C++ run only after
              you allow the hosted compiler.
            </p>
          </div>
          <footer className="modal__footer">
            <button
              className="button button--primary"
              onClick={() => setDialog(null)}
            >
              Got it
            </button>
          </footer>
        </Dialog>
      )}
    </div>
  );
}
