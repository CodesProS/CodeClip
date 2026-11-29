import { useEffect, useRef, useState } from "react";
import {
  clearUnclaimedProjects,
  loadProjects,
  projectsKey,
} from "../lib/storage";

// Loads and saves the projects of one account. App remounts this hook (via a
// `key`) whenever a different account logs in.
export default function useProjects(userId) {
  const key = projectsKey(userId);
  const [initial] = useState(() => {
    try {
      return loadProjects(localStorage, key);
    } catch {
      return loadProjects(
        {
          getItem() {
            throw new Error("Storage blocked");
          },
        },
        key,
      );
    }
  });
  const [projects, setProjects] = useState(initial.projects);
  const [savedProjects, setSavedProjects] = useState(null);
  const [saveError, setSaveError] = useState(initial.error);
  const latest = useRef(projects);
  latest.current = projects;
  const adopting = useRef(initial.adoptedUnclaimed);

  function write(list) {
    localStorage.setItem(key, JSON.stringify({ version: 2, projects: list }));
    if (adopting.current) {
      // Older shared projects now belong to this account only.
      clearUnclaimedProjects();
      adopting.current = false;
    }
  }

  useEffect(() => {
    if (!initial.canSave) return;
    const timer = setTimeout(() => {
      try {
        write(projects);
        setSavedProjects(projects);
        setSaveError("");
      } catch {
        setSaveError(
          "Browser storage is unavailable or full. Your work is in this tab; download your files before closing it.",
        );
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [projects, initial.canSave]);

  // Flush the latest version before a refresh, close, background transition,
  // or log out (when this hook unmounts).
  useEffect(() => {
    const flush = () => {
      if (!initial.canSave) return;
      try {
        write(latest.current);
      } catch {
        /* The visible save warning already directs users to downloads. */
      }
    };
    window.addEventListener("pagehide", flush);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, [initial.canSave]);

  function updateProject(id, change, touch = true) {
    setProjects((current) =>
      current.map((project) =>
        project.id === id
          ? {
              ...project,
              ...change(project),
              ...(touch ? { updatedAt: Date.now() } : {}),
            }
          : project,
      ),
    );
  }

  return {
    projects,
    setProjects,
    updateProject,
    saveError,
    saveStatus: saveError
      ? "Not saved to browser"
      : savedProjects === projects
        ? "Saved in this browser"
        : "Saving…",
  };
}
