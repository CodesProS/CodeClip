import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const ICONS = {
  rename: "M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4",
  duplicate: "M8 8h12v12H8zM4 16V4h12",
  delete: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
};

function Icon({ name }) {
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
      <path d={ICONS[name]} />
    </svg>
  );
}

// "⋯" button that opens a small list of actions. The menu is rendered at the
// app root so scrolling panels and hover transforms never clip or shift it.
// actions: [{ label, icon: "rename" | "duplicate" | "delete", danger, onSelect }]
export default function ActionsMenu({ label, actions, className = "" }) {
  const [position, setPosition] = useState(null);
  const button = useRef(null);
  const menu = useRef(null);
  const open = Boolean(position);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector("button")?.focus({ preventScroll: true });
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

  function toggle(event) {
    event.preventDefault();
    event.stopPropagation();
    if (open) return setPosition(null);
    const rect = button.current.getBoundingClientRect();
    const menuHeight = actions.length * 40 + 12;
    const below = rect.bottom + menuHeight + 8 < window.innerHeight;
    setPosition({
      top: below ? rect.bottom + 4 : rect.top - menuHeight - 4,
      left: Math.max(8, rect.right - 170),
    });
  }
  function close() {
    setPosition(null);
    button.current?.focus();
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
        className={`more-button ${className}`.trim()}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            className="actions-menu"
            role="menu"
            aria-label={label}
            style={{ top: position.top, left: position.left }}
            onKeyDown={onMenuKey}
          >
            {actions.map((action) => (
              <button
                key={action.label}
                role="menuitem"
                className={action.danger ? "actions-menu__danger" : ""}
                onClick={() => {
                  setPosition(null);
                  action.onSelect();
                }}
              >
                <Icon name={action.icon} /> {action.label}
              </button>
            ))}
          </div>,
          button.current.closest(".app") || document.body,
        )}
    </>
  );
}
