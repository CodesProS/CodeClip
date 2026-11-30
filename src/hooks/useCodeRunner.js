import { useEffect, useRef, useState } from "react";
import { COMPILED_LANGUAGES, executeCompiled } from "../lib/compiledRunner";
import { MAX_OUTPUT_LINES, RUN_TIMEOUT_MS } from "../lib/runner";

// status: ready | loading | running | done | error | stopped
export default function useCodeRunner() {
  const [status, setStatus] = useState("ready");
  const [output, setOutput] = useState([]);
  const workers = useRef({});
  const active = useRef(null);
  const timer = useRef(null);
  const cloudAbort = useRef(null);
  const lineId = useRef(0);

  function append(stream, text) {
    setOutput((current) =>
      [...current, { id: lineId.current++, stream, text }].slice(
        -MAX_OUTPUT_LINES,
      ),
    );
  }

  function discard(language) {
    workers.current[language]?.terminate();
    delete workers.current[language];
  }

  function finish(nextStatus) {
    clearTimeout(timer.current);
    active.current = null;
    setStatus(nextStatus);
  }

  function run({ language, code, stdin, filename, files = [], cloudConsent = false }) {
    if (COMPILED_LANGUAGES.includes(language)) {
      cloudAbort.current?.abort();
      const controller = new AbortController();
      cloudAbort.current = controller;
      active.current = language;
      setOutput([]);
      setStatus("running");
      append("system", `$ run ${filename}`);
      if (!cloudConsent) {
        append(
          "stderr",
          "Allow cloud execution in Settings first. Java, C, and C++ are compiled by OnlineCompiler.io, so the source and program input leave this computer.",
        );
        finish("error");
        cloudAbort.current = null;
        return;
      }
      append(
        "system",
        "Sending this file and program input to the hosted compiler. Stopping the wait does not cancel a run the service already accepted.",
      );
      executeCompiled({ language, code, stdin, filename, files, signal: controller.signal })
        .then((result) => {
          if (cloudAbort.current !== controller) return;
          if (result.skippedFiles?.length) {
            append(
              "system",
              `Other files with their own main were not compiled: ${result.skippedFiles.join(", ")}.`,
            );
          }
          if (result.stdout) append("stdout", result.stdout);
          if (result.stderr) append("stderr", result.stderr);
          const kind = result.failureKind ? ` (${result.failureKind})` : "";
          append(
            "system",
            `Exit ${result.exitCode ?? "?"}${kind}. ${result.provider || "onlinecompiler"}.`,
          );
          finish(result.status === "success" ? "done" : "error");
          cloudAbort.current = null;
        })
        .catch((problem) => {
          if (problem?.name === "AbortError" || cloudAbort.current !== controller) return;
          append("stderr", problem.message || "The hosted compiler could not run that file.");
          finish("error");
          cloudAbort.current = null;
        });
      return;
    }
    if (active.current) discard(active.current);
    clearTimeout(timer.current);
    // JavaScript gets a fresh worker so leftover timers from an earlier run
    // cannot print into this one. Python keeps its worker to avoid reloading.
    if (language === "JavaScript") discard(language);
    if (!workers.current[language]) {
      workers.current[language] = new Worker(
        new URL("../lib/runner.worker.js", import.meta.url),
        { type: "module" },
      );
    }
    const worker = workers.current[language];
    active.current = language;
    setOutput([]);
    setStatus("running");
    append("system", `$ run ${filename}`);
    worker.onmessage = ({ data }) => {
      if (worker !== workers.current[language]) return;
      if (data.type === "output") append(data.stream, data.text);
      else if (data.type === "loading") {
        setStatus("loading");
        append("system", "Loading Python (first run downloads the runtime)…");
      } else if (data.type === "started") {
        setStatus("running");
        timer.current = setTimeout(() => {
          discard(language);
          append(
            "stderr",
            `Stopped after ${RUN_TIMEOUT_MS / 1000} seconds. Check for an infinite loop.`,
          );
          finish("stopped");
        }, RUN_TIMEOUT_MS);
      } else if (data.type === "done" && active.current === language) {
        append("system", "Program finished.");
        finish("done");
      } else if (data.type === "failed" && active.current === language) {
        finish("error");
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      append(
        "stderr",
        event.message || "The code runner stopped unexpectedly.",
      );
      discard(language);
      finish("error");
    };
    worker.postMessage({ language, code, stdin, filename });
  }

  function stop() {
    if (cloudAbort.current) {
      cloudAbort.current.abort();
      cloudAbort.current = null;
      append(
        "system",
        "Stopped waiting. A run the compiler service already accepted is not cancelled from here.",
      );
      finish("stopped");
      return;
    }
    if (!active.current) return;
    discard(active.current);
    append("system", "Stopped by user.");
    finish("stopped");
  }

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      Object.values(workers.current).forEach((worker) => worker.terminate());
    },
    [],
  );

  return {
    status,
    output,
    run,
    stop,
    clear: () => setOutput([]),
    busy: status === "running" || status === "loading",
  };
}
