import { useEffect, useRef, useState } from "react";
import Dialog from "./Dialog";
import CodeEditor from "./CodeEditor";
import {
  EXTENSIONS,
  LANGUAGES,
  unusedFilename,
  validateName,
} from "../lib/project";
import { planMerge } from "../lib/merge";
import { apiRequest } from "../lib/api";
import { cloudMerge } from "../lib/cloudApi";
import { loadCloudConfig } from "../lib/cloudConfig";
import { turnstileToken } from "../lib/turnstile";
import {
  assessSyntax,
  INCOMPLETE_EXTRACTION_MESSAGE,
  INVALID_EXTRACTION_MESSAGE,
  reviewSaveGate,
} from "../lib/syntaxCheck";

export default function ReviewDialog({
  capture,
  project,
  settings,
  apiBase = "",
  cloudReady = false,
  onSave,
  onClose,
}) {
  const [filename, setFilename] = useState(() =>
    unusedFilename(project.files, capture.filename),
  );
  const [language, setLanguage] = useState(capture.language || project.language);
  const [code, setCode] = useState(capture.code);
  const matchingFile = project.files.find(
    (file) => file.name.toLowerCase() === String(capture.mergeTarget || "").toLowerCase(),
  );
  const [mode, setMode] = useState(matchingFile ? "merge" : "new");
  const [targetId, setTargetId] = useState(
    matchingFile?.id || project.selectedFileId || project.files[0]?.id || "",
  );
  const [editedProposal, setEditedProposal] = useState(null);
  const [strategyNote, setStrategyNote] = useState("");
  const [aiError, setAiError] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState("");
  const edited = useRef(false);
  const aiRequest = useRef(null);
  const target = project.files.find((file) => file.id === targetId);
  const plan = planMerge(target?.code || "", code);
  const proposed = editedProposal ?? plan.code;
  const mismatch = mode === "merge" && target && target.language !== language;
  const basis = target?.code || "";
  const checkSyntax =
    Boolean(capture.provider) ||
    capture.syntaxFlagged === true ||
    capture.syntaxState === "invalid" ||
    capture.syntaxState === "incomplete";
  const syntax = checkSyntax
    ? assessSyntax(code, language)
    : { state: "unchecked", message: "", reason: "unchecked" };
  const acknowledged = accepted === `${language}\n${code}`;
  const reviewWarnings = (capture.warnings || []).filter(
    (warning) =>
      warning !== INVALID_EXTRACTION_MESSAGE &&
      warning !== INCOMPLETE_EXTRACTION_MESSAGE,
  );

  useEffect(() => () => aiRequest.current?.abort(), []);
  useEffect(() => {
    aiRequest.current?.abort();
    setAiBusy(false);
    setAiError("");
    setStrategyNote("");
    setEditedProposal(null);
    edited.current = false;
  }, [code, language, targetId, basis, mode, project.id]);

  function submit(event) {
    event.preventDefault();
    const live = project.files.find((file) => file.id === targetId);
    const message = !code.trim()
      ? "Add some code before saving this capture."
      : mode === "new"
        ? validateName(filename, project.files, null, true)
        : !live
          ? "Choose a target file."
          : mismatch
            ? "The capture and target file must use the same language."
            : live.code !== basis
              ? "This file changed after the preview was made. Review the merge again."
              : !proposed.trim()
                ? "The proposed file is empty."
                : "";
    if (message) {
      setError(message);
      return;
    }
    const gate = reviewSaveGate({ syntax, acknowledged });
    if (!gate.ok) {
      setAccepted(`${language}\n${code}`);
      setError(gate.message);
      return;
    }
    onSave({
      filename: filename.trim(),
      language,
      code,
      targetId: mode === "merge" ? targetId : null,
      proposedCode: proposed,
      basisCode: basis,
      syntaxFlagged: syntax.state === "invalid",
      syntaxState: checkSyntax ? syntax.state : "",
    });
  }

  function changeLanguage(value) {
    setLanguage(value);
    setFilename(
      unusedFilename(
        project.files,
        `${filename.replace(/\.[^.]+$/, "")}.${EXTENSIONS[value]}`,
      ),
    );
    setError("");
  }

  async function requestAi(provider = "local") {
    if (!target || edited.current) return;
    const controller = new AbortController();
    aiRequest.current?.abort();
    aiRequest.current = controller;
    const snapshot = { code, basis, targetId, language };
    setAiBusy(true);
    setAiError("");
    try {
      let result;
      if (provider === "cloud") {
        if (settings?.cloudConsent !== true) {
          throw new Error(
            "Allow cloud processing in Settings before sending source to hosted Gemini. Free-tier content may be used to improve Google's products.",
          );
        }
        const config = await loadCloudConfig();
        if (!config.apiUrl) throw new Error("Hosted AI is not configured for this site.");
        const token = await turnstileToken(config.turnstileSiteKey, "merge");
        result = await cloudMerge(
          config.apiUrl,
          {
            filename: target.name,
            language,
            existingCode: basis,
            incomingCode: code,
            regions: plan.regions,
            turnstileToken: token,
          },
          controller.signal,
        );
      } else {
        result = await apiRequest(apiBase, "/api/merge", {
          method: "POST",
          signal: controller.signal,
          body: {
            filename: target.name,
            language,
            existingCode: basis,
            incomingCode: code,
            regions: plan.regions,
            provider: "local",
            cloudConsent: false,
          },
        });
      }
      if (controller.signal.aborted || edited.current) return;
      if (
        snapshot.code !== code ||
        snapshot.basis !== basis ||
        snapshot.targetId !== targetId ||
        snapshot.language !== language
      ) {
        return;
      }
      setEditedProposal(result.code);
      setStrategyNote(result.explanation || "AI suggestion applied to the preview.");
    } catch (problem) {
      if (problem.name === "AbortError") return;
      setAiError(problem.message);
    } finally {
      if (aiRequest.current === controller) setAiBusy(false);
    }
  }

  const sourceLabel =
    capture.sourceType === "demo"
      ? "Preset sample"
      : capture.provider
        ? `AI extraction · ${capture.provider}`
        : capture.sourceType === "youtube"
          ? "YouTube reference"
          : "Manual transcription";

  return (
    <Dialog title="Review capture" onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="review-meta">
          <span className="status-chip">{sourceLabel}</span>
          <label className="field">
            Capture language
            <select value={language} onChange={(event) => changeLanguage(event.target.value)}>
              {LANGUAGES.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="review-grid">
          <section className="review-pane">
            <h3>Source · {capture.label}</h3>
            {capture.imageUrl ? (
              <>
                <img className="review-image" src={capture.imageUrl} alt="Screenshot to transcribe" />
                {capture.sourceType === "youtube" && capture.reference && (
                  <div className="modal__body">
                    <a href={capture.reference} target="_blank" rel="noreferrer">
                      Open video reference ↗
                    </a>
                  </div>
                )}
              </>
            ) : capture.sourceType === "youtube" ? (
              <div className="modal__body">
                <p>Open your video reference and add its code on the right.</p>
                {capture.reference && (
                  <a href={capture.reference} target="_blank" rel="noreferrer">
                    Open video reference ↗
                  </a>
                )}
              </div>
            ) : capture.sourceType === "demo" ? (
              <pre className="source-code">{capture.sourceCode || capture.code}</pre>
            ) : (
              <div className="modal__body">
                <p>Original image: {capture.reference || capture.label}</p>
                <p className="hint">
                  Image previews are session only. Your saved transcription is on the right.
                </p>
              </div>
            )}
          </section>
          <section className="review-pane">
            <h3>Review extracted / transcribed code</h3>
            <CodeEditor
              code={code}
              onChange={(value) => {
                setCode(value);
                setError("");
              }}
              fontSize={settings.fontSize}
              wordWrap={settings.wordWrap}
              label="Reviewed code"
            />
          </section>
        </div>
        <div className="modal__body stack">
          {syntax.message && (
            <p className="hint" role="status">
              {syntax.message}
            </p>
          )}
          {reviewWarnings.length > 0 && (
            <p className="hint">{reviewWarnings.join(" ")}</p>
          )}
          {capture.confidence && (
            <p className="hint">
              Language confidence is {capture.confidence}. This is advisory, not a measured score.
            </p>
          )}
          <fieldset className="save-options">
            <legend>Where should this code go?</legend>
            <label>
              <input
                type="radio"
                name="save-mode"
                value="new"
                checked={mode === "new"}
                onChange={() => {
                  setMode("new");
                  setError("");
                }}
              />{" "}
              New file
            </label>
            <label>
              <input
                type="radio"
                name="save-mode"
                value="merge"
                checked={mode === "merge"}
                disabled={!project.files.length}
                onChange={() => {
                  setMode("merge");
                  setError("");
                }}
              />{" "}
              Update existing file
            </label>
          </fieldset>
          {mode === "new" ? (
            <label className="field">
              Filename
              <input
                value={filename}
                maxLength={80}
                onChange={(event) => {
                  setFilename(event.target.value);
                  setError("");
                }}
              />
            </label>
          ) : (
            <>
              <label className="field">
                Target file
                <select
                  value={targetId}
                  onChange={(event) => {
                    setTargetId(event.target.value);
                    setError("");
                  }}
                >
                  {project.files.map((file) => (
                    <option key={file.id} value={file.id}>
                      {file.name} ({file.language})
                    </option>
                  ))}
                </select>
              </label>
              {mismatch && (
                <p className="error-text">
                  This capture is {language}; the target is {target.language}. Choose a matching
                  file or correct the capture language.
                </p>
              )}
              <p className="hint">{strategyNote || plan.explanation}</p>
              <div className="action-row">
                <button
                  type="button"
                  className="button button--small"
                  onClick={() => {
                    edited.current = true;
                    setEditedProposal(plan.appendCode);
                    setStrategyNote(
                      "Manual append preview. Exact boundary overlap is skipped. Nothing is saved until you accept it.",
                    );
                  }}
                >
                  Reset append preview
                </button>
                <button
                  type="button"
                  className="button button--small"
                  onClick={() => {
                    edited.current = true;
                    setEditedProposal(code);
                    setStrategyNote("Full replacement preview. The current file would be replaced only if you accept it.");
                  }}
                >
                  Preview full replacement
                </button>
                {plan.ambiguous && (
                  <button
                    type="button"
                    className="button button--small"
                    disabled={aiBusy || edited.current}
                    onClick={requestAi}
                  >
                    {aiBusy ? "Asking the model…" : "Suggest merge with local AI"}
                  </button>
                )}
                {cloudReady && plan.ambiguous && (
                  <button
                    type="button"
                    className="button button--small"
                    disabled={aiBusy || edited.current}
                    onClick={() => requestAi("cloud")}
                  >
                    Suggest merge with cloud fallback
                  </button>
                )}
              </div>
              {aiError && (
                <p className="error-text" role="alert">
                  {aiError}
                </p>
              )}
              <div className="review-grid merge-grid">
                <section className="review-pane">
                  <h3>Current file · {target?.name}</h3>
                  <pre className="source-code">{target?.code}</pre>
                </section>
                <section className="review-pane">
                  <h3>Proposed file · editable</h3>
                  <CodeEditor
                    code={proposed}
                    onChange={(value) => {
                      edited.current = true;
                      setEditedProposal(value);
                    }}
                    label="Proposed merged code"
                    fontSize={settings.fontSize}
                    wordWrap={settings.wordWrap}
                  />
                </section>
              </div>
            </>
          )}
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="modal__footer">
          <button type="button" className="button" onClick={onClose}>
            Discard review
          </button>
          <button type="submit" className="button button--primary" disabled={mismatch}>
            {mode === "new" ? "Save as new file" : "Accept proposed changes"}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
