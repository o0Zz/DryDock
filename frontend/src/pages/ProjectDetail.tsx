import {
  ArrowUpCircle,
  ChevronLeft,
  Copy,
  FileCode2,
  KeyRound,
  LayoutList,
  PenLine,
  Play,
  RefreshCw,
  RotateCw,
  Save,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Tags,
  Trash2,
  Undo2,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import ActionMenu from "../components/ActionMenu";
import AppIcon, { projectIcon } from "../components/AppIcon";
import ComposeAssistant from "../components/ComposeAssistant";
import { useConfirm } from "../components/ConfirmDialog";
import ExposurePanel from "../components/ExposurePanel";
import { JOB_STATUS_TEXT } from "../components/JobList";
import LogPanel from "../components/LogPanel";
import {
  ContainerRow,
  StackStatus,
  stackCves,
  useRowActions,
  type RunContext,
} from "../components/RunTable";
import { hasUpdate } from "../components/UpdateBadge";
import { useContainerStats, useStatsHistory } from "../hooks/useContainerStats";
import { isActive, useJobs } from "../hooks/useJobs";
import { msg, useT } from "../i18n";
import { imageRepo, retagImage } from "../imageRef";
import { useFilterQuery, usePageFilter } from "../pageFilter";
import {
  askDelete,
  askName,
  confirmStackAction,
  primaryStackAction,
  STACK_ACTION_HINTS,
  STACK_ACTION_ICONS,
  STACK_ACTION_LABELS,
  STACK_ACTIONS,
  stackActionLabel,
  waitForJob,
} from "../stackActions";
import type { Project, ProjectAction, ScanSummary, UpdateSummary } from "../types";

// CodeMirror is by far the heaviest dependency in the bundle, so it loads on demand.
const YamlEditor = lazy(() => import("../components/YamlEditor"));

type Tab = "overview" | "compose" | "env" | "logs";

export default function ProjectDetail() {
  const confirm = useConfirm();
  const t = useT();
  const { id = "" } = useParams();
  const [project, setProject] = useState<Project | null>(null);
  const [compose, setCompose] = useState<string>("");
  const [originalCompose, setOriginalCompose] = useState<string>("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Label of the delete, rename or duplicate job while it runs.
  const [stackBusy, setStackBusy] = useState<string | null>(null);
  const [stackNotice, setStackNotice] = useState<ReactNode>(null);
  const [scans, setScans] = useState<Record<string, ScanSummary>>({});
  const [updates, setUpdates] = useState<Record<string, UpdateSummary>>({});
  const [autoUpdate, setAutoUpdate] = useState<RunContext["autoUpdate"]>(null);
  const stats = useContainerStats();
  const history = useStatsHistory(stats);
  const navigate = useNavigate();
  const { user } = useAuth();
  // The assistant mounts on first open and then stays hidden, so closing keeps the
  // conversation. One side panel shows at a time.
  const [assistantOpened, setAssistantOpened] = useState(false);
  const [sidePanel, setSidePanel] = useState<"assistant" | "exposure" | null>(null);
  // The .env editor mounts on first open and then stays, so switching tabs keeps edits.
  const [envOpened, setEnvOpened] = useState(false);
  // `?retag=<image>` arrives from a container's update shortcut: offer the
  // newer tags for that image as a one-click edit of the compose file.
  const [searchParams, setSearchParams] = useSearchParams();
  const retag = searchParams.get("retag");
  const [retagApplied, setRetagApplied] = useState<string | null>(null);
  const [retagNote, setRetagNote] = useState<string | null>(null);
  // In the URL, so a reload or a link opens the same tab. A retag opens the file.
  const requested = searchParams.get("tab");
  const tab: Tab =
    requested === "compose" || requested === "logs" || (requested === "env" && user?.is_admin)
      ? requested
      : retag
        ? "compose"
        : "overview";

  const reloadProject = useCallback(async (): Promise<void> => {
    setProject(await api.getProject(id));
  }, [id]);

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
    let cancelled = false;
    Promise.all([api.getProject(id), api.getCompose(id)])
      .then(([loadedProject, composeFile]) => {
        if (cancelled) return;
        setProject(loadedProject);
        setCompose(composeFile.content);
        setOriginalCompose(composeFile.content);
      })
      .catch((error: Error) => !cancelled && setLoadError(error.message));
    loadChecks();
    api
      .getSettings()
      .then((settings) =>
        setAutoUpdate({ enabled: settings.auto_update_enabled, hour: settings.auto_update_hour }),
      )
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [id, loadChecks]);

  const setTab = (next: Tab): void => {
    if (next === "env") setEnvOpened(true);
    if (next === "overview") searchParams.delete("tab");
    else searchParams.set("tab", next);
    setSearchParams(searchParams, { replace: true });
  };

  const save = useCallback(async (): Promise<boolean> => {
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await api.putCompose(id, compose);
      setOriginalCompose(compose);
      setSavedAt(t("Saved. Backup: {path}", { path: saved.backup_path }));
      // Picks up the new modified time for the "changed since deployed" hint.
      reloadProject().catch(() => undefined);
      return true;
    } catch (error) {
      setSaveError((error as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  }, [id, compose, t, reloadProject]);

  // Compose actions run as background jobs. Container state almost always
  // changes, so the project and its checks reload when one ends.
  const { jobs, start, track } = useJobs(() => {
    reloadProject().catch(() => undefined);
    loadChecks();
  }, setActionError);

  const projectOf = useMemo(
    () =>
      Object.fromEntries(
        (project?.containers ?? []).map((container) => [container.id, project as Project] as const),
      ),
    [project],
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
    setError: setActionError,
    refresh: () => void reloadProject().catch(() => undefined),
  };
  const rowActions = useRowActions(context);

  const runAction = useCallback(
    async (action: ProjectAction): Promise<void> => {
      if (!project || !(await confirmStackAction(confirm, project, action))) return;
      await start(() => api.runAction(id, action));
    },
    [id, project, start, confirm],
  );

  const applyTag = (tag: string): void => {
    if (!retag) return;
    const result = retagImage(compose, retag, tag);
    if (result.count === 0) {
      setRetagNote(
        t('Could not find "image: {image}" in this file. Change the tag by hand below.', {
          image: retag,
        }),
      );
      return;
    }
    setRetagNote(null);
    setCompose(result.content);
    setRetagApplied(tag);
  };

  // `&tag=` comes from the Update dialog, where the tag was already chosen:
  // apply it once the file is loaded, so the page opens on "Save & deploy".
  const presetTag = searchParams.get("tag");
  useEffect(() => {
    if (!retag || !presetTag || !originalCompose || retagApplied) return;
    applyTag(presetTag);
    searchParams.delete("tag");
    setSearchParams(searchParams, { replace: true });
  }, [retag, presetTag, originalCompose]);

  const dismissRetag = (): void => {
    searchParams.delete("retag");
    searchParams.delete("tag");
    setSearchParams(searchParams, { replace: true });
    setRetagApplied(null);
    setRetagNote(null);
  };

  const saveAndDeploy = async (): Promise<void> => {
    if (await save()) {
      // Up without its own question: the panel was the question.
      await start(() => api.runAction(id, "up"));
      dismissRetag();
      setTab("overview");
    }
  };

  const changeStack = async (label: string, change: () => Promise<void>): Promise<void> => {
    setActionError(null);
    setStackNotice(null);
    setStackBusy(label);
    try {
      await change();
    } catch (changeError) {
      setActionError((changeError as Error).message);
    } finally {
      setStackBusy(null);
    }
  };

  const deleteStack = async (): Promise<void> => {
    if (!project) return;
    const choice = await askDelete(confirm, project);
    if (!choice) return;
    await changeStack(t("Deleting…"), async () => {
      await waitForJob(await api.deleteProject(id, choice.removeVolumes));
      navigate("/projects");
    });
  };

  const renameStack = async (): Promise<void> => {
    if (!project) return;
    const name = await askName(confirm, {
      title: t("Rename stack {name}?", { name: project.name }),
      message: t(
        "It is brought down first and stays down. Named volumes keep the old project name: after up, the stack gets new, empty ones, unless the file names them (name: or external).",
      ),
      confirmLabel: t("Rename"),
      initial: project.name,
    });
    if (!name || name === project.name) return;
    await changeStack(t("Renaming…"), async () => {
      const accepted = await api.renameProject(id, name);
      await waitForJob(accepted.job);
      navigate(`/projects/${accepted.project_id}`, { replace: true });
    });
  };

  const duplicateStack = async (): Promise<void> => {
    if (!project) return;
    const name = await askName(confirm, {
      title: t("Duplicate stack {name}?", { name: project.name }),
      message: t(
        "Copies its folder (or its Compose files in a shared folder). Nothing starts. Change fixed container names and host ports before you bring the copy up.",
      ),
      confirmLabel: t("Duplicate"),
      initial: `${project.name}-copy`,
    });
    if (!name) return;
    await changeStack(t("Duplicating…"), async () => {
      const accepted = await api.duplicateProject(id, name);
      await waitForJob(accepted.job);
      setStackNotice(
        <>
          {t("Copied as")} <Link to={`/projects/${accepted.project_id}`}>{name}</Link>.
        </>,
      );
    });
  };

  if (loadError) {
    return <div className="error">{t("Failed to load: {error}", { error: loadError })}</div>;
  }
  if (!project) return <div>{t("Loading…")}</div>;

  const dirty = compose !== originalCompose;
  // `up` recreates the containers of services whose config changed, so a file
  // newer than every container was most likely not deployed yet.
  const newestContainer = Math.max(
    ...project.containers.map((container) => Date.parse(container.created_at)),
  );
  const changedSinceDeploy =
    project.containers.length > 0 && Date.parse(project.modified_at) > newestContainer;
  // useJobs also re-attaches to unrelated jobs (scans); keep this stack's own.
  const actionJobs = jobs.filter(
    (job) =>
      job.kind === "project_action" &&
      STACK_ACTIONS.some((action) => job.label === stackActionLabel(action, project.name)),
  );
  // Container updates of this stack's services (`Update web-app-1`).
  const serviceJobs = jobs.filter(
    (job) =>
      job.kind === "container_update" &&
      project.containers.some((container) => job.label === `Update ${container.name}`),
  );
  const stackJobs = jobs.filter((job) => actionJobs.includes(job) || serviceJobs.includes(job));
  const lastJob = stackJobs[stackJobs.length - 1];
  const busyAction = STACK_ACTIONS.find((action) =>
    actionJobs.some((job) => isActive(job) && job.label === stackActionLabel(action, project.name)),
  );
  const primary = primaryStackAction(project);
  const PrimaryIcon = STACK_ACTION_ICONS[primary];
  // Restart is used often: a button of its own while something runs.
  const quickRestart =
    primary !== "reload" && project.containers.some((container) => container.state === "running");
  const images = [...new Set(project.containers.map((container) => container.image))];
  const outdated = project.containers.some((container) => hasUpdate(updates[container.image]));
  const cves = stackCves(project, scans);
  const services = [...project.containers].sort((a, b) =>
    (a.compose_service ?? a.name).localeCompare(b.compose_service ?? b.name),
  );

  return (
    <div>
      <div className="crumb">
        <Link to="/projects">
          <ChevronLeft size={15} /> {t("Stacks")}
        </Link>
      </div>
      <div className="row-between page-header">
        <div className="page-title">
          <AppIcon name={project.name} source={projectIcon(project)} />
          <div>
            <div className="page-title-line">
              <h1>{project.name}</h1>
              <StackStatus project={project} />
              {cves && cves.total > 0 && (
                <span className={`badge ${cves.critical ? "exited" : cves.high ? "paused" : ""}`}>
                  {cves.critical}C · {cves.high}H
                </span>
              )}
              {outdated && (
                <span className="badge paused">
                  <ArrowUpCircle size={12} /> {t("update")}
                </span>
              )}
            </div>
            <div className="muted">
              <code>{project.relative_path}</code>
            </div>
          </div>
        </div>
        <div className="row-actions">
          {stackBusy && <span className="muted">{stackBusy}</span>}
          {busyAction && (
            <span className="muted">
              {t("{action}…", { action: t(STACK_ACTION_LABELS[busyAction]) })}
            </span>
          )}
          {quickRestart && (
            <button
              type="button"
              className="secondary"
              disabled={busyAction !== undefined}
              title={t(STACK_ACTION_HINTS.reload)}
              onClick={() => void runAction("reload")}
            >
              <RotateCw size={15} /> {t(STACK_ACTION_LABELS.reload)}
            </button>
          )}
          <button
            type="button"
            className={outdated || primary === "up" ? undefined : "secondary"}
            disabled={busyAction !== undefined}
            title={t(STACK_ACTION_HINTS[primary])}
            onClick={() => void runAction(primary)}
          >
            <PrimaryIcon size={15} /> {t(STACK_ACTION_LABELS[primary])}
          </button>
          <ActionMenu
            label={t("More actions for {name}", { name: project.name })}
            items={[
              ...STACK_ACTIONS.filter(
                (action) => action !== primary && !(quickRestart && action === "reload"),
              ).map((action) => ({
                label: t(STACK_ACTION_LABELS[action]),
                icon: STACK_ACTION_ICONS[action],
                title: t(STACK_ACTION_HINTS[action]),
                danger: action === "down",
                disabled: busyAction !== undefined,
                onSelect: () => void runAction(action),
              })),
              images.length > 0 && {
                label: t("Scan for CVEs"),
                icon: ShieldCheck,
                separator: true,
                onSelect: () =>
                  void (async () => {
                    for (const image of images) await start(() => api.scanImage(image));
                  })(),
              },
              images.length > 0 && {
                label: t("Check for updates"),
                icon: RefreshCw,
                onSelect: () => void start(() => api.checkUpdates(images)),
              },
              {
                label: t("Rename…"),
                icon: PenLine,
                separator: true,
                disabled: stackBusy !== null || busyAction !== undefined,
                onSelect: () => void renameStack(),
              },
              {
                label: t("Duplicate…"),
                icon: Copy,
                disabled: stackBusy !== null,
                onSelect: () => void duplicateStack(),
              },
              {
                label: t("Delete…"),
                icon: Trash2,
                danger: true,
                disabled: stackBusy !== null || busyAction !== undefined,
                onSelect: () => void deleteStack(),
              },
            ]}
          />
        </div>
      </div>

      {stackNotice && <div className="output ok padded">{stackNotice}</div>}
      {actionError && <div className="error">{actionError}</div>}

      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "overview"}
          className={`tab ${tab === "overview" ? "active" : ""}`}
          onClick={() => setTab("overview")}
        >
          <LayoutList size={15} /> {t("Overview")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "compose"}
          className={`tab ${tab === "compose" ? "active" : ""}`}
          onClick={() => setTab("compose")}
        >
          <FileCode2 size={15} /> {t("Compose file")}
          {dirty && <span className="tab-dot" title={t("Unsaved changes")} />}
        </button>
        {user?.is_admin && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "env"}
            className={`tab ${tab === "env" ? "active" : ""}`}
            title={t("Variables Compose substitutes into the file")}
            onClick={() => setTab("env")}
          >
            <KeyRound size={15} /> .env
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={tab === "logs"}
          className={`tab ${tab === "logs" ? "active" : ""}`}
          onClick={() => setTab("logs")}
        >
          <ScrollText size={15} /> {t("Logs")}
        </button>
      </div>

      {tab === "overview" && (
        <>
          {changedSinceDeploy && (
            <div className="notice row-between">
              <span>
                {t(
                  "The Compose file changed after these containers were created. Run up to apply it.",
                )}
              </span>
              <button
                type="button"
                className="small"
                disabled={busyAction !== undefined}
                onClick={() => void runAction("up")}
              >
                <Play size={14} /> {t("Up")}
              </button>
            </div>
          )}
          {lastJob && (
            <div
              className={
                isActive(lastJob)
                  ? "output"
                  : lastJob.status === "success"
                    ? "output ok"
                    : "output fail"
              }
            >
              <div className="output-header">
                <strong>{lastJob.label}</strong>
                <span>
                  {isActive(lastJob)
                    ? `${t(JOB_STATUS_TEXT[lastJob.status])}…`
                    : t(JOB_STATUS_TEXT[lastJob.status])}
                </span>
              </div>
              {(lastJob.output || lastJob.error) && (
                // Folded once done: the services table is what the page is for.
                <details open={isActive(lastJob) || lastJob.status === "error"}>
                  <summary className="muted">{t("Output")}</summary>
                  {lastJob.output && <pre>{lastJob.output}</pre>}
                  {lastJob.error && !lastJob.output && (
                    <pre className="stderr">{lastJob.error}</pre>
                  )}
                </details>
              )}
            </div>
          )}
          {project.containers.length === 0 ? (
            <div className="empty">
              {t("No containers for this stack. Deploy it with")} <strong>up</strong>.
            </div>
          ) : (
            <div className="run-table-wrap">
              <table className="projects-table run-table">
                <thead>
                  <tr>
                    <th>{t("Service")}</th>
                    <th>{t("Status")}</th>
                    <th>{t("CVEs")}</th>
                    <th>{t("Update")}</th>
                    <th>CPU</th>
                    <th>{t("Memory")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {services.map((container) => (
                    <ContainerRow
                      key={container.id}
                      container={container}
                      context={context}
                      actions={rowActions}
                      nested
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rowActions.panels}
        </>
      )}

      {envOpened && (
        <div hidden={tab !== "env"}>
          <EnvFile projectId={id} />
        </div>
      )}

      <div hidden={tab !== "compose"}>
        {retag && (
          <RetagPanel
            image={retag}
            update={updates[retag] ?? null}
            applied={retagApplied}
            note={retagNote}
            busy={saving || busyAction !== undefined}
            onApply={applyTag}
            onDeploy={saveAndDeploy}
            onDismiss={dismissRetag}
          />
        )}
        <div className={sidePanel ? "editor-with-assistant" : undefined}>
          <Suspense fallback={<div className="empty">{t("Loading editor…")}</div>}>
            <YamlEditor
              value={compose}
              onChange={setCompose}
              onSave={() => {
                if (dirty && !saving) void save();
              }}
            />
          </Suspense>
          {assistantOpened && (
            <div hidden={sidePanel !== "assistant"}>
              <ComposeAssistant
                content={compose}
                onApply={setCompose}
                onClose={() => setSidePanel(null)}
              />
            </div>
          )}
          {sidePanel === "exposure" && (
            <ExposurePanel
              projectId={id}
              content={compose}
              onApply={setCompose}
              onClose={() => setSidePanel(null)}
            />
          )}
        </div>
        <div className="button-row">
          <button type="button" onClick={save} disabled={!dirty || saving}>
            <Save size={15} /> {saving ? t("Saving…") : t("Save")}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => setCompose(originalCompose)}
            disabled={!dirty || saving}
          >
            <Undo2 size={15} /> {t("Revert")}
          </button>
          <button
            type="button"
            className="secondary"
            aria-pressed={sidePanel === "assistant"}
            onClick={() => {
              setAssistantOpened(true);
              setSidePanel(sidePanel === "assistant" ? null : "assistant");
            }}
          >
            <Sparkles size={15} /> {t("Ask AI")}
          </button>
          <button
            type="button"
            className="secondary"
            aria-pressed={sidePanel === "exposure"}
            title={t("Host names and auto-update for each service")}
            onClick={() => setSidePanel(sidePanel === "exposure" ? null : "exposure")}
          >
            <Tags size={15} /> {t("Services")}
          </button>
          {savedAt && !dirty && <span className="muted">{savedAt}</span>}
        </div>
        {saveError && <div className="error">{saveError}</div>}
      </div>

      {tab === "logs" && <StackLogs project={project} />}
    </div>
  );
}

/** The stack's containers' logs, filtered by the topbar filter. */
function StackLogs({ project }: { project: Project }) {
  const t = useT();
  const filter = useFilterQuery();
  usePageFilter({ placeholder: t("Filter lines…") });
  return (
    <LogPanel
      inline
      title={t("{name} (stack)", { name: project.name })}
      url={`/api/logs/project/${project.id}?tail=200`}
      filter={filter}
    />
  );
}

/** Editor for the `.env` next to the Compose file. Same validate, back up, write flow. */
function EnvFile({ projectId }: { projectId: string }) {
  const t = useT();
  const [content, setContent] = useState<string | null>(null);
  const [original, setOriginal] = useState("");
  const [exists, setExists] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    api
      .getEnv(projectId)
      .then((envFile) => {
        setContent(envFile.content);
        setOriginal(envFile.content);
        setExists(envFile.exists);
      })
      .catch((loadError: Error) => setError(loadError.message));
  }, [projectId]);

  const save = async (): Promise<void> => {
    if (content === null) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await api.putEnv(projectId, content);
      setOriginal(content);
      setExists(true);
      setSavedAt(
        saved.backup_path ? t("Saved. Backup: {path}", { path: saved.backup_path }) : t("Saved."),
      );
    } catch (saveError) {
      setError((saveError as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (content === null) {
    return error ? (
      <div className="error">{error}</div>
    ) : (
      <div className="empty">{t("Loading…")}</div>
    );
  }
  const dirty = content !== original;

  return (
    <>
      <div className="muted" style={{ marginBottom: "0.5rem" }}>
        {exists
          ? t("Stacks in the same folder share this file. Changes apply on the next up.")
          : t("No .env in this folder yet. Saving creates it.")}
      </div>
      <Suspense fallback={<div className="empty">{t("Loading editor…")}</div>}>
        <YamlEditor
          value={content}
          onChange={setContent}
          onSave={() => {
            if (dirty && !saving) void save();
          }}
          height="320px"
          plain
        />
      </Suspense>
      <div className="button-row">
        <button type="button" onClick={save} disabled={!dirty || saving}>
          <Save size={15} /> {saving ? t("Saving…") : t("Save")}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => setContent(original)}
          disabled={!dirty || saving}
        >
          <Undo2 size={15} /> {t("Revert")}
        </button>
        {savedAt && !dirty && <span className="muted">{savedAt}</span>}
      </div>
      {error && <div className="error">{error}</div>}
    </>
  );
}

function RetagPanel({
  image,
  update,
  applied,
  note,
  busy,
  onApply,
  onDeploy,
  onDismiss,
}: {
  image: string;
  update: UpdateSummary | null;
  applied: string | null;
  note: string | null;
  busy: boolean;
  onApply: (tag: string) => void;
  onDeploy: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  // One sentence, split around the image so it stays in place in every language.
  const [updateBefore, updateAfter] = t("Update {image}:").split("{image}");
  // Same-major first: it is the safer upgrade; a new major may need config changes.
  const choices: [string, string][] = [];
  if (update?.newest_same_major_tag)
    choices.push([update.newest_same_major_tag, msg("same major")]);
  if (update?.newest_tag && update.newest_tag !== update.newest_same_major_tag) {
    choices.push([update.newest_tag, msg("newest")]);
  }

  return (
    <div className="output padded">
      {applied ? (
        <div className="button-row">
          <span>
            {t("Image changed to")}{" "}
            <code>
              {imageRepo(image)}:{applied}
            </code>{" "}
            {t("(not saved yet). Review it below, then:")}
          </span>
          <button type="button" disabled={busy} onClick={onDeploy}>
            <Play size={15} /> {t("Save & deploy")}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={onDismiss}>
            {t("Close")}
          </button>
        </div>
      ) : (
        <div className="button-row">
          <span>
            <ArrowUpCircle size={14} /> {updateBefore}
            <code>{image}</code>
            {updateAfter}
          </span>
          {choices.length === 0 ? (
            <span className="muted">{t("no newer tag recorded. Run an update check first.")}</span>
          ) : (
            choices.map(([tag, label]) => (
              <button key={tag} type="button" className="small" onClick={() => onApply(tag)}>
                {t("Use {tag}", { tag })} <span className="muted">({t(label)})</span>
              </button>
            ))
          )}
          <button type="button" className="secondary small" onClick={onDismiss}>
            {t("Cancel")}
          </button>
        </div>
      )}
      {note && <div className="error">{note}</div>}
    </div>
  );
}
