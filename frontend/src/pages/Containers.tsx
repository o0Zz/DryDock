import {
  ArrowUpCircle,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import AppIcon, { containerIcon } from "../components/AppIcon";
import ImageName from "../components/ImageName";
import JobList from "../components/JobList";
import LogPanel from "../components/LogPanel";
import { useConfirm } from "../components/ConfirmDialog";
import ContainerStatus from "../components/ContainerStatus";
import ScanBadge, { cveRank } from "../components/ScanBadge";
import SortHeader from "../components/SortHeader";
import Sparkline from "../components/Sparkline";
import UpdateAction from "../components/UpdateAction";
import Uptime from "../components/Uptime";
import { useContainerStats, useStatsHistory } from "../hooks/useContainerStats";
import {
  actionWhileBusy,
  CONTAINER_ACTION_ICONS,
  CONTAINER_ACTION_LABELS,
  ContainerConsole,
  containerActionsFor,
  containerStateRank,
} from "../containerActions";
import { formatBytes, formatDate, formatPorts } from "../format";
import { isActive, useJobs } from "../hooks/useJobs";
import { useSort } from "../hooks/useSort";
import { useT } from "../i18n";
import { askUpdateService } from "../stackActions";
import type {
  Container,
  ContainerAction,
  ContainerStats,
  Project,
  ScanSummary,
  StatsSample,
  UpdateSummary,
} from "../types";

export default function Containers() {
  const [containers, setContainers] = useState<Container[] | null>(null);
  const [scans, setScans] = useState<Record<string, ScanSummary>>({});
  const [error, setError] = useState<string | null>(null);
  const [updates, setUpdates] = useState<Record<string, UpdateSummary>>({});
  // Owning Compose project per container id, for the "edit tag" shortcut.
  const [projects, setProjects] = useState<Record<string, Project>>({});
  const [consoleFor, setConsoleFor] = useState<Container | null>(null);
  // Logs open over the list: no trip to the detail page to read them.
  const [logsFor, setLogsFor] = useState<Container | null>(null);
  // The auto-update schedule, for the tooltip of a labelled service's update button.
  const [autoUpdate, setAutoUpdate] = useState<{ enabled: boolean; hour: number } | null>(null);
  const { user } = useAuth();
  const stats = useContainerStats();
  const history = useStatsHistory(stats);
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const confirm = useConfirm();
  const t = useT();
  const sorting = useSort(containers, {
    storageKey: "drydock.sort.containers",
    columns: {
      name: (container) => container.name,
      image: (container) => container.image,
      cves: (container) => cveRank(scans[container.image]),
      status: (container) => containerStateRank(container.state),
      cpu: (container) => stats[container.id]?.cpu_percent,
      memory: (container) => stats[container.id]?.memory_usage,
    },
    initial: { column: "name", descending: false },
    descendingFirst: ["cves", "cpu", "memory"],
    filter: {
      placeholder: t("Filter containers…"),
      text: (container) => [
        container.name,
        container.image,
        container.compose_project,
        container.compose_service,
        container.state,
      ],
      open: (container) => navigate(`/containers/${container.id}`),
    },
  });

  const refresh = useCallback((): void => {
    api
      .listContainers()
      .then(setContainers)
      .catch((loadError: Error) => setError(loadError.message));
  }, []);

  const loadScans = useCallback((): void => {
    // Scans and update checks are best-effort context for the CVE / image
    // columns; a failure here shouldn't take down the whole container list.
    api
      .listScans()
      .then((scanList) => setScans(Object.fromEntries(scanList.map((scan) => [scan.image, scan]))))
      .catch(() => undefined);
    api
      .listUpdates()
      .then((updateList) =>
        setUpdates(Object.fromEntries(updateList.map((update) => [update.image, update]))),
      )
      .catch(() => undefined);
    api
      .listProjects()
      .then((projectList) =>
        setProjects(
          Object.fromEntries(
            projectList.flatMap((project) =>
              project.containers.map((container) => [container.id, project]),
            ),
          ),
        ),
      )
      .catch(() => undefined);
    api
      .getSettings()
      .then((settings) =>
        setAutoUpdate({ enabled: settings.auto_update_enabled, hour: settings.auto_update_hour }),
      )
      .catch(() => undefined);
  }, []);

  // A service labelled drydock.update=auto: its update button says when it runs on its own.
  const updateTitle = (container: Container): string => {
    if (!container.auto_update) return t("Pull or rebuild the image, then recreate this container");
    if (autoUpdate && !autoUpdate.enabled) {
      return t(
        "Labelled for auto-update, but auto-update is off in Settings. Click to update now.",
      );
    }
    return t(
      "Auto-update on: every day at {time}, when its tag is rebuilt or its git ref moves. Click to update now.",
      { time: `${String(autoUpdate?.hour ?? 4).padStart(2, "0")}:00` },
    );
  };

  // An update job recreates the container, so its id changes: reload both.
  const onJobSettled = useCallback((): void => {
    loadScans();
    refresh();
  }, [loadScans, refresh]);

  const { jobs, track, start, dismiss, busy: jobsRunning } = useJobs(onJobSettled, setError);

  useEffect(() => {
    refresh();
    loadScans();
  }, [refresh, loadScans]);

  const runAction = useCallback(
    async (id: string, action: ContainerAction): Promise<void> => {
      setBusy(`${id}:${action}`);
      try {
        await api.containerAction(id, action);
        refresh();
      } catch (actionError) {
        setError((actionError as Error).message);
      } finally {
        setBusy(null);
      }
    },
    [refresh],
  );

  const remove = useCallback(
    async (container: Container): Promise<void> => {
      const confirmed = await confirm({
        title: t("Delete container {name}?", { name: container.name }),
        message: t("Its named volumes are kept."),
        confirmLabel: t("Delete"),
        tone: "danger",
      });
      if (!confirmed) return;
      setBusy(`${container.id}:delete`);
      try {
        await api.deleteContainer(container.id);
        refresh();
      } catch (deleteError) {
        setError((deleteError as Error).message);
      } finally {
        setBusy(null);
      }
    },
    [refresh, confirm, t],
  );

  // Must match the job label of the container update route.
  const updating = (container: Container): boolean =>
    jobs.some((job) => job.label === `Update ${container.name}` && isActive(job));

  const update = async (container: Container): Promise<void> => {
    if (await askUpdateService(confirm, container.name)) {
      await start(() => api.updateContainer(container.id));
    }
  };

  // An image counts as "pending" while a job that names it is still in flight,
  // so its CVE cell shows progress instead of a stale result.
  const pendingImages = useMemo(() => {
    const images = new Set<string>();
    for (const job of jobs) {
      if (!isActive(job)) continue;
      // tasks.py reports per-image progress as "Scanning <image>".
      const progress = /^Scanning (.+)$/.exec(job.message ?? "");
      if (progress) images.add(progress[1]);
      // A queued single-image job is labelled "Scan <image>".
      const queued = /^Scan (.+)$/.exec(job.label);
      if (queued) images.add(queued[1]);
    }
    return images;
  }, [jobs]);

  if (error && !containers) return <div className="error">{t("Failed: {error}", { error })}</div>;
  if (!containers) return <div>{t("Loading…")}</div>;

  return (
    <div>
      <div className="row-between">
        <h1>{t("Containers")}</h1>
        <div className="button-row inline">
          <button
            type="button"
            className="secondary"
            disabled={jobsRunning}
            title={t("Run a Trivy CVE scan on every running image")}
            onClick={() => start(api.scanRunning)}
          >
            <ShieldCheck size={15} /> {t("Scan all for CVEs")}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={jobsRunning}
            title={t("Compare every image digest against its registry")}
            onClick={() => start(() => api.checkUpdates())}
          >
            <ArrowUpCircle size={15} /> {t("Check updates")}
          </button>
          <button type="button" className="secondary" onClick={refresh}>
            <RefreshCw size={15} /> {t("Refresh")}
          </button>
        </div>
      </div>

      <JobList jobs={jobs} onDismiss={dismiss} />
      {error && <div className="error">{error}</div>}

      {containers.length === 0 ? (
        <div className="empty">{t("No containers running.")}</div>
      ) : (
        <table className="projects-table compact">
          <thead>
            <tr>
              <SortHeader sorting={sorting} column="name">
                {t("Name")}
              </SortHeader>
              <SortHeader sorting={sorting} column="image">
                {t("Image")}
              </SortHeader>
              <SortHeader sorting={sorting} column="cves">
                {t("CVEs")}
              </SortHeader>
              <SortHeader sorting={sorting} column="status">
                {t("Status")}
              </SortHeader>
              <SortHeader sorting={sorting} column="cpu">
                CPU
              </SortHeader>
              <SortHeader sorting={sorting} column="memory">
                {t("Memory")}
              </SortHeader>
              <th>{t("Ports")}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sorting.rows.map((container) => (
              <tr key={container.id}>
                <td>
                  <div className="with-icon">
                    <AppIcon name={container.name} source={containerIcon(container)} />
                    <div>
                      <Link
                        className="row-name"
                        to={`/containers/${container.id}`}
                        title={t("Details, logs, CVEs and updates\nCreated {date}", {
                          date: formatDate(container.created_at),
                        })}
                      >
                        {container.name}
                      </Link>
                      {container.compose_project && (
                        <div className="row-sub">
                          {projects[container.id] ? (
                            <Link
                              to={`/projects/${projects[container.id].id}`}
                              title={t("Open the stack")}
                            >
                              {container.compose_project} / {container.compose_service}
                            </Link>
                          ) : (
                            `${container.compose_project} / ${container.compose_service ?? ""}`
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </td>
                <td>
                  <Link
                    className="plain-link"
                    to={`/containers/${container.id}?tab=updates`}
                    title={t("Update details")}
                  >
                    <ImageName image={container.image} version={container.image_version} />
                  </Link>
                  <div className="row-sub">
                    <UpdateAction
                      container={container}
                      update={updates[container.image]}
                      project={projects[container.id]}
                      pending={updating(container)}
                      onJob={track}
                      onError={setError}
                    />
                  </div>
                </td>
                <td>
                  <ScanBadge
                    scan={scans[container.image]}
                    imageId={container.image_id}
                    pending={pendingImages.has(container.image)}
                    onScan={() => start(() => api.scanImage(container.image))}
                    onOpen={() => navigate(`/containers/${container.id}?tab=cves`)}
                  />
                </td>
                <td>
                  <ContainerStatus
                    container={container}
                    title={t("Restart policy: {policy}", {
                      policy: container.restart_policy || "no",
                    })}
                  />
                  <div className="row-sub muted">
                    <Uptime container={container} />
                  </div>
                </td>
                <StatsCells stats={stats[container.id]} history={history[container.id] ?? []} />
                <td>
                  {formatPorts(container.ports)}
                </td>
                <td>
                  <div className="button-row inline">
                    <button
                      type="button"
                      className="secondary small icon-only"
                      title={t("Show the logs")}
                      aria-label={t("logs")}
                      onClick={() => setLogsFor(container)}
                    >
                      <ScrollText size={14} />
                    </button>
                    {containerActionsFor(container.state).map((listed) => {
                      const rowBusy = busy?.startsWith(`${container.id}:`)
                        ? (busy.slice(container.id.length + 1) as ContainerAction)
                        : null;
                      const action = actionWhileBusy(listed, rowBusy);
                      const Icon = CONTAINER_ACTION_ICONS[action];
                      const label = t(CONTAINER_ACTION_LABELS[action]);
                      return (
                        <button
                          key={listed}
                          type="button"
                          className={`secondary small icon-only${action === "kill" ? " kill-now" : ""}`}
                          title={action === listed ? label : t("Still stopping: kill it now")}
                          aria-label={label}
                          disabled={rowBusy === action}
                          onClick={() => runAction(container.id, action)}
                        >
                          <Icon size={14} />
                        </button>
                      );
                    })}
                    {/* Always there: a new git commit or a rebuilt tag is often known
                        before the next scheduled update check. */}
                    {container.compose_service && (
                      <button
                        type="button"
                        className={`secondary small icon-only${
                          container.auto_update ? " auto-update-on" : ""
                        }`}
                        title={updateTitle(container)}
                        aria-label={t("update")}
                        disabled={updating(container)}
                        onClick={() => void update(container)}
                      >
                        <ArrowUpCircle size={14} />
                      </button>
                    )}
                    {user?.is_admin && container.state === "running" && (
                      <button
                        type="button"
                        className="secondary small icon-only"
                        title={t("Open a shell in this container")}
                        aria-label={t("console")}
                        onClick={() => setConsoleFor(container)}
                      >
                        <SquareTerminal size={14} />
                      </button>
                    )}
                    {["exited", "created", "dead"].includes(container.state) && (
                      <button
                        type="button"
                        className="secondary small icon-only"
                        title={t("Delete this container")}
                        aria-label={t("delete")}
                        disabled={busy === `${container.id}:delete`}
                        onClick={() => remove(container)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {logsFor && (
        <LogPanel
          key={logsFor.id}
          title={logsFor.name}
          url={`/api/logs/container/${logsFor.id}?tail=200`}
          onClose={() => setLogsFor(null)}
        />
      )}

      {consoleFor && (
        <Suspense fallback={null}>
          <ContainerConsole
            key={consoleFor.id}
            containerId={consoleFor.id}
            title={consoleFor.name}
            onClose={() => setConsoleFor(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

function StatsCells({ stats, history }: { stats?: ContainerStats; history: StatsSample[] }) {
  const t = useT();
  if (!stats) {
    return (
      <>
        <td className="muted">—</td>
        <td className="muted">—</td>
      </>
    );
  }
  const cpu = history.map((sample) => sample.cpu_percent);
  const memory = history.map((sample) => sample.memory_usage);
  return (
    <>
      <td
        title={t("PIDs: {pids} · disk read {read} / write {write}", {
          pids: stats.pids ?? "?",
          read: formatBytes(stats.block_read),
          write: formatBytes(stats.block_write),
        })}
      >
        {stats.cpu_percent.toFixed(1)}%
        <Sparkline
          values={cpu}
          // Below 5% the line stays near the bottom: idle noise is not a trend.
          floor={5}
          hot={stats.cpu_percent >= 80}
          label={t("CPU over the last {minutes} min: {min}% to {max}%", {
            minutes: spanMinutes(history),
            min: Math.min(...cpu).toFixed(1),
            max: Math.max(...cpu).toFixed(1),
          })}
        />
      </td>
      <td
        title={t("Network rx {rx} / tx {tx}", {
          rx: formatBytes(stats.network_rx),
          tx: formatBytes(stats.network_tx),
        })}
      >
        {formatBytes(stats.memory_usage)}
        <span className="muted"> / {formatBytes(stats.memory_limit)}</span>
        <Sparkline
          values={memory}
          hot={stats.memory_percent >= 80}
          label={t("Memory over the last {minutes} min: {min} to {max}", {
            minutes: spanMinutes(history),
            min: formatBytes(Math.min(...memory)),
            max: formatBytes(Math.max(...memory)),
          })}
        />
      </td>
    </>
  );
}

/** Minutes the samples cover, at least 1. */
function spanMinutes(history: StatsSample[]): number {
  if (history.length < 2) return 1;
  const span = Date.parse(history[history.length - 1].at) - Date.parse(history[0].at);
  return Math.max(1, Math.round(span / 60000));
}
