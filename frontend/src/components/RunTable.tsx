import { ArrowUpCircle, type LucideIcon } from "lucide-react";
import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "../api";
import { ContainerConsole, containerStateRank } from "../containerActions";
import { isActive } from "../hooks/useJobs";
import type { Sorting } from "../hooks/useSort";
import { msg, useT } from "../i18n";
import {
  askUpdateService,
  confirmStackAction,
  STACK_ACTIONS,
  stackActionLabel,
  stackImages,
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
  WebPort,
} from "../types";
import { useNavigate } from "react-router-dom";
import { useChoose, useConfirm } from "./ConfirmDialog";
import LogPanel from "./LogPanel";
import { cveRank } from "./ScanBadge";
import SortHeader from "./SortHeader";
import { hasUpdate } from "./UpdateBadge";

/** Everything a container row reads, keyed like the API lists. */
export interface RunContext {
  scans: Record<string, ScanSummary>;
  updates: Record<string, UpdateSummary>;
  stats: Record<string, ContainerStats>;
  history: Record<string, StatsSample[]>;
  /** Published ports that answer HTTP(S), per container id. */
  web: Record<string, WebPort[]>;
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

export type RunColumn = "name" | "status" | "cves" | "update" | "cpu" | "memory";

const RUN_COLUMNS: { column: RunColumn; label: string }[] = [
  { column: "name", label: msg("Name") },
  { column: "status", label: msg("Status") },
  { column: "cves", label: msg("CVEs") },
  { column: "update", label: msg("Update") },
  { column: "cpu", label: "CPU" },
  { column: "memory", label: msg("Memory") },
];

/** Sorts high to low on the first click: usage and problems first. */
export const RUN_DESCENDING_FIRST: RunColumn[] = ["cves", "update", "cpu", "memory"];

/** How a container sorts in each column of a run table. */
export function containerColumns(context: RunContext) {
  return {
    name: (container: Container) => container.name,
    status: (container: Container) => containerStateRank(container.state),
    cves: (container: Container) => cveRank(context.scans[container.image]),
    update: (container: Container) => (hasUpdate(context.updates[container.image]) ? 1 : 0),
    cpu: (container: Container) => context.stats[container.id]?.cpu_percent,
    memory: (container: Container) => context.stats[container.id]?.memory_usage,
  };
}

/**
 * The header of every run table (the Stacks page, a stack's containers): the same
 * columns in the same order. A column in `unsorted` is a plain header.
 */
export function RunTableHead<K extends RunColumn>({
  sorting,
  nameLabel,
  unsorted = [],
}: {
  sorting: Sorting<K>;
  /** The first column's title: "Name" by default. */
  nameLabel?: string;
  unsorted?: RunColumn[];
}) {
  const t = useT();
  return (
    <thead>
      <tr>
        {RUN_COLUMNS.map(({ column, label }) => {
          const text = column === "name" && nameLabel ? nameLabel : t(label);
          return unsorted.includes(column) ? (
            <th key={column}>{text}</th>
          ) : (
            <SortHeader key={column} sorting={sorting} column={column as K}>
              {text}
            </SortHeader>
          );
        })}
        <th />
      </tr>
    </thead>
  );
}

/** A small icon-only button for the actions used every day (logs, restart). */
export function QuickButton({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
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
 * The CVE and update context of the run tables, keyed by image, the web ports per
 * container, and the auto-update settings. Best effort: the lists work without it. Call
 * `reload` to (re)load the checks.
 */
export function useRunChecks() {
  const [scans, setScans] = useState<Record<string, ScanSummary>>({});
  const [updates, setUpdates] = useState<Record<string, UpdateSummary>>({});
  const [autoUpdate, setAutoUpdate] = useState<RunContext["autoUpdate"]>(null);
  const [web, setWeb] = useState<Record<string, WebPort[]>>({});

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
    api
      .webPorts()
      .then(setWeb)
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

  return { scans, updates, web, autoUpdate, reload };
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

export function StackUpdateBadge({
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

// --- Row actions ----------------------------------------------------------------

/** State and handlers shared by every container and stack row of a table, plus the
 * panels they open (logs, console). Render `panels` once below the table. */
export function useRowActions(context: RunContext) {
  const t = useT();
  const confirm = useConfirm();
  const choose = useChoose();
  const navigate = useNavigate();
  const { start, setError, refresh, jobs, updates } = context;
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
    const decision = await confirmStackAction(choose, project, action, updates);
    if (decision && "retag" in decision) navigate(decision.retag);
    else if (decision) await start(() => api.runAction(project.id, action));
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
