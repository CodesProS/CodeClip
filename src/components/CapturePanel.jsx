import { useEffect, useRef, useState } from "react";
import { EXTENSIONS, extractDemo, formatDate, SAMPLES } from "../lib/project";
import { apiRequest, connectionLabel, fileToBase64 } from "../lib/api";
import { filenameHintForCapture } from "../lib/sourceUrl";

function bytesFromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export default function CapturePanel({
  project,
  onReview,
  apiBase = "",
  health = null,
  externalCapture = null,
  onExternalHandled,
}) {
  const [tab, setTab] = useState("sample");
  const [sampleId, setSampleId] = useState(SAMPLES[0].id);
  const [imageFile, setImageFile] = useState(null);
  const [imageUrl, setImageUrl] = useState("");
  const [imageError, setImageError] = useState("");
  const [imageMeta, setImageMeta] = useState(null);
  const [busy, setBusy] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState("");
  const [youtube, setYoutube] = useState("");
  const [timestamp, setTimestamp] = useState("00:00");
  const [reference, setReference] = useState("");
  const [cloudOffer, setCloudOffer] = useState(false);
  const pending = useRef(null);
  const generation = useRef(0);
  const handledExternal = useRef(null);
  const sample = SAMPLES.find((item) => item.id === sampleId);
  const cloudReady = Boolean(health?.cloudFallbackConfigured);

  useEffect(() => {
    if (!imageFile) {
      setImageUrl("");
      return undefined;
    }
    const url = URL.createObjectURL(imageFile);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!externalCapture?.image || handledExternal.current === externalCapture) return;
    handledExternal.current = externalCapture;
    try {
      const file = new File(
        [bytesFromBase64(externalCapture.image)],
        externalCapture.filename || "capture.png",
        { type: externalCapture.mimeType || "image/png" },
      );
      pending.current?.abort();
      generation.current += 1;
      setTab("image");
      setError("");
      setImageError("");
      setCloudOffer(false);
      setImageMeta({
        sourceType: externalCapture.sourceType || "image",
        reference: externalCapture.reference || "",
      });
      setImageFile(file);
    } catch {
      setImageError("The capture from the extension could not be read.");
    } finally {
      onExternalHandled?.();
    }
  }, [externalCapture]);

  function chooseImage(file) {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setImageError("Choose a PNG, JPG, or WebP image.");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setImageError("Choose an image smaller than 8 MB.");
      return;
    }
    pending.current?.abort();
    generation.current += 1;
    setImageError("");
    setError("");
    setCloudOffer(false);
    setImageMeta(null);
    setImageFile(file);
  }

  async function loadSample() {
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await extractDemo(sampleId, controller.signal);
      onReview({
        label: result.title,
        filename: result.filename,
        language: "JavaScript",
        code: result.code,
        sourceType: "demo",
        sourceCode: result.code,
      });
    } catch (problem) {
      if (problem.name !== "AbortError") setError(problem.message);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  function openReference(event) {
    event.preventDefault();
    setError("");
    try {
      const url = new URL(youtube);
      const host = url.hostname.toLowerCase();
      if (
        url.protocol !== "https:" ||
        !["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(host)
      ) {
        throw new Error();
      }
      const id =
        host === "youtu.be"
          ? url.pathname.slice(1)
          : url.searchParams.get("v") ||
            url.pathname.match(/^\/(?:shorts|embed)\/([^/]+)$/)?.[1];
      if (!/^[\w-]{11}$/.test(id || "")) throw new Error();
      const parts = timestamp.trim().match(/^(\d{1,3}):([0-5]\d)$/);
      if (!parts) {
        setError("Use a timestamp such as 03:42 (minutes:seconds).");
        return;
      }
      setReference(
        `https://www.youtube.com/watch?v=${id}&t=${Number(parts[1]) * 60 + Number(parts[2])}s`,
      );
    } catch {
      setError("Enter a valid HTTPS YouTube video URL.");
    }
  }

  function reviewImage(code = "", extracted = null) {
    const preview = imageFile ? URL.createObjectURL(imageFile) : "";
    onReview({
      label: imageMeta?.sourceType === "youtube" ? "YouTube frame" : imageFile.name,
      filename: extracted?.filename || `capture.${EXTENSIONS[project.language]}`,
      language: extracted?.language || project.language,
      code,
      sourceType: imageMeta?.sourceType || "image",
      imageUrl: preview,
      reference: imageMeta?.reference || imageFile.name,
      warnings: extracted?.warnings || [],
      provider: extracted?.provider || "",
      model: extracted?.model || "",
      confidence: extracted?.confidence || "",
      mergeTarget: extracted?.mergeTarget || "",
    });
  }

  async function extract(consent = false) {
    if (!imageFile) return;
    const controller = new AbortController();
    pending.current?.abort();
    pending.current = controller;
    const requestId = generation.current + 1;
    generation.current = requestId;
    const file = imageFile;
    const projectId = project.id;
    setExtracting(true);
    setError("");
    setCloudOffer(false);
    try {
      const image = await fileToBase64(file);
      if (controller.signal.aborted) return;
      const result = await apiRequest(apiBase, "/api/extract", {
        method: "POST",
        signal: controller.signal,
        body: {
          image,
          mimeType: file.type,
          filename: file.name,
          languageHint: project.language,
          filenameHint: filenameHintForCapture(imageMeta?.reference),
          existingNames: project.files.map((item) => item.name),
          provider: consent ? "cloud" : "local",
          cloudConsent: consent,
        },
      });
      if (generation.current !== requestId || project.id !== projectId) return;
      reviewImage(result.code, result);
    } catch (problem) {
      if (problem.name === "AbortError") return;
      if (generation.current !== requestId) return;
      setError(problem.message);
      setCloudOffer(
        cloudReady &&
          ["ollama_unavailable", "model_missing", "model_timeout", "invalid_model_response"].includes(
            problem.code,
          ),
      );
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setExtracting(false);
      }
    }
  }

  function changeTab(next) {
    pending.current?.abort();
    generation.current += 1;
    setTab(next);
    setError("");
    setExtracting(false);
  }

  return (
    <section className="source-panel" aria-label="Source capture">
      <div className="section-bar">
        <div>
          <strong>Source capture</strong>
          <span>Bring a tutorial into your workspace</span>
        </div>
        <span className="status-chip">{connectionLabel(health)}</span>
      </div>
      <div className="source-tabs" role="group" aria-label="Capture source">
        {[
          ["sample", "Samples"],
          ["image", "Screenshot"],
          ["youtube", "YouTube reference"],
        ].map(([id, label]) => (
          <button
            key={id}
            aria-pressed={tab === id}
            onClick={() => changeTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="capture-content">
        {tab === "sample" && (
          <>
            <label className="field">
              Choose a JavaScript sample
              <select
                value={sampleId}
                disabled={busy}
                onChange={(event) => setSampleId(event.target.value)}
              >
                {SAMPLES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
            <div className="mock-screenshot">
              <div className="mock-window-bar">
                <i />
                <i />
                <i />
                <span>{sample.filename}</span>
              </div>
              <pre>{sample.code}</pre>
            </div>
            <p className="hint">
              Demo extraction uses preset code, so you can try the review
              workflow without a model.
            </p>
            <div className="action-row">
              <button
                className="button button--primary"
                disabled={busy}
                onClick={loadSample}
              >
                {busy ? "Loading sample…" : "Review sample code"}
              </button>
              {busy && (
                <button className="button" onClick={() => pending.current?.abort()}>
                  Cancel loading
                </button>
              )}
            </div>
          </>
        )}
        {tab === "image" && (
          <>
            <label
              className="drop-zone"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                chooseImage(event.dataTransfer.files[0]);
              }}
            >
              <strong>Drop a screenshot here</strong>
              <span>or choose a file · PNG, JPG, WebP · up to 8 MB</span>
              <input
                aria-label="Choose screenshot"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  chooseImage(event.target.files[0]);
                  event.target.value = "";
                }}
              />
            </label>
            {imageError && (
              <p className="error-text" role="alert">
                {imageError}
              </p>
            )}
            {imageUrl && (
              <div className="upload-preview">
                <img
                  src={imageUrl}
                  alt={`Code screenshot: ${imageFile.name}`}
                  onError={() => {
                    setImageError(
                      "This image could not be displayed. Choose a different file.",
                    );
                    setImageFile(null);
                  }}
                />
                <span>{imageFile.name}</span>
              </div>
            )}
            <p className="hint">
              Extract code with the local Qwen model, or transcribe it yourself.
              The image preview stays in this session only.
            </p>
            <div className="action-row">
              <button
                className="button button--primary"
                disabled={!imageUrl || extracting}
                onClick={() => extract(false)}
              >
                {extracting ? "Extracting…" : "Extract code"}
              </button>
              <button
                className="button"
                disabled={!imageUrl || extracting}
                onClick={() => reviewImage("")}
              >
                Transcribe manually
              </button>
              {extracting && (
                <button className="button" onClick={() => pending.current?.abort()}>
                  Cancel extraction
                </button>
              )}
              {cloudOffer && (
                <button className="button" onClick={() => extract(true)}>
                  Try cloud fallback
                </button>
              )}
            </div>
          </>
        )}
        {tab === "youtube" && (
          <>
            <form className="stack" onSubmit={openReference}>
              <label className="field">
                YouTube URL
                <input
                  type="url"
                  required
                  value={youtube}
                  onChange={(event) => {
                    setYoutube(event.target.value);
                    setReference("");
                  }}
                  placeholder="https://www.youtube.com/watch?v=…"
                />
              </label>
              <label className="field">
                Timestamp (MM:SS)
                <input
                  value={timestamp}
                  onChange={(event) => {
                    setTimestamp(event.target.value);
                    setReference("");
                  }}
                  placeholder="03:42"
                />
              </label>
              <button className="button" type="submit">
                Prepare reference
              </button>
            </form>
            <p className="hint">
              Save the video link and add the code manually. The Chrome
              extension can also send the visible frame and its timestamp.
            </p>
            {reference && (
              <div className="reference-box">
                <a href={reference} target="_blank" rel="noreferrer">
                  Open video at {timestamp} ↗
                </a>
                <button
                  className="button button--primary"
                  onClick={() =>
                    onReview({
                      label: `YouTube at ${timestamp}`,
                      filename: `video-notes.${EXTENSIONS[project.language]}`,
                      language: project.language,
                      code: "",
                      sourceType: "youtube",
                      reference,
                    })
                  }
                >
                  Add code from video
                </button>
              </div>
            )}
          </>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="capture-history">
        <h3>
          Capture history <span className="hint">{project.captures.length}</span>
        </h3>
        <p className="hint">
          Saved code and source references. Reopen a capture to review it.
        </p>
        {!project.captures.length && (
          <p className="hint">Your saved captures will appear here.</p>
        )}
        <div className="capture-history__items">
          {project.captures.map((capture) => (
            <button
              key={capture.id}
              onClick={() => onReview({ ...capture, sourceCode: capture.code })}
            >
              <span className="capture-thumb">
                {capture.sourceType === "demo"
                  ? "JS"
                  : capture.sourceType === "image"
                    ? "IMG"
                    : "VID"}
              </span>
              <span>
                <strong>{capture.label}</strong>
                <small>
                  {capture.filename} · {formatDate(capture.createdAt)}
                </small>
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
