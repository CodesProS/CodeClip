import { useEffect, useRef, useState } from "react";

// One Download button that opens a small menu: the open file or the whole
// project as a ZIP. Closes on Escape, outside click, or after choosing.
export default function DownloadMenu({ file, fileCount, busy, onFile, onAll }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const button = useRef(null);
  const items = useRef([]);

  useEffect(() => {
    if (!open) return;
    items.current.find((item) => item && !item.disabled)?.focus();
    const closeOutside = (event) => {
      if (!wrap.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function close() {
    setOpen(false);
    button.current?.focus();
  }
  function choose(action) {
    setOpen(false);
    action();
  }
  function onMenuKey(event) {
    const enabled = items.current.filter((item) => item && !item.disabled);
    const index = enabled.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      enabled[(index + step + enabled.length) % enabled.length]?.focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div className="download-menu" ref={wrap}>
      <button
        ref={button}
        className="top-button top-button--primary"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={!fileCount || busy}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {busy ? "Preparing…" : "Download"}
        <span className="download-menu__caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <div
          className="download-menu__list"
          role="menu"
          aria-label="Download options"
          onKeyDown={onMenuKey}
        >
          <button
            ref={(node) => (items.current[0] = node)}
            role="menuitem"
            disabled={!file}
            onClick={() => choose(onFile)}
          >
            <strong>Download this file</strong>
            <span>{file ? file.name : "No file open"}</span>
          </button>
          <button
            ref={(node) => (items.current[1] = node)}
            role="menuitem"
            onClick={() => choose(onAll)}
          >
            <strong>Download all files</strong>
            <span>
              {fileCount} {fileCount === 1 ? "file" : "files"} as a .zip
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
