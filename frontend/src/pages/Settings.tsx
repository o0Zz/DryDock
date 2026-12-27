import {
  ArrowUpCircle,
  CalendarClock,
  KeyRound,
  Play,
  RefreshCw,
  Save,
  ScrollText,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users as UsersIcon,
  type LucideIcon,
} from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import AiSettings from "../components/AiSettings";
import AppLogs from "../components/AppLogs";
import { useConfirm } from "../components/ConfirmDialog";
import GitCredentials from "../components/GitCredentials";
import RowTitle, { RowIcon } from "../components/RowTitle";
import RegistryCredentials from "../components/RegistryCredentials";
import Tabs from "../components/Tabs";
import UserAdmin from "../components/UserAdmin";
import { formatDate } from "../format";
import { JOBS_CHANGED_EVENT } from "../hooks/useJobs";
import { useLoad } from "../hooks/useLoad";
import { useUrlTab } from "../hooks/useUrlTab";
import { fillElements, msg, useT } from "../i18n";
import type { SettingsPatch } from "../types";

type Tab = "schedules" | "credentials" | "ai" | "users" | "logs" | "system";

const TABS: { id: Tab; label: string; icon: LucideIcon; adminOnly?: boolean }[] = [
  { id: "schedules", label: msg("Schedules & alerts"), icon: CalendarClock },
  { id: "credentials", label: msg("Credentials"), icon: KeyRound, adminOnly: true },
  { id: "ai", label: msg("AI assistant"), icon: Sparkles, adminOnly: true },
  { id: "users", label: msg("Users"), icon: UsersIcon, adminOnly: true },
  { id: "logs", label: msg("Logs"), icon: ScrollText, adminOnly: true },
  { id: "system", label: msg("System"), icon: Server },
];

// Index 0 is Monday, like APScheduler's day_of_week.
const WEEKDAYS = [
  msg("Monday"),
  msg("Tuesday"),
  msg("Wednesday"),
  msg("Thursday"),
  msg("Friday"),
  msg("Saturday"),
  msg("Sunday"),
];

/** A translated phrase with fields in its {placeholders}, so word order follows the language. */
function Phrase({ text, parts }: { text: string; parts: Record<string, ReactNode> }) {
  return <span className="schedule-when">{fillElements(text, parts)}</span>;
}

function HourSelect({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled: boolean;
  onChange: (hour: number) => void;
}) {
  const t = useT();
  return (
    <select
      aria-label={t("Hour")}
      disabled={disabled}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
    >
      {Array.from({ length: 24 }, (_, hour) => (
        <option key={hour} value={hour}>
          {`${String(hour).padStart(2, "0")}:00`}
        </option>
      ))}
    </select>
  );
}

function EveryHours({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled: boolean;
  onChange: (hours: number) => void;
}) {
  const t = useT();
  return (
    <Phrase
      text={t("every {hours} hours")}
      parts={{
        hours: (
          <input
            type="number"
            min={1}
            max={720}
            aria-label={t("Hours between runs")}
            disabled={disabled}
            value={value}
            onChange={(event) => onChange(Number(event.target.value))}
          />
        ),
      }}
    />
  );
}

/** One scheduled job on one line: what it does, on or off, when, next run, run now. */
function ScheduleRow({
  icon,
  name,
  detail,
  title,
  enabled,
  onToggle,
  next,
  editable,
  onRun,
  children,
}: {
  icon: ReactNode;
  name: string;
  detail: ReactNode;
  title: string;
  enabled: boolean;
  onToggle: (on: boolean) => void;
  next: string | null;
  editable: boolean;
  onRun: () => void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <tr className={enabled ? undefined : "schedule-off"}>
      <td>
        <RowTitle icon={<RowIcon>{icon}</RowIcon>} name={name} title={title} sub={[detail]} />
      </td>
      <td>
        <input
          type="checkbox"
          aria-label={t("Run {name} on a schedule", { name })}
          disabled={!editable}
          checked={enabled}
          onChange={(event) => onToggle(event.target.checked)}
        />
      </td>
      <td>{children}</td>
      <td className="muted">{enabled ? formatDate(next, t("after saving")) : t("off")}</td>
      <td>
        {editable && (
          <div className="row-actions">
            <button type="button" className="secondary small" onClick={onRun}>
              <Play size={14} /> {t("Run now")}
            </button>
          </div>
        )}
      </td>
    </tr>
  );
}

export default function Settings() {
  const t = useT();
  const confirm = useConfirm();
  const { user } = useAuth();
  // In the URL, so a reload or a shared link opens the same tab.
  const [searchParams] = useSearchParams();
  const tabs = TABS.filter((candidate) => !candidate.adminOnly || user?.is_admin);
  const [tab, setTab] = useUrlTab<Tab>(
    tabs.map((candidate) => candidate.id),
    "schedules",
    { alwaysInUrl: true },
  );
  const [draft, setDraft] = useState<SettingsPatch>({});
  // A reload drops the draft: the form shows what is stored.
  const {
    data: settings,
    setData: setSettings,
    error,
    setError,
    reload: load,
  } = useLoad(async () => {
    const loaded = await api.getSettings();
    setDraft({});
    return loaded;
  }, []);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Password and tokens moved to the user's own page.
  if (searchParams.get("tab") === "account") return <Navigate to="/account" replace />;
  if (error && !settings)
    return <div className="error">{t("Failed to load settings: {error}", { error })}</div>;
  if (!settings) return <div>{t("Loading…")}</div>;

  // The draft holds only fields the user touched, so a save is always a patch.
  const formValues = { ...settings, ...draft };
  const editable = !!user?.is_admin;
  const dirty = Object.keys(draft).length > 0;

  function edit(patch: SettingsPatch): void {
    setDraft((previous) => ({ ...previous, ...patch }));
    setNotice(null);
  }

  async function runNow(launch: () => Promise<unknown>): Promise<void> {
    setError(null);
    try {
      await launch();
      // The topbar's Jobs list picks it up at once.
      window.dispatchEvent(new Event(JOBS_CHANGED_EVENT));
      setNotice(t("Started. Follow it in Jobs, at the top."));
    } catch (runError) {
      setError((runError as Error).message);
    }
  }

  async function pruneNow(): Promise<void> {
    const confirmed = await confirm({
      title: t("Prune unused images?"),
      message: t(
        "Removes every image no container uses, running or stopped. They will need to be pulled again.",
      ),
      confirmLabel: t("Prune"),
      tone: "danger",
    });
    if (confirmed) await runNow(api.pruneImages);
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateSettings(draft);
      setSettings(updated);
      setDraft({});
      setNotice(t("Settings saved."));
    } catch (saveError) {
      setError((saveError as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="row-between">
        <h1>{t("Settings")}</h1>
        <button type="button" className="secondary" onClick={load}>
          <RefreshCw size={15} /> {t("Reload")}
        </button>
      </div>
      <p className="muted page-subtitle">{t("These settings apply to the whole server.")}</p>

      {error && <div className="error">{error}</div>}
      {notice && <div className="output ok padded">{notice}</div>}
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
        {!user?.is_admin && (
          <p className="muted">
            {t("You are signed in as a standard user — these settings are read-only.")}
          </p>
        )}
        <form onSubmit={save}>
          <section className="section">
            <h2>{t("Schedules")}</h2>
            <div className="run-table-wrap">
              <table className="projects-table run-table schedule-table">
                <thead>
                  <tr>
                    <th>{t("Job")}</th>
                    <th>{t("On")}</th>
                    <th>{t("When")}</th>
                    <th>{t("Next run")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  <ScheduleRow
                    icon={<ShieldCheck size={13} />}
                    name={t("CVE scans")}
                    detail={t("Trivy scan of every running image")}
                    title={t("Runs a Trivy scan across every image used by a running container.")}
                    enabled={formValues.scan_schedule_enabled}
                    onToggle={(on) => edit({ scan_schedule_enabled: on })}
                    next={settings.next_scan_run}
                    editable={editable}
                    onRun={() => void runNow(api.scanRunning)}
                  >
                    <EveryHours
                      value={formValues.scan_interval_hours}
                      disabled={!editable || !formValues.scan_schedule_enabled}
                      onChange={(hours) => edit({ scan_interval_hours: hours })}
                    />
                  </ScheduleRow>
                  <ScheduleRow
                    icon={<ArrowUpCircle size={13} />}
                    name={t("Update checks")}
                    detail={t("Registry digests and tags, nothing downloaded")}
                    title={t(
                      "Compares each image digest against its registry. No layers are downloaded.",
                    )}
                    enabled={formValues.update_check_enabled}
                    onToggle={(on) => edit({ update_check_enabled: on })}
                    next={settings.next_update_run}
                    editable={editable}
                    onRun={() => void runNow(() => api.checkUpdates())}
                  >
                    <EveryHours
                      value={formValues.update_check_interval_hours}
                      disabled={!editable || !formValues.update_check_enabled}
                      onChange={(hours) => edit({ update_check_interval_hours: hours })}
                    />
                  </ScheduleRow>
                  <ScheduleRow
                    icon={<RefreshCw size={13} />}
                    name={t("Auto-update")}
                    detail={
                      <Phrase
                        text={t("services labelled {label}")}
                        parts={{ label: <code>drydock.update: auto</code> }}
                      />
                    }
                    title={t(
                      "Pulls and recreates each running service labelled {label} when its tag was rebuilt or its git ref moved. A newer version tag is never applied, and services without the label are never touched.",
                      { label: "drydock.update: auto" },
                    )}
                    enabled={formValues.auto_update_enabled}
                    onToggle={(on) => edit({ auto_update_enabled: on })}
                    next={settings.next_auto_update_run}
                    editable={editable}
                    onRun={() => void runNow(api.runAutoUpdate)}
                  >
                    <Phrase
                      text={t("every day at {hour}")}
                      parts={{
                        hour: (
                          <HourSelect
                            value={formValues.auto_update_hour}
                            disabled={!editable || !formValues.auto_update_enabled}
                            onChange={(hour) => edit({ auto_update_hour: hour })}
                          />
                        ),
                      }}
                    />
                  </ScheduleRow>
                  <ScheduleRow
                    icon={<Trash2 size={13} />}
                    name={t("Image cleanup")}
                    detail={t("Unused images, like Prune on the Images page")}
                    title={t(
                      "Removes every image no container uses, like Prune on the Images page. Images of a stack that is down go too, and come back on its next pull or build.",
                    )}
                    enabled={formValues.image_prune_enabled}
                    onToggle={(on) => edit({ image_prune_enabled: on })}
                    next={settings.next_image_prune_run}
                    editable={editable}
                    onRun={() => void pruneNow()}
                  >
                    <Phrase
                      text={t("every {day} at {hour}")}
                      parts={{
                        day: (
                          <select
                            aria-label={t("Day")}
                            disabled={!editable || !formValues.image_prune_enabled}
                            value={formValues.image_prune_day}
                            onChange={(event) =>
                              edit({ image_prune_day: Number(event.target.value) })
                            }
                          >
                            {WEEKDAYS.map((day, index) => (
                              <option key={day} value={index}>
                                {t(day)}
                              </option>
                            ))}
                          </select>
                        ),
                        hour: (
                          <HourSelect
                            value={formValues.image_prune_hour}
                            disabled={!editable || !formValues.image_prune_enabled}
                            onChange={(hour) => edit({ image_prune_hour: hour })}
                          />
                        ),
                      }}
                    />
                  </ScheduleRow>
                </tbody>
              </table>
            </div>
            <p className="muted schedule-note">{t("Times are the server's clock.")}</p>
          </section>

          <section className="section">
            <h2>{t("Notifications")}</h2>
            <p className="muted">
              {fillElements(
                t(
                  "After a {scheduled} run, DryDock POSTs a JSON summary to this URL. Manual runs never notify.",
                ),
                { scheduled: <em>{t("scheduled")}</em> },
              )}
            </p>
            <div className="schedule-when wrap">
              <input
                type="text"
                className="grow"
                aria-label={t("Webhook URL")}
                placeholder="https://example.com/hooks/drydock"
                disabled={!editable}
                value={formValues.notify_webhook_url}
                onChange={(event) => edit({ notify_webhook_url: event.target.value })}
              />
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={formValues.notify_on_critical}
                  onChange={(event) => edit({ notify_on_critical: event.target.checked })}
                />
                {t("Critical CVEs found")}
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={formValues.notify_on_update}
                  onChange={(event) => edit({ notify_on_update: event.target.checked })}
                />
                {t("Updates available or applied")}
              </label>
            </div>
          </section>

          <section className="section">
            <label
              className="checkbox-label"
              title={t(
                "Icons in the container and stack lists. DryDock downloads each one once, from dashboard-icons and selfh.st (jsDelivr) or the exposed site's favicon, and keeps it in its data folder. The browser never calls out.",
              )}
            >
              <input
                type="checkbox"
                disabled={!editable}
                checked={formValues.app_icons_enabled}
                onChange={(event) => edit({ app_icons_enabled: event.target.checked })}
              />
              {t("Show app icons (off: letters only, nothing downloaded)")}
            </label>
          </section>

          <section className="section">
            <div className="button-row">
              <label htmlFor="web-link-host">{t("Address for port links")}</label>
              <input
                id="web-link-host"
                className="grow"
                placeholder={t("automatic")}
                disabled={!editable}
                value={formValues.web_link_host}
                onChange={(event) => edit({ web_link_host: event.target.value })}
              />
            </div>
            <p className="muted">
              {t(
                "A published port that answers HTTP gets a link. Empty: the address you open DryDock with, or the host's LAN address when that is a domain name (its proxy route leads to the public IP). Set a host name or IP to always use it.",
              )}
            </p>
          </section>

          {user?.is_admin && (
            <div className="button-row settings-save">
              <button type="submit" disabled={!dirty || saving}>
                <Save size={15} /> {saving ? t("Saving…") : t("Save settings")}
              </button>
              {dirty && (
                <button type="button" className="secondary" onClick={() => setDraft({})}>
                  {t("Discard changes")}
                </button>
              )}
            </div>
          )}
        </form>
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
