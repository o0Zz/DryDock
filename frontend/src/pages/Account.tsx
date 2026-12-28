import { LogOut, ShieldCheck, User as UserIcon } from "lucide-react";
import { useAuth } from "../auth";
import ApiTokens from "../components/ApiTokens";
import ChangePassword from "../components/ChangePassword";
import { LANGUAGES, useI18n } from "../i18n";
import PageHeader from "../components/PageHeader";

/** The signed-in user's own page: password, API tokens, preferences. Settings is server-wide. */
export default function Account() {
  const { user, logout } = useAuth();
  const { language, setLanguage, t } = useI18n();
  if (!user) return null;

  return (
    <div>
      <PageHeader title={t("Your account")} />

      <div className="account-header">
        <span className="user-avatar large" aria-hidden>
          {user.username.slice(0, 1).toUpperCase()}
        </span>
        <div>
          <div className="account-name">
            {user.username}
            <span className={`badge ${user.is_admin ? "admin-badge" : ""}`}>
              {user.is_admin ? <ShieldCheck size={12} /> : <UserIcon size={12} />}
              {user.is_admin ? t("admin") : t("user")}
            </span>
          </div>
          <div className="muted">
            {t("Member since {date}", { date: new Date(user.created_at).toLocaleDateString() })}
          </div>
        </div>
      </div>

      {/* Same cards as the Settings tabs. */}
      <div className="settings-panel">
        <ChangePassword title={t("Password")} />
        <ApiTokens />

        <section className="section">
          <h2>{t("Preferences")}</h2>
          <fieldset className="account-language">
            <legend>{t("Language")}</legend>
            {LANGUAGES.map((option) => (
              <label key={option.code}>
                <input
                  type="radio"
                  name="language"
                  checked={language === option.code}
                  onChange={() => setLanguage(option.code)}
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          <p className="muted">{t("Saved in this browser.")}</p>
        </section>

        <section className="section">
          <button type="button" className="secondary" onClick={() => logout()}>
            <LogOut size={15} /> {t("Sign out")}
          </button>
        </section>
      </div>
    </div>
  );
}
