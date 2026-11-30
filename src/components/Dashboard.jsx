import { useState } from "react";
import ActionsMenu from "./ActionsMenu";
import {
  EXTENSIONS,
  formatDate,
  LANGUAGES,
  projectLanguages,
} from "../lib/project";

function timeAgo(time, now = Date.now()) {
  const minutes = Math.round((now - time) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return formatDate(time);
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export default function Dashboard({
  projects,
  userName,
  onCreate,
  onEdit,
  onDuplicate,
  onDelete,
}) {
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState("All languages");
  const [sort, setSort] = useState("recent");
  const filtering = query.trim() || language !== "All languages";
  const visible = projects
    .filter(
      (project) =>
        project.name.toLowerCase().includes(query.trim().toLowerCase()) &&
        (language === "All languages" ||
          projectLanguages(project).includes(language)),
    )
    .sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : b.updatedAt - a.updatedAt,
    );
  const fileCount = projects.reduce((sum, item) => sum + item.files.length, 0);
  const captureCount = projects.reduce(
    (sum, item) => sum + (item.captures?.length || 0),
    0,
  );
  const firstName = userName?.trim().split(/\s+/)[0];

  return (
    <main id="main" tabIndex={-1} className="dashboard__content">
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            {firstName ? `Welcome back, ${firstName}` : "My projects"}
          </p>
          <h1>From tutorial to source code.</h1>
          <p>Keep your captures, notes, and code in one workspace.</p>
        </div>
        <button className="button button--primary" onClick={onCreate}>
          + New project
        </button>
      </div>

      {projects.length > 0 && (
        <dl className="dashboard-stats">
          <div>
            <dt>Projects</dt>
            <dd>{projects.length}</dd>
          </div>
          <div>
            <dt>Files</dt>
            <dd>{fileCount}</dd>
          </div>
          <div>
            <dt>Captures</dt>
            <dd>{captureCount}</dd>
          </div>
        </dl>
      )}

      <div className="project-controls" role="search">
        <label className="project-search">
          <span className="visually-hidden">Search projects</span>
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4" />
          </svg>
          <input
            type="search"
            placeholder="Search projects…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <label className="control-select">
          <span className="visually-hidden">Language</span>
          <select
            value={language}
            onChange={(event) => setLanguage(event.target.value)}
          >
            {["All languages", ...LANGUAGES].map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="control-select">
          <span className="visually-hidden">Sort by</span>
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value)}
          >
            <option value="recent">Recently updated</option>
            <option value="name">Name (A–Z)</option>
          </select>
        </label>
      </div>

      <p className="results-count" role="status">
        {filtering
          ? `${plural(visible.length, "project")} found`
          : plural(visible.length, "project")}
      </p>

      <div className="project-grid">
        {visible.map((project) => {
          const preview = project.files[0];
          const href = `#project/${encodeURIComponent(project.id)}`;
          return (
            <article className="project-card" key={project.id}>
              <div className="project-card__top">
                <div className="project-card__badges">
                  {projectLanguages(project).map((item) => (
                    <span className="language-badge" key={item}>
                      {item}
                    </span>
                  ))}
                </div>
                <ActionsMenu
                  label={`More actions for ${project.name}`}
                  className="project-card__more"
                  actions={[
                    {
                      label: "Edit details",
                      icon: "rename",
                      onSelect: () => onEdit(project),
                    },
                    {
                      label: "Duplicate",
                      icon: "duplicate",
                      onSelect: () => onDuplicate(project),
                    },
                    {
                      label: "Delete",
                      icon: "delete",
                      danger: true,
                      onSelect: () => onDelete(project),
                    },
                  ]}
                />
              </div>
              <h2>
                <a href={href} className="project-card__link">
                  {project.name}
                </a>
              </h2>
              <div className="mini-window" aria-hidden="true">
                <div className="mini-window__bar">
                  <i />
                  <i />
                  <i />
                  <span>{preview?.name || "empty project"}</span>
                </div>
                <pre className="mini-code">
                  {preview?.code.slice(0, 220) ||
                    "Your next idea starts here.\nAdd a capture or create a file."}
                </pre>
              </div>
              {project.files.length > 0 && (
                <ul className="file-chips" aria-label="Files">
                  {project.files.slice(0, 3).map((file) => (
                    <li key={file.id}>
                      <span>{EXTENSIONS[file.language]}</span>
                      {file.name}
                    </li>
                  ))}
                  {project.files.length > 3 && (
                    <li className="file-chips__more">
                      +{project.files.length - 3} more
                    </li>
                  )}
                </ul>
              )}
              <footer className="project-card__footer">
                <span>
                  {plural(project.files.length, "file")} ·{" "}
                  {plural(project.captures?.length || 0, "capture")}
                </span>
                <span title={formatDate(project.updatedAt)}>
                  Updated {timeAgo(project.updatedAt)}
                </span>
              </footer>
            </article>
          );
        })}
      </div>

      {!visible.length && (
        <div className="empty-state">
          <h2>
            {filtering
              ? "No matching projects"
              : "Make room for your first idea."}
          </h2>
          <p>
            {filtering
              ? "Try another search or clear your filters."
              : "Create a project, then bring in a sample or screenshot."}
          </p>
          <button
            className="button"
            onClick={() => {
              if (filtering) {
                setQuery("");
                setLanguage("All languages");
              } else onCreate();
            }}
          >
            {filtering ? "Clear filters" : "Create project"}
          </button>
        </div>
      )}
    </main>
  );
}
