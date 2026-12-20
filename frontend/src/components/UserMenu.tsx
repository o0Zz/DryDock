import { Check, ChevronDown, KeyRound, Languages, LogOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../auth";
import { LANGUAGES, useI18n } from "../i18n";

/** Topbar account menu: who is signed in, the account page, the language and sign out. */
export default function UserMenu() {
  const { user, logout } = useAuth();
  const { language, setLanguage, t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const location = useLocation();

  useEffect(() => setOpen(false), [location.pathname, location.search]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  if (!user) return null;

  return (
    <div className="user-menu" ref={rootRef}>
      <button
        type="button"
        ref={buttonRef}
        className="user-menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("Account menu")}
        onClick={() => setOpen((previous) => !previous)}
      >
        <span className="user-avatar" aria-hidden>
          {user.username.slice(0, 1).toUpperCase()}
        </span>
        <span className="user-menu-name">{user.username}</span>
        <ChevronDown size={14} className="user-menu-chevron" />
      </button>
      {open && (
        <div className="user-menu-dropdown" role="menu">
          <div className="user-menu-header">
            <span className="user-avatar large" aria-hidden>
              {user.username.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <div className="user-menu-header-name">{user.username}</div>
              <div className="user-menu-role">
                {user.is_admin ? t("Administrator") : t("User")} · v{__APP_VERSION__}
              </div>
            </div>
          </div>
          <Link className="user-menu-item" role="menuitem" to="/settings?tab=account">
            <KeyRound size={15} /> {t("Password and API tokens")}
          </Link>
          <div className="user-menu-section">
            <Languages size={15} /> {t("Language")}
          </div>
          {LANGUAGES.map((option) => (
            <button
              key={option.code}
              type="button"
              role="menuitemradio"
              aria-checked={language === option.code}
              className="user-menu-item indent"
              onClick={() => setLanguage(option.code)}
            >
              <span className="user-menu-check">
                {language === option.code && <Check size={14} />}
              </span>
              {option.label}
            </button>
          ))}
          <div className="user-menu-separator" />
          <button
            type="button"
            role="menuitem"
            className="user-menu-item sign-out"
            onClick={() => logout()}
          >
            <LogOut size={15} /> {t("Sign out")}
          </button>
        </div>
      )}
    </div>
  );
}
