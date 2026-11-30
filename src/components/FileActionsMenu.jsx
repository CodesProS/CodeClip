import { useEffect, useRef, useState } from "react";

// "⋯" button beside a file name that opens Rename / Delete. The menu is
// fixed-positioned so the scrolling file panel never clips it.
function Icon({ d }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

export default function FileActionsMenu({ name, onRename, onDelete }) {
  const [position, setPosition] = useState(null);
  const button = useRef(null);
  const menu = useRef(null);
  const open = Boolean(position);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector("button")?.focus();
    const closeOutside = (event) => {
      if (
        !menu.current?.contains(event.target) &&
        !button.current?.contains(event.target)
      )
        setPosition(null);
    };
    const closeNow = () => setPosition(null);
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("resize", closeNow);
    window.addEventListener("scroll", closeNow, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("resize", closeNow);
      window.removeEventListener("scroll", closeNow, true);
    };
  }, [open]);

  function toggle() {
    if (open) return setPosition(null);
    const rect = button.current.getBoundingClientRect();
    const menuHeight = 96;
    const below = rect.bottom + menuHeight + 8 < window.innerHeight;
    setPosition({
      top: below ? rect.bottom + 4 : rect.top - menuHeight - 4,
      left: Math.max(8, rect.right - 160),
    });
  }
  function close() {
    setPosition(null);
    button.current?.focus();
  }
  function choose(action) {
    setPosition(null);
    action();
  }
  function onMenuKey(event) {
    const items = [...menu.current.querySelectorAll("button")];
    const index = items.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(index + step + items.length) % items.length].focus();
    } else if (event.key === "Tab") {
      setPosition(null);
    }
  }

  return (
    <>
      <button
        ref={button}
        className="file-more"
        aria-label={`More actions for ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <div
          ref={menu}
          className="file-menu"
          role="menu"
          aria-label={`Actions for ${name}`}
          style={{ top: position.top, left: position.left }}
          onKeyDown={onMenuKey}
        >
          <button role="menuitem" onClick={() => choose(onRename)}>
            <Icon d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" /> Rename
          </button>
          <button
            role="menuitem"
            className="file-menu__danger"
            onClick={() => choose(onDelete)}
          >
            <Icon d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />{" "}
            Delete
          </button>
        </div>
      )}
    </>
  );
}
