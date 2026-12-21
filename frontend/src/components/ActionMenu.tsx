import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  onSelect: () => void;
  /** Red text: removes or deletes something. */
  danger?: boolean;
  disabled?: boolean;
  title?: string;
  /** A line above it, to group the items. */
  separator?: boolean;
}

const MENU_WIDTH = 220;

/**
 * The "⋯" button and its menu: the actions a row or a page does not show as buttons,
 * each with its words. The menu is fixed to the viewport, so a table that scrolls
 * sideways (phone layout) does not clip it.
 */
export default function ActionMenu({
  items,
  label,
  small = false,
}: {
  /** `false` and `null` entries are skipped, for conditional items. */
  items: (MenuItem | false | null | undefined)[];
  label: string;
  small?: boolean;
}) {
  const shown = items.filter((item): item is MenuItem => !!item);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Below the button, right-aligned; above it when there is no room below.
  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    const height = menuRef.current?.offsetHeight ?? 0;
    const below = rect.bottom + 4;
    const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - 4 - height) : below;
    const left = Math.min(
      Math.max(8, rect.right - MENU_WIDTH),
      window.innerWidth - MENU_WIDTH - 8,
    );
    setPosition({ top, left });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (): void => setOpen(false);
    const closeOnOutsideClick = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) close();
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      close();
      buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    // A fixed menu would float away from its button.
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  if (shown.length === 0) return null;

  return (
    <>
      <button
        type="button"
        ref={buttonRef}
        className={`secondary icon-only action-menu-button${small ? " small" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setPosition(null);
          setOpen((previous) => !previous);
        }}
      >
        <MoreHorizontal size={small ? 14 : 16} />
      </button>
      {open && (
        <div
          ref={menuRef}
          className="action-menu"
          role="menu"
          style={{
            width: MENU_WIDTH,
            top: position?.top ?? 0,
            left: position?.left ?? 0,
            visibility: position ? "visible" : "hidden",
          }}
        >
          {shown.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.label} className="action-menu-entry">
                {item.separator && <div className="action-menu-separator" />}
                <button
                  type="button"
                  role="menuitem"
                  className={`action-menu-item${item.danger ? " danger" : ""}`}
                  disabled={item.disabled}
                  title={item.title}
                  onClick={() => {
                    setOpen(false);
                    item.onSelect();
                  }}
                >
                  {Icon ? <Icon size={15} /> : <span className="action-menu-spacer" />}
                  {item.label}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
