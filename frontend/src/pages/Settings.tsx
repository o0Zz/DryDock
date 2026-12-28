import {
  CalendarClock,
  KeyRound,
  ScrollText,
  Server,
  Sparkles,
  Users as UsersIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import AiSettings from "../components/AiSettings";
import AppLogs from "../components/AppLogs";
import GitCredentials from "../components/GitCredentials";
import RegistryCredentials from "../components/RegistryCredentials";
import Tabs from "../components/Tabs";
import UserAdmin from "../components/UserAdmin";

import { useLoad } from "../hooks/useLoad";
import { useUrlTab } from "../hooks/useUrlTab";
import { fillElements, msg, useT } from "../i18n";

import PageHeader, { RefreshButton } from "../components/PageHeader";
import Messages, { Loading } from "../components/Messages";
import ScheduleSettings from "./settings/ScheduleSettings";

type Tab = "schedules" | "credentials" | "ai" | "users" | "logs" | "system";

const TABS: { id: Tab; label: string; icon: LucideIcon; adminOnly?: boolean }[] = [
  { id: "schedules", label: msg("Schedules & alerts"), icon: CalendarClock },
  { id: "credentials", label: msg("Credentials"), icon: KeyRound, adminOnly: true },
  { id: "ai", label: msg("AI assistant"), icon: Sparkles, adminOnly: true },
  { id: "users", label: msg("Users"), icon: UsersIcon, adminOnly: true },
  { id: "logs", label: msg("Logs"), icon: ScrollText, adminOnly: true },
  { id: "system", label: msg("System"), icon: Server },
];

export default function Settings() {
  const t = useT();
  const { user } = useAuth();
  // In the URL, so a reload or a shared link opens the same tab.
  const [searchParams] = useSearchParams();
  const tabs = TABS.filter((candidate) => !candidate.adminOnly || user?.is_admin);
  const [tab, setTab] = useUrlTab<Tab>(
    tabs.map((candidate) => candidate.id),
    "schedules",
    { alwaysInUrl: true },
  );
  const {
    data: settings,
    setData: setSettings,
    error,
    setError,
    reload: load,
  } = useLoad(api.getSettings, []);
  const [notice, setNotice] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  // Password and tokens moved to the user's own page.

  if (searchParams.get("tab") === "account") return <Navigate to="/account" replace />;
  if (error && !settings)
    return <div className="error">{t("Failed to load settings: {error}", { error })}</div>;
  if (!settings) return <Loading />;

  return (
    <div>
      <PageHeader
        title={t("Settings")}
        sub={t("These settings apply to the whole server.")}
        actions={<RefreshButton onClick={load} />}
      />

      <Messages error={error} notice={notice} />
      <Tabs
        items={tabs.map((candidate) => ({
          id: candidate.id,
          label: t(candidate.label),
          icon: candidate.icon,
          // The draft survives a tab change: flag it so it is not forgotten.
          dot: candidate.id === "schedules" && dirty,
        }))}
        active={tab}
        onChange={setTab}
      />

      <div className="settings-panel" hidden={tab !== "schedules"}>
        <ScheduleSettings
          settings={settings}
          onSaved={setSettings}
          onDirtyChange={setDirty}
          setError={setError}
          setNotice={setNotice}
        />
      </div>

      {user?.is_admin && (
        <div className="settings-panel" hidden={tab !== "credentials"}>
          <RegistryCredentials />
          <GitCredentials />
        </div>
      )}

      {user?.is_admin && tab === "ai" && (
        <div className="settings-panel">
          <AiSettings />
        </div>
      )}

      {/* Mounted only while open: its table drives the topbar filter. */}
      {user?.is_admin && tab === "users" && (
        <div className="settings-panel">
          <UserAdmin />
        </div>
      )}

      {user?.is_admin && tab === "logs" && (
        <div className="settings-panel">
          <AppLogs />
        </div>
      )}

      <div className="settings-panel" hidden={tab !== "system"}>
        <section className="section">
          <h2>{t("Environment")}</h2>
          <p className="muted">
            {fillElements(t("Set with {variables} environment variables; restart to change."), {
              variables: <code>DRYDOCK_*</code>,
            })}
          </p>
          <ul className="fact-list">
            <li>
              <span className="muted">{t("Compose repo")}</span>
              <code>{settings.repo_path}</code>
            </li>
            <li>
              <span className="muted">{t("Data directory")}</span>
              <code>{settings.data_path}</code>
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}
