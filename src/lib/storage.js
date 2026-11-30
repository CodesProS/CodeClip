import {
  guessLanguage,
  LANGUAGES,
  makeId,
  starterProjects,
} from "./project.js";

export const STORAGE_KEY = "codeclip.student.v2";
export const SETTINGS_KEY = "codeclip.settings.v2";
const PROTOTYPE_KEY = "codeclip.prototype.v1";

// Each account saves its projects under its own key, so accounts on the same
// browser never see each other's work.
export function projectsKey(userId) {
  return `${STORAGE_KEY}:${userId}`;
}

function validProjects(projects) {
  const unique = (items) =>
    new Set(items.map((item) => item?.id)).size === items.length;
  return (
    Array.isArray(projects) &&
    unique(projects) &&
    projects.every(
      (project) =>
        project &&
        typeof project.id === "string" &&
        typeof project.name === "string" &&
        LANGUAGES.includes(project.language) &&
        Number.isFinite(project.updatedAt) &&
        Array.isArray(project.files) &&
        unique(project.files) &&
        project.files.every(
          (file) =>
            file &&
            typeof file.id === "string" &&
            typeof file.name === "string" &&
            typeof file.code === "string" &&
            LANGUAGES.includes(file.language),
        ) &&
        (project.selectedFileId === null ||
          project.files.some((file) => file.id === project.selectedFileId)) &&
        Array.isArray(project.captures) &&
        unique(project.captures) &&
        project.captures.every(
          (capture) =>
            capture &&
            typeof capture.id === "string" &&
            typeof capture.label === "string" &&
            typeof capture.code === "string" &&
            typeof capture.filename === "string" &&
            Number.isFinite(capture.createdAt) &&
            ["demo", "image", "youtube"].includes(capture.sourceType) &&
            LANGUAGES.includes(capture.language) &&
            (capture.reference === undefined ||
              typeof capture.reference === "string"),
        ),
    )
  );
}

// Import text from the original prototype once.
function migratePrototype(old) {
  if (!Array.isArray(old.projects) || !old.data)
    throw new Error("Invalid prototype data");
  return old.projects.map((project) => {
    const data = old.data[project.id] || {};
    const files = (data.files || []).map((file) => ({
      id: makeId(),
      name: file.name,
      code: file.code,
      language: guessLanguage(file.name, project.language),
    }));
    return {
      id: String(project.id),
      name: project.name,
      language: LANGUAGES.includes(project.language)
        ? project.language
        : "Text",
      updatedAt: Date.now(),
      files,
      selectedFileId:
        files.find((file) => file.name === data.selectedFile)?.id ||
        files[0]?.id ||
        null,
      captures: (data.captureHistory || []).map((capture) => ({
        id: makeId(),
        label: capture.label || "Prototype sample",
        filename: capture.filename || "capture.txt",
        code: capture.code || "",
        sourceType: "demo",
        createdAt: Date.now(),
        language: guessLanguage(capture.filename || "capture.txt"),
      })),
    };
  });
}

// Projects saved before accounts existed (shared by everyone on this browser).
// The first account to log in adopts them, and they are then removed so no
// other account can see them.
function loadUnclaimedProjects(storage) {
  try {
    const shared = storage.getItem(STORAGE_KEY);
    if (shared !== null) {
      const projects = JSON.parse(shared).projects;
      if (validProjects(projects)) return projects;
    }
    const old = storage.getItem(PROTOTYPE_KEY);
    if (old !== null) {
      const projects = migratePrototype(JSON.parse(old));
      if (validProjects(projects)) return projects;
    }
  } catch {
    // Unreadable old data is left alone; the account starts fresh.
  }
  return null;
}

export function clearUnclaimedProjects(storage = window.localStorage) {
  storage.removeItem(STORAGE_KEY);
  storage.removeItem(PROTOTYPE_KEY);
}

export function loadProjects(storage = window.localStorage, key = STORAGE_KEY) {
  try {
    const raw = storage.getItem(key);
    if (raw !== null) {
      const projects = JSON.parse(raw).projects;
      if (!validProjects(projects)) throw new Error("Invalid saved projects");
      return { projects, error: "", canSave: true };
    }
    if (key !== STORAGE_KEY) {
      const unclaimed = loadUnclaimedProjects(storage);
      return {
        projects: unclaimed || starterProjects(),
        error: "",
        canSave: true,
        adoptedUnclaimed: Boolean(unclaimed),
      };
    }
    const old = storage.getItem(PROTOTYPE_KEY);
    const projects = old
      ? migratePrototype(JSON.parse(old))
      : starterProjects();
    if (!validProjects(projects)) throw new Error("Invalid prototype projects");
    return { projects, error: "", canSave: true };
  } catch {
    // Do not overwrite unreadable user data with the starter project.
    return {
      projects: starterProjects(),
      error:
        "Saved projects could not be read. This session will not overwrite them. Download any work you want to keep.",
      canSave: false,
    };
  }
}

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    return {
      theme: saved?.theme === "dark" ? "dark" : "light",
      fontSize: [12, 14, 16, 18].includes(saved?.fontSize)
        ? saved.fontSize
        : 14,
      wordWrap: saved?.wordWrap === true,
      aiMode: ["auto", "local", "cloud", "manual"].includes(saved?.aiMode)
        ? saved.aiMode
        : "auto",
      cloudConsent: saved?.cloudConsent === true,
    };
  } catch {
    return { theme: "light", fontSize: 14, wordWrap: false, aiMode: "auto", cloudConsent: false };
  }
}
