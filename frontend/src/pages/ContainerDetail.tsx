import {
  ArrowUpCircle,
  ChevronLeft,
  Circle,
  Info,
  Pencil,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  SquareTerminal,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import ActionMenu from "../components/ActionMenu";
import { OpenWebButton } from "../components/WebLinks";
import { useConfirm } from "../components/ConfirmDialog";
import HealthBadge from "../components/HealthBadge";
import ImageName from "../components/ImageName";
import JobList from "../components/JobList";
import LogPanel from "../components/LogPanel";
import Meter from "../components/Meter";
import Tabs from "../components/Tabs";
import { hasUpdate } from "../components/UpdateBadge";
import {
  actionWhileBusy,
  CONTAINER_ACTION_ICONS,
  CONTAINER_ACTION_LABELS,
  ContainerConsole,
  containerActionsFor,
  containerStateLabel,
} from "../containerActions";
import { formatBytes } from "../format";
import { useContainerStats } from "../hooks/useContainerStats";
import { isActive, useJobs } from "../hooks/useJobs";
import { useUrlTab } from "../hooks/useUrlTab";
import { msg, useT } from "../i18n";
import { useFilterQuery, usePageFilter } from "../pageFilter";
import { askRetag, askUpdateService, retagUrl } from "../stackActions";
import type {
  ContainerAction,
  ContainerDetail as ContainerDetailData,
  Project,
  UpdateSummary,
  WebPort,
} from "../types";
import CvesTab from "./container/CvesTab";
import OverviewTab from "./container/OverviewTab";
import UpdatesTab from "./container/UpdatesTab";

const TABS = [
  { key: "overview", label: msg("Overview"), icon: Info },
  { key: "logs", label: msg("Logs"), icon: ScrollText },
  { key: "cves", label: msg("CVEs"), icon: ShieldAlert },
  { key: "updates", label: msg("Updates"), icon: ArrowUpCircle },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default function ContainerDetail() {
  const { id = "" } = useParams();
  const [tab, setTab] = useUrlTab<Tab>(
    TABS.map((entry) => entry.key),
    "overview",
  );
  const { user } = useAuth();
  const t = useT();
  const liveStats = useContainerStats()[id];
  const navigate = useNavigate();
  const confirm = useConfirm();

  const [detail, setDetail] = useState<ContainerDetailData | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ContainerAction | null>(null);
  const [showConsole, setShowConsole] = useState(false);
  // The new name while the rename form is open.
  const [newName, setNewName] = useState<string | null>(null);

  const load = useCallback((): void => {
    api
      .inspectContainer(id)
      .then((inspected) => {
        setDetail(inspected);
        setLoadError(null);
      })
      .catch((inspectError: Error) => setLoadError(inspectError.message));
  }, [id]);

  useEffect(() => {
    load();
    // The owning project gives a link back to the stack and its pull/redeploy actions.
    api
      .listProjects()
      .then((projectList) =>
        setProject(
          projectList.find((candidate) =>
            // The page may be opened by name or by a short ID.
            candidate.containers.some(
              (container) =>
                container.id === id || container.id.startsWith(id) || container.name === id,
            ),
          ) ?? null,
        ),
      )
      .catch(() => undefined);
  }, [id, load]);

  const runAction = useCallback(
    async (action: ContainerAction): Promise<void> => {
      setBusy(action);
      setError(null);
      try {
        await api.containerAction(id, action);
        load();
      } catch (actionError) {
        setError((actionError as Error).message);
      } finally {
        setBusy(null);
      }
    },
    [id, load],
  );

  // The header's Update: a job that recreates the container under a new id.
  const [headerUpdate, setHeaderUpdate] = useState<UpdateSummary | null>(null);
  const image = detail?.image;
  useEffect(() => {
    if (!image) return;
    api
      .listUpdates()
      .then((updateList) =>
        setHeaderUpdate(updateList.find((summary) => summary.image === image) ?? null),
      )
      .catch(() => undefined);
  }, [image]);
  // Its published ports that answer HTTP(S): the header's Open and the ports line link them.
  const [web, setWeb] = useState<WebPort[]>([]);
  const running = detail?.state === "running";
  useEffect(() => {
    if (!running) {
      setWeb([]);
      return;
    }
    api
      .webPorts(id)
      .then((found) => setWeb(Object.values(found)[0] ?? []))
      .catch(() => undefined);
  }, [id, running]);
  const name = detail?.name;
  const followRecreated = useCallback((): void => {
    api
      .listContainers()
      .then((containerList) => {
        const recreated = containerList.find((candidate) => candidate.name === name);
        if (recreated && recreated.id !== id) {
          navigate(`/containers/${recreated.id}${window.location.search}`, { replace: true });
        } else {
          load();
        }
      })
      .catch(() => undefined);
  }, [name, id, navigate, load]);
  const { jobs, start, dismiss } = useJobs(followRecreated, setError);
  const updatingThis = jobs.some((job) => job.label === `Update ${name}` && isActive(job));
  const updateThis = async (): Promise<void> => {
    if (!name) return;
    // A newer version tag means changing the file, not pulling the same tag again.
    if (headerUpdate?.newest_tag && project && detail) {
      if (await askRetag(confirm, name, detail.image, headerUpdate.newest_tag)) {
        navigate(retagUrl(project, detail.image, headerUpdate.newest_tag));
      }
      return;
    }
    if (await askUpdateService(confirm, name)) {
      await start(() => api.updateContainer(id));
    }
  };

  const rename = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (newName === null) return;
    setError(null);
    try {
      const renamed = await api.renameContainer(id, newName.trim());
      setNewName(null);
      // The page may have been opened by name, which no longer resolves.
      if (renamed.id !== id) navigate(`/containers/${renamed.id}`, { replace: true });
      else load();
    } catch (renameError) {
      setError((renameError as Error).message);
    }
  };

  // The first action stays a button (start, or stop), the others go in the menu.
  const stateActions = detail
    ? containerActionsFor(detail.state)
        .map((listed) => actionWhileBusy(listed, busy))
        .sort((a, b) => (a === "restart" ? -1 : b === "restart" ? 1 : 0))
    : [];

  if (loadError && !detail)
    return <div className="error">{t("Failed to load: {error}", { error: loadError })}</div>;
  if (!detail) return <div>{t("Loading…")}</div>;

  return (
    <div>
      <div className="crumb">
        {project ? (
          <>
            <Link to="/projects">{t("Stacks")}</Link>
            {" › "}
            <Link to={`/projects/${project.id}`}>{project.name}</Link>
            {detail.compose_service && ` › ${detail.compose_service}`}
          </>
        ) : (
          <Link to="/projects?view=containers">
            <ChevronLeft size={15} /> {t("All containers")}
          </Link>
        )}
      </div>
      <div className="row-between">
        <h1>
          {newName === null ? (
            <>{detail.name}</>
          ) : (
            <form
              className="button-row inline"
              style={{ display: "inline-flex" }}
              onSubmit={rename}
            >
              <input
                value={newName}
                autoFocus
                aria-label={t("New container name")}
                onChange={(event) => setNewName(event.target.value)}
              />
              <button type="submit" className="small" disabled={!newName.trim()}>
                {t("Rename")}
              </button>
              <button type="button" className="secondary small" onClick={() => setNewName(null)}>
                {t("Cancel")}
              </button>
              {detail.compose_service && (
                <span className="muted" style={{ fontSize: "0.8rem", fontWeight: "normal" }}>
                  {t("Compose restores its own name when it recreates the container.")}
                </span>
              )}
            </form>
          )}{" "}
          <span className={`badge ${detail.state}`}>
            <Circle size={8} fill="currentColor" /> {t(containerStateLabel(detail.state))}
          </span>
          <HealthBadge health={detail.health} />
        </h1>
        <div className="row-actions">
          <OpenWebButton web={web} />
          {detail.compose_service && (
            <button
              type="button"
              className={hasUpdate(headerUpdate) ? undefined : "secondary"}
              title={t("Pull or rebuild the image, then recreate this container")}
              disabled={updatingThis}
              onClick={() => void updateThis()}
            >
              <ArrowUpCircle size={15} /> {updatingThis ? t("Updating…") : t("Update")}
            </button>
          )}
          {stateActions.slice(0, 1).map((action) => {
            const Icon = CONTAINER_ACTION_ICONS[action];
            const label = t(CONTAINER_ACTION_LABELS[action]);
            return (
              <button
                key={action}
                type="button"
                className={action === "kill" ? "secondary kill-now" : "secondary"}
                // The kill that replaces a waiting stop stays clickable.
                disabled={busy !== null && !(action === "kill" && busy === "stop")}
                onClick={() => runAction(action)}
              >
                <Icon size={15} /> {busy === action ? t("{action}…", { action: label }) : label}
              </button>
            );
          })}
          <ActionMenu
            label={t("More actions for {name}", { name: detail.name })}
            items={[
              ...stateActions.slice(1).map((action) => ({
                label: t(CONTAINER_ACTION_LABELS[action]),
                icon: CONTAINER_ACTION_ICONS[action],
                danger: action === "kill",
                disabled: busy !== null && !(action === "kill" && busy === "stop"),
                onSelect: () => void runAction(action),
              })),
              user?.is_admin &&
                detail.state === "running" && {
                  label: t("Console"),
                  icon: SquareTerminal,
                  onSelect: () => setShowConsole(true),
                },
              {
                label: t("Rename…"),
                icon: Pencil,
                onSelect: () => setNewName(detail.name),
              },
              {
                label: t("Refresh"),
                icon: RefreshCw,
                separator: true,
                onSelect: load,
              },
            ]}
          />
        </div>
      </div>
      <div className="muted">
        <code>
          <ImageName image={detail.image} version={detail.image_version} />
        </code>
        {project && (
          <>
            {" · "}
            {t("stack")} <Link to={`/projects/${project.id}`}>{project.name}</Link>
            {detail.compose_service && ` / ${detail.compose_service}`}
          </>
        )}
        {liveStats && (
          <>
            {" · CPU "}
            {liveStats.cpu_percent.toFixed(1)}% · RAM {formatBytes(liveStats.memory_usage)} /{" "}
            {formatBytes(liveStats.memory_limit)}
          </>
        )}
      </div>
      {error && <div className="error">{error}</div>}
      <JobList jobs={jobs} onDismiss={dismiss} />

      <Tabs
        items={TABS.map(({ key, label, icon }) => ({ id: key, label: t(label), icon }))}
        active={tab}
        onChange={setTab}
      />

      {tab === "overview" && <OverviewTab detail={detail} isAdmin={!!user?.is_admin} web={web} />}
      {tab === "logs" && <LogsTab id={detail.id} name={detail.name} />}
      {tab === "cves" && <CvesTab image={detail.image} imageId={detail.image_id} />}
      {tab === "updates" && <UpdatesTab container={detail} project={project} />}

      {liveStats && tab === "overview" && (
        <section className="section">
          <h2>{t("Resources")}</h2>
          <ul className="fact-list">
            <li>
              <span>CPU</span>
              <span>
                {liveStats.cpu_percent.toFixed(1)}% <Meter percent={liveStats.cpu_percent} />
              </span>
            </li>
            <li>
              <span>{t("Memory")}</span>
              <span>
                {formatBytes(liveStats.memory_usage)} / {formatBytes(liveStats.memory_limit)}
                <Meter percent={liveStats.memory_percent} />
              </span>
            </li>
            <li>
              <span>{t("Network rx / tx")}</span>
              <span>
                {formatBytes(liveStats.network_rx)} / {formatBytes(liveStats.network_tx)}
              </span>
            </li>
            <li>
              <span>{t("Disk read / write")}</span>
              <span>
                {formatBytes(liveStats.block_read)} / {formatBytes(liveStats.block_write)}
              </span>
            </li>
            <li>
              <span>PIDs</span>
              <span>{liveStats.pids ?? "—"}</span>
            </li>
          </ul>
        </section>
      )}

      {showConsole && (
        <Suspense fallback={null}>
          <ContainerConsole
            containerId={detail.id}
            title={detail.name}
            onClose={() => setShowConsole(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

function LogsTab({ id, name }: { id: string; name: string }) {
  const t = useT();
  const filter = useFilterQuery();
  usePageFilter({ placeholder: t("Filter lines…") });
  return (
    <LogPanel inline title={name} url={`/api/logs/container/${id}?tail=200`} filter={filter} />
  );
}
