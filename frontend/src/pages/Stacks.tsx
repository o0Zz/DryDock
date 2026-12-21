import { ArrowUpCircle, Plus, RefreshCw, ShieldCheck } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { useConfirm } from "../components/ConfirmDialog";
import JobList from "../components/JobList";
import RepoGit from "../components/RepoGit";
import {
  ContainerRow,
  stackCveRank,
  StackRow,
  stackRank,
  stackStat,
  useRowActions,
  type RowActions,
  type RunContext,
} from "../components/RunTable";
import { cveRank } from "../components/ScanBadge";
import SortHeader from "../components/SortHeader";
import { hasUpdate } from "../components/UpdateBadge";
import { containerStateRank } from "../containerActions";
import { useContainerStats, useStatsHistory } from "../hooks/useContainerStats";
import { isActive, useJobs } from "../hooks/useJobs";
import { useSort } from "../hooks/useSort";
import { useT } from "../i18n";
import { matchesQuery, useFilterQuery } from "../pageFilter";
import { askDelete, waitForJob } from "../stackActions";
import type { Container, Project, ScanSummary, UpdateSummary } from "../types";

const EXPANDED_KEY = "drydock.stacks.expanded";

function containerTexts(container: Container): (string | null)[] {
  return [
    container.name,
    container.image,
    container.compose_project,
    container.compose_service,
    container.state,
  ];
}

function loadExpanded(): Set<string> {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(EXPANDED_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/** Run › Stacks: every stack with its services, or every container in one flat list
 * (`?view=containers`). Both share the row parts of `RunTable`. */
export default function Stacks() {
  const t = useT();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const flat = searchParams.get("view") === "containers";

  const [projects, setProjects] = useState<Project[] | null>(null);
  const [containers, setContainers] = useState<Container[] | null>(null);
  const [scans, setScans] = useState<Record<string, ScanSummary>>({});
  const [updates, setUpdates] = useState<Record<string, UpdateSummary>>({});
  const [autoUpdate, setAutoUpdate] = useState<RunContext["autoUpdate"]>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const stats = useContainerStats();
  const history = useStatsHistory(stats);

  const refresh = useCallback((): void => {
    api
      .listProjects()
      .then(setProjects)
      .catch((loadError: Error) => setError(loadError.message));
    api
      .listContainers()
      .then(setContainers)
      .catch((loadError: Error) => setError(loadError.message));
  }, []);

  // Context for the CVE and update columns: best effort, the lists work without it.
  const loadChecks = useCallback((): void => {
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
    refresh();
    loadChecks();
    api
      .getSettings()
      .then((settings) =>
        setAutoUpdate({ enabled: settings.auto_update_enabled, hour: settings.auto_update_hour }),
      )
      .catch(() => undefined);
  }, [refresh, loadChecks]);

  // An update recreates containers (new IDs) and re-checks images: reload everything.
  const onJobSettled = useCallback((): void => {
    refresh();
    loadChecks();
  }, [refresh, loadChecks]);
  const { jobs, track, start, dismiss, busy: jobsRunning } = useJobs(onJobSettled, setError);

  const projectOf = useMemo(
    () =>
      Object.fromEntries(
        (projects ?? []).flatMap((project) =>
          project.containers.map((container) => [container.id, project] as const),
        ),
      ),
    [projects],
  );

  const context: RunContext = {
    scans,
    updates,
    stats,
    history,
    projectOf,
    jobs,
    isAdmin: !!user?.is_admin,
    autoUpdate,
    start,
    track,
    setError,
    refresh,
  };
  const actions = useRowActions(context);

  // An image counts as pending while a scan job that names it runs.
  const pendingImages = useMemo(() => {
    const images = new Set<string>();
    for (const job of jobs) {
      if (!isActive(job)) continue;
      const progress = /^Scanning (.+)$/.exec(job.message ?? "");
      if (progress) images.add(progress[1]);
      const queued = /^Scan (.+)$/.exec(job.label);
      if (queued) images.add(queued[1]);
    }
    return images;
  }, [jobs]);

  async function removeStack(project: Project): Promise<void> {
    const choice = await askDelete(confirm, project);
    if (!choice) return;
    setNotice(null);
    try {
      const job = await waitForJob(await api.deleteProject(project.id, choice.removeVolumes));
      setNotice(job.message);
    } catch (deleteError) {
      setError((deleteError as Error).message);
    } finally {
      refresh();
    }
  }

  const setView = (view: "stacks" | "containers"): void => {
    if (view === "containers") searchParams.set("view", "containers");
    else searchParams.delete("view");
    setSearchParams(searchParams, { replace: true });
  };

  if (error && !projects && !containers) {
    return <div className="error">{t("Failed to load stacks: {error}", { error })}</div>;
  }
  if (!projects || !containers) return <div>{t("Loading…")}</div>;

  return (
    <div>
      <div className="row-between">
        <div className="button-row inline">
          <h1>{t("Stacks")}</h1>
          <div className="segmented" role="group" aria-label={t("View")}>
            <button
              type="button"
              aria-pressed={!flat}
              className={flat ? "secondary small" : "small"}
              onClick={() => setView("stacks")}
            >
              {t("By stack")}
            </button>
            <button
              type="button"
              aria-pressed={flat}
              className={flat ? "small" : "secondary small"}
              onClick={() => setView("containers")}
            >
              {t("All containers")}
            </button>
          </div>
        </div>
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
          <button
            type="button"
            className="secondary icon-only"
            title={t("Refresh")}
            aria-label={t("Refresh")}
            onClick={onJobSettled}
          >
            <RefreshCw size={15} />
          </button>
          <button type="button" onClick={() => navigate("/projects/new")}>
            <Plus size={15} /> {t("New stack")}
          </button>
        </div>
      </div>

      <JobList jobs={jobs} onDismiss={dismiss} />
      {error && <div className="error">{error}</div>}
      {notice && <div className="output ok padded">{notice}</div>}

      {flat ? (
        <ContainerList
          containers={containers}
          context={context}
          actions={actions}
          pendingImages={pendingImages}
        />
      ) : (
        <StackGroups
          projects={projects}
          containers={containers}
          context={context}
          actions={actions}
          pendingImages={pendingImages}
          onDelete={(project) => void removeStack(project)}
        />
      )}
      {actions.panels}
      {user?.is_admin && !flat && <RepoGit onPulled={refresh} />}
    </div>
  );
}

function StackGroups({
  projects,
  containers,
  context,
  actions,
  pendingImages,
  onDelete,
}: {
  projects: Project[];
  containers: Container[];
  context: RunContext;
  actions: RowActions;
  pendingImages: Set<string>;
  onDelete: (project: Project) => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const query = useFilterQuery();
  const [expanded, setExpanded] = useState<Set<string>>(loadExpanded);
  const sorting = useSort(projects, {
    storageKey: "drydock.sort.stacks",
    columns: {
      name: (project) => project.name,
      status: stackRank,
      cves: (project) => stackCveRank(project, context.scans),
      cpu: (project) => stackStat(project, context.stats, (entry) => entry.cpu_percent),
      memory: (project) => stackStat(project, context.stats, (entry) => entry.memory_usage),
    },
    initial: { column: "name", descending: false },
    descendingFirst: ["cves", "cpu", "memory"],
    filter: {
      placeholder: t("Filter stacks and containers…"),
      text: (project) => [
        project.name,
        project.relative_path,
        ...project.services.flatMap((service) => [service.name, service.image]),
        ...project.containers.flatMap(containerTexts),
      ],
      open: (project) => navigate(`/projects/${project.id}`),
    },
  });

  const toggle = (id: string): void =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        window.localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next]));
      } catch {
        // storage blocked: the choice just isn't remembered
      }
      return next;
    });

  // Containers no stack of the repo claims: started by hand, or from another folder.
  const standalone = containers
    .filter((container) => !context.projectOf[container.id])
    .filter((container) => matchesQuery(query, containerTexts(container)))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (projects.length === 0 && standalone.length === 0) {
    return <div className="empty">{t("No stacks found in the mounted repo.")}</div>;
  }

  return (
    <div className="run-table-wrap">
      <table className="projects-table compact run-table">
        <thead>
          <tr>
            <SortHeader sorting={sorting} column="name">
              {t("Name")}
            </SortHeader>
            <SortHeader sorting={sorting} column="status">
              {t("Status")}
            </SortHeader>
            <SortHeader sorting={sorting} column="cves">
              {t("CVEs")}
            </SortHeader>
            <th>{t("Update")}</th>
            <SortHeader sorting={sorting} column="cpu">
              CPU
            </SortHeader>
            <SortHeader sorting={sorting} column="memory">
              {t("Memory")}
            </SortHeader>
            <th />
          </tr>
        </thead>
        <tbody>
          {sorting.rows.map((project) => {
            // While filtering, a stack found by one of its services opens on the matches.
            const filtering = query.trim() !== "";
            const stackMatches = matchesQuery(query, [project.name, project.relative_path]);
            const children = [...project.containers]
              .filter(
                (container) =>
                  !filtering || stackMatches || matchesQuery(query, containerTexts(container)),
              )
              .sort((a, b) =>
                (a.compose_service ?? a.name).localeCompare(b.compose_service ?? b.name),
              );
            const open = expanded.has(project.id) || (filtering && children.length > 0);
            return (
              <Fragment key={project.id}>
                <StackRow
                  project={project}
                  context={context}
                  actions={actions}
                  expanded={open}
                  onToggle={() => toggle(project.id)}
                  onDelete={() => onDelete(project)}
                />
                {open &&
                  children.map((container) => (
                    <ContainerRow
                      key={container.id}
                      container={container}
                      context={context}
                      actions={actions}
                      nested
                      scanPending={pendingImages.has(container.image)}
                    />
                  ))}
              </Fragment>
            );
          })}
          {standalone.length > 0 && (
            <>
              <tr className="group-row">
                <td colSpan={7}>
                  {t("Standalone containers")}{" "}
                  <span className="muted">{t("not started from a stack of the repo")}</span>
                </td>
              </tr>
              {standalone.map((container) => (
                <ContainerRow
                  key={container.id}
                  container={container}
                  context={context}
                  actions={actions}
                  scanPending={pendingImages.has(container.image)}
                />
              ))}
            </>
          )}
        </tbody>
      </table>
    </div>
  );
}

function ContainerList({
  containers,
  context,
  actions,
  pendingImages,
}: {
  containers: Container[];
  context: RunContext;
  actions: RowActions;
  pendingImages: Set<string>;
}) {
  const t = useT();
  const navigate = useNavigate();
  const sorting = useSort(containers, {
    storageKey: "drydock.sort.containers",
    columns: {
      name: (container) => container.name,
      status: (container) => containerStateRank(container.state),
      cves: (container) => cveRank(context.scans[container.image]),
      update: (container) => (hasUpdate(context.updates[container.image]) ? 1 : 0),
      cpu: (container) => context.stats[container.id]?.cpu_percent,
      memory: (container) => context.stats[container.id]?.memory_usage,
    },
    initial: { column: "name", descending: false },
    descendingFirst: ["cves", "update", "cpu", "memory"],
    filter: {
      placeholder: t("Filter containers…"),
      text: containerTexts,
      open: (container) => navigate(`/containers/${container.id}`),
    },
  });

  if (containers.length === 0) return <div className="empty">{t("No containers running.")}</div>;

  return (
    <div className="run-table-wrap">
      <table className="projects-table compact run-table">
        <thead>
          <tr>
            <SortHeader sorting={sorting} column="name">
              {t("Name")}
            </SortHeader>
            <SortHeader sorting={sorting} column="status">
              {t("Status")}
            </SortHeader>
            <SortHeader sorting={sorting} column="cves">
              {t("CVEs")}
            </SortHeader>
            <SortHeader sorting={sorting} column="update">
              {t("Update")}
            </SortHeader>
            <SortHeader sorting={sorting} column="cpu">
              CPU
            </SortHeader>
            <SortHeader sorting={sorting} column="memory">
              {t("Memory")}
            </SortHeader>
            <th />
          </tr>
        </thead>
        <tbody>
          {sorting.rows.map((container) => (
            <ContainerRow
              key={container.id}
              container={container}
              context={context}
              actions={actions}
              scanPending={pendingImages.has(container.image)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
