import {
  ArrowUpCircle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  RotateCw,
  ScrollText,
  ShieldCheck,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import {
  actionWhileBusy,
  CONTAINER_ACTION_ICONS,
  CONTAINER_ACTION_LABELS,
  ContainerConsole,
  containerActionsFor,
} from "../containerActions";
import { formatBytes, formatDate, formatPorts } from "../format";
import { isActive } from "../hooks/useJobs";
import { useT } from "../i18n";
import {
  askRetag,
  askUpdateService,
  confirmStackAction,
  primaryStackAction,
  retagUrl,
  STACK_ACTION_HINTS,
  STACK_ACTION_ICONS,
  STACK_ACTION_LABELS,
  STACK_ACTIONS,
  stackActionLabel,
  stackImages,
  stackMenuItems,
  stackQuickRestart,
} from "../stackActions";
import type {
  Container,
  ContainerAction,
  ContainerStats,
  Job,
  Project,
  ProjectAction,
  ScanSummary,
  StatsSample,
  UpdateSummary,
} from "../types";
import ActionMenu, { type MenuItem } from "./ActionMenu";
import AppIcon, { containerIcon, projectIcon } from "./AppIcon";
import { useConfirm } from "./ConfirmDialog";
import ContainerStatus from "./ContainerStatus";
import ImageName from "./ImageName";
import LogPanel from "./LogPanel";
import ScanBadge from "./ScanBadge";
import Sparkline from "./Sparkline";
import UpdateAction from "./UpdateAction";
import { hasUpdate } from "./UpdateBadge";
import Uptime from "./Uptime";

/** Everything a container row reads, keyed like the API lists. */
export interface RunContext {
  scans: Record<string, ScanSummary>;
  updates: Record<string, UpdateSummary>;
  stats: Record<string, ContainerStats>;
  history: Record<string, StatsSample[]>;
  /** Owning stack per container id. */
  projectOf: Record<string, Project>;
  jobs: Job[];
  isAdmin: boolean;
  autoUpdate: { enabled: boolean; hour: number } | null;
  start: (launch: () => Promise<Job>) => Promise<void>;
  track: (job: Job) => void;
  setError: (message: string) => void;
  refresh: () => void;
}

/** A small icon-only button for the actions used every day (logs, restart). */
function QuickButton({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: typeof ScrollText;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="secondary small icon-only"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={14} />
    </button>
  );
}

/**
 * The CVE and update context of the run tables, keyed by image, and the auto-update
 * settings. Best effort: the lists work without it. Call `reload` to (re)load the checks.
 */
export function useRunChecks() {
  const [scans, setScans] = useState<Record<string, ScanSummary>>({});
  const [updates, setUpdates] = useState<Record<string, UpdateSummary>>({});
  const [autoUpdate, setAutoUpdate] = useState<RunContext["autoUpdate"]>(null);

  const reload = useCallback((): void => {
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
  }, []);

  useEffect(() => {
    api
      .getSettings()
      .then((settings) =>
        setAutoUpdate({ enabled: settings.auto_update_enabled, hour: settings.auto_update_hour }),
      )
      .catch(() => undefined);
  }, []);

  return { scans, updates, autoUpdate, reload };
}

// --- Stack summaries ----------------------------------------------------------

/** Down, then stopped, partial and up, so stacks that need a look come first. */
export function stackRank(project: Project): number {
  const total = project.containers.length;
  if (total === 0) return 0;
  const running = project.containers.filter((container) => container.state === "running").length;
  return running === 0 ? 1 : running < total ? 2 : 3;
}

export function StackStatus({ project }: { project: Project }) {
  const t = useT();
  const total = project.containers.length;
  if (total === 0) return <span className="badge">{t("down")}</span>;
  const running = project.containers.filter((container) => container.state === "running").length;
  if (running === total)
    return <span className="badge running">{t("up ({running})", { running })}</span>;
  if (running === 0)
    return <span className="badge exited">{t("stopped ({total})", { total })}</span>;
  return (
    <span className="badge paused">{t("partial ({running}/{total})", { running, total })}</span>
  );
}

/** CVE counts over the stack's images, each image once. Null when none was scanned. */
export function stackCves(
  project: Project,
  scans: Record<string, ScanSummary>,
): { critical: number; high: number; total: number } | null {
  const images = stackImages(project);
  let found = false;
  const sum = { critical: 0, high: 0, total: 0 };
  for (const image of images) {
    const scan = scans[image];
    if (!scan || scan.error) continue;
    found = true;
    sum.critical += scan.critical;
    sum.high += scan.high;
    sum.total += scan.critical + scan.high + scan.medium + scan.low + scan.unknown;
  }
  return found ? sum : null;
}

/** Same ordering as `cveRank`: critical first, then high. */
export function stackCveRank(project: Project, scans: Record<string, ScanSummary>): number | null {
  const sum = stackCves(project, scans);
  return sum ? sum.critical * 1e8 + sum.high * 1e4 + sum.total : null;
}

/** Sum of a stat over the stack's containers; undefined before the first poll. */
export function stackStat(
  project: Project,
  stats: Record<string, ContainerStats>,
  pick: (entry: ContainerStats) => number,
): number | undefined {
  const values = project.containers
    .map((container) => stats[container.id])
    .filter((entry): entry is ContainerStats => !!entry);
  return values.length ? values.reduce((total, entry) => total + pick(entry), 0) : undefined;
}

/** CVE counts of a stack. `hideEmpty` is the page header's form: nothing when the stack is
 * clean or unscanned, and no tooltip. */
export function StackCvesBadge({
  project,
  scans,
  hideEmpty = false,
}: {
  project: Project;
  scans: Record<string, ScanSummary>;
  hideEmpty?: boolean;
}) {
  const t = useT();
  const sum = stackCves(project, scans);
  if (hideEmpty && (!sum || sum.total === 0)) return null;
  if (!sum) return <span className="muted">—</span>;
  if (sum.total === 0) return <span className="badge running">{t("clean")}</span>;
  const severity = sum.critical > 0 ? "exited" : sum.high > 0 ? "paused" : "";
  return (
    <span
      className={`badge ${severity}`}
      title={
        hideEmpty
          ? undefined
          : t("Critical {critical} · High {high} · {total} in all, over the stack's images", sum)
      }
    >
      {sum.critical}C · {sum.high}H
    </span>
  );
}

function StackUpdateBadge({
  project,
  updates,
}: {
  project: Project;
  updates: Record<string, UpdateSummary>;
}) {
  const t = useT();
  const outdated = project.containers.filter((container) => hasUpdate(updates[container.image]));
  if (outdated.length > 0) {
    return (
      <span
        className="badge paused"
        title={t("Update known for: {services}", {
          services: outdated
            .map((container) => container.compose_service ?? container.name)
            .join(", "),
        })}
      >
        <ArrowUpCircle size={12} /> {t("update")}
      </span>
    );
  }
  const checked = project.containers.some((container) => updates[container.image]);
  return <span className="muted">{checked ? t("up to date") : "—"}</span>;
}

// --- Stats --------------------------------------------------------------------

/** Minutes the samples cover, at least 1. */
function spanMinutes(history: StatsSample[]): number {
  if (history.length < 2) return 1;
  const span = Date.parse(history[history.length - 1].at) - Date.parse(history[0].at);
  return Math.max(1, Math.round(span / 60000));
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

// --- Row actions ----------------------------------------------------------------

/** State and handlers shared by every container and stack row of a table, plus the
 * panels they open (logs, console). Render `panels` once below the table. */
export function useRowActions(context: RunContext) {
  const t = useT();
  const confirm = useConfirm();
  const { start, setError, refresh, jobs } = context;
  // `<container id>:<action>` while a container action runs.
  const [busy, setBusy] = useState<string | null>(null);
  const [logs, setLogs] = useState<{ title: string; url: string } | null>(null);
  const [consoleFor, setConsoleFor] = useState<Container | null>(null);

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
    [refresh, setError],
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
    [refresh, confirm, t, setError],
  );

  // Must match the job label of the container update route.
  const updating = (container: Container): boolean =>
    jobs.some((job) => job.label === `Update ${container.name}` && isActive(job));

  const updateService = async (container: Container): Promise<void> => {
    if (await askUpdateService(confirm, container.name)) {
      await start(() => api.updateContainer(container.id));
    }
  };

  const stackBusy = (project: Project): boolean =>
    jobs.some(
      (job) =>
        isActive(job) &&
        STACK_ACTIONS.some((action) => job.label === stackActionLabel(action, project.name)),
    );

  const runStackAction = async (project: Project, action: ProjectAction): Promise<void> => {
    if (await confirmStackAction(confirm, project, action)) {
      await start(() => api.runAction(project.id, action));
    }
  };

  const panels: ReactNode = (
    <>
      {logs && (
        <LogPanel key={logs.url} title={logs.title} url={logs.url} onClose={() => setLogs(null)} />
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
    </>
  );

  return {
    busy,
    runAction,
    remove,
    updating,
    updateService,
    stackBusy,
    runStackAction,
    openContainerLogs: (container: Container) =>
      setLogs({ title: container.name, url: `/api/logs/container/${container.id}?tail=200` }),
    openStackLogs: (project: Project) =>
      setLogs({
        title: t("{name} (stack)", { name: project.name }),
        url: `/api/logs/project/${project.id}?tail=200`,
      }),
    openConsole: setConsoleFor,
    panels,
  };
}

export type RowActions = ReturnType<typeof useRowActions>;

// --- Rows -------------------------------------------------------------------------

/** One container. `nested` is a service row under its stack: the service name leads. */
export function ContainerRow({
  container,
  context,
  actions,
  nested = false,
  scanPending = false,
  onDelete,
}: {
  container: Container;
  context: RunContext;
  actions: RowActions;
  nested?: boolean;
  scanPending?: boolean;
  /** Overrides the default delete, e.g. to leave a page. */
  onDelete?: () => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const project = context.projectOf[container.id];
  const update = context.updates[container.image];
  const known = hasUpdate(update);
  const busyWith = actions.busy?.startsWith(`${container.id}:`)
    ? actions.busy.slice(container.id.length + 1)
    : null;
  const rowBusy = busyWith === "delete" ? null : (busyWith as ContainerAction | null);
  const ports = container.ports.some((port) => port.public_port)
    ? formatPorts(container.ports)
    : "";

  // Compose services update; a container outside Compose starts or restarts.
  const stateActions = containerActionsFor(container.state).map((listed) =>
    actionWhileBusy(listed, rowBusy),
  );
  const primaryState: ContainerAction | null = container.compose_service
    ? null
    : stateActions.includes("start")
      ? "start"
      : stateActions.includes("restart")
        ? "restart"
        : null;

  const autoTitle = (): string => {
    if (update?.newest_tag && project) {
      return t("Version {tag} is out: change the tag in the Compose file", {
        tag: update.newest_tag,
      });
    }
    if (!container.auto_update) return t("Pull or rebuild the image, then recreate this container");
    if (context.autoUpdate && !context.autoUpdate.enabled) {
      return t(
        "Labelled for auto-update, but auto-update is off in Settings. Click to update now.",
      );
    }
    return t(
      "Auto-update on: every day at {time}, when its tag is rebuilt or its git ref moves. Click to update now.",
      { time: `${String(context.autoUpdate?.hour ?? 4).padStart(2, "0")}:00` },
    );
  };

  // Restart sits beside the main button, so it is one click away on every row.
  const quickRestart = stateActions.includes("restart") && primaryState !== "restart";

  const menu: MenuItem[] = [
    ...stateActions
      .filter((action) => action !== primaryState && !(quickRestart && action === "restart"))
      .map((action) => ({
        label: t(CONTAINER_ACTION_LABELS[action]),
        icon: CONTAINER_ACTION_ICONS[action],
        disabled: rowBusy === action,
        danger: action === "kill",
        onSelect: () => void actions.runAction(container.id, action),
      })),
    ...(context.isAdmin && container.state === "running"
      ? [
          {
            label: t("Console"),
            icon: SquareTerminal,
            onSelect: () => actions.openConsole(container),
          },
        ]
      : []),
    {
      label: t("Scan for CVEs"),
      icon: ShieldCheck,
      onSelect: () => void context.start(() => api.scanImage(container.image)),
    },
    {
      label: t("Check for updates"),
      icon: RefreshCw,
      onSelect: () => void context.start(() => api.checkUpdates([container.image])),
    },
    {
      label: t("Open details"),
      icon: ExternalLink,
      separator: true,
      onSelect: () => navigate(`/containers/${container.id}`),
    },
    ...(["exited", "created", "dead"].includes(container.state)
      ? [
          {
            label: t("Delete…"),
            icon: Trash2,
            danger: true,
            disabled: busyWith === "delete",
            onSelect: onDelete ?? (() => void actions.remove(container)),
          },
        ]
      : []),
  ];

  const imageLine = (
    <>
      <ImageName image={container.image} version={container.image_version} />
      {ports && ` · ${ports}`}
    </>
  );

  return (
    <tr className={nested ? "service-row" : undefined}>
      <td>
        <div className="with-icon">
          {!nested && <AppIcon name={container.name} source={containerIcon(container)} />}
          <div>
            <Link
              className="row-name"
              to={`/containers/${container.id}`}
              title={t("Details, logs, CVEs and updates\nCreated {date}", {
                date: formatDate(container.created_at),
              })}
            >
              {nested ? (container.compose_service ?? container.name) : container.name}
            </Link>
            {nested ? (
              <div className="row-sub muted">
                {container.compose_service && `${container.name} · `}
                {imageLine}
              </div>
            ) : (
              <>
                {container.compose_project && (
                  <div className="row-sub">
                    {project ? (
                      <Link to={`/projects/${project.id}`} title={t("Open the stack")}>
                        {container.compose_project} / {container.compose_service}
                      </Link>
                    ) : (
                      `${container.compose_project} / ${container.compose_service ?? ""}`
                    )}
                  </div>
                )}
                <div className="row-sub muted">{imageLine}</div>
              </>
            )}
          </div>
        </div>
      </td>
      <td>
        <ContainerStatus
          container={container}
          title={t("Restart policy: {policy}", { policy: container.restart_policy || "no" })}
        />
        <div className="row-sub muted">
          <Uptime container={container} />
        </div>
      </td>
      <td>
        <ScanBadge
          scan={context.scans[container.image]}
          imageId={container.image_id}
          pending={scanPending}
          onScan={() => void context.start(() => api.scanImage(container.image))}
          onOpen={() => navigate(`/containers/${container.id}?tab=cves`)}
        />
      </td>
      <td>
        {known ? (
          <UpdateAction
            container={container}
            update={update}
            project={project}
            pending={actions.updating(container)}
            onJob={context.track}
            onError={context.setError}
          />
        ) : (
          <span className="muted">{update ? t("up to date") : "—"}</span>
        )}
      </td>
      <StatsCells
        stats={context.stats[container.id]}
        history={context.history[container.id] ?? []}
      />
      <td>
        <div className="row-actions">
          <QuickButton
            icon={ScrollText}
            label={t("Logs")}
            onClick={() => actions.openContainerLogs(container)}
          />
          {quickRestart && (
            <QuickButton
              icon={RotateCw}
              label={t("Restart")}
              disabled={rowBusy === "restart"}
              onClick={() => void actions.runAction(container.id, "restart")}
            />
          )}
          {container.compose_service ? (
            // Always there: a new git commit or a rebuilt tag is often known before the
            // next scheduled update check. Filled when an update is known.
            <button
              type="button"
              className={`small${known ? "" : " secondary"}${
                container.auto_update ? " auto-update-on" : ""
              }`}
              title={autoTitle()}
              disabled={actions.updating(container)}
              onClick={() =>
                void (async () => {
                  // A newer version tag means changing the file, not pulling the same tag again.
                  if (update?.newest_tag && project) {
                    if (await askRetag(confirm, container.name, container.image, update.newest_tag))
                      navigate(retagUrl(project, container.image, update.newest_tag));
                  } else {
                    await actions.updateService(container);
                  }
                })()
              }
            >
              <ArrowUpCircle size={14} />{" "}
              {actions.updating(container) ? t("Updating…") : t("Update")}
            </button>
          ) : (
            primaryState && (
              <button
                type="button"
                className={primaryState === "start" ? "small" : "secondary small"}
                disabled={rowBusy === primaryState}
                onClick={() => void actions.runAction(container.id, primaryState)}
              >
                {t(CONTAINER_ACTION_LABELS[primaryState])}
              </button>
            )
          )}
          <ActionMenu
            small
            label={t("More actions for {name}", { name: container.name })}
            items={menu}
          />
        </div>
      </td>
    </tr>
  );
}

/** One stack: totals over its containers, its main action, the rest in ⋯. */
export function StackRow({
  project,
  context,
  actions,
  expanded,
  onToggle,
  onDelete,
}: {
  project: Project;
  context: RunContext;
  actions: RowActions;
  expanded: boolean;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const primary = primaryStackAction(project);
  const outdated = project.containers.some((container) =>
    hasUpdate(context.updates[container.image]),
  );
  const busy = actions.stackBusy(project);
  const cpu = stackStat(project, context.stats, (entry) => entry.cpu_percent);
  const memory = stackStat(project, context.stats, (entry) => entry.memory_usage);
  const PrimaryIcon = STACK_ACTION_ICONS[primary];
  const services = project.services.length;
  const hasContainers = project.containers.length > 0;
  const quickRestart = stackQuickRestart(project, primary);

  const menu: MenuItem[] = [
    ...stackMenuItems({
      project,
      primary,
      quickRestart,
      disabled: busy,
      run: (action) => void actions.runStackAction(project, action),
      start: context.start,
      t,
    }),
    {
      label: t("Delete…"),
      icon: Trash2,
      danger: true,
      separator: true,
      onSelect: onDelete,
    },
  ];

  return (
    <tr className={`stack-row${expanded ? " expanded" : ""}`}>
      <td>
        <div className="with-icon">
          <button
            type="button"
            className="linklike stack-toggle"
            aria-expanded={expanded}
            aria-label={expanded ? t("Hide its services") : t("Show its services")}
            disabled={!hasContainers}
            onClick={onToggle}
          >
            {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>
          <AppIcon name={project.name} source={projectIcon(project)} />
          <div>
            <Link className="row-name" to={`/projects/${project.id}`}>
              {project.name}
            </Link>
            <div className="row-sub muted" title={project.relative_path}>
              {services === 1 ? t("1 service") : t("{count} services", { count: services })}
              {" · "}
              <code>{project.relative_path}</code>
            </div>
          </div>
        </div>
      </td>
      <td>
        <StackStatus project={project} />
      </td>
      <td>
        <StackCvesBadge project={project} scans={context.scans} />
      </td>
      <td>
        <StackUpdateBadge project={project} updates={context.updates} />
      </td>
      <td>{cpu === undefined ? <span className="muted">—</span> : `${cpu.toFixed(1)}%`}</td>
      <td>{memory === undefined ? <span className="muted">—</span> : formatBytes(memory)}</td>
      <td>
        <div className="row-actions">
          {hasContainers && (
            <QuickButton
              icon={ScrollText}
              label={t("Stack logs")}
              onClick={() => actions.openStackLogs(project)}
            />
          )}
          {quickRestart && (
            <QuickButton
              icon={RotateCw}
              label={t(STACK_ACTION_LABELS.reload)}
              disabled={busy}
              onClick={() => void actions.runStackAction(project, "reload")}
            />
          )}
          <button
            type="button"
            className={`small${outdated || primary === "up" ? "" : " secondary"}`}
            title={t(STACK_ACTION_HINTS[primary])}
            disabled={busy}
            onClick={() => void actions.runStackAction(project, primary)}
          >
            <PrimaryIcon size={14} /> {t(STACK_ACTION_LABELS[primary])}
          </button>
          <ActionMenu
            small
            label={t("More actions for {name}", { name: project.name })}
            items={menu}
          />
        </div>
      </td>
    </tr>
  );
}
