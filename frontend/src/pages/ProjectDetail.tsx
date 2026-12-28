import {
  ArrowUpCircle,
  Copy,
  FileCode2,
  KeyRound,
  LayoutList,
  PenLine,
  RotateCw,
  ScrollText,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import ActionMenu from "../components/ActionMenu";
import AppIcon, { projectIcon } from "../components/AppIcon";

import { askName, useChoose, useConfirm } from "../components/ConfirmDialog";
import EnvFile from "../components/EnvFile";

import { StackCvesBadge, StackStatus, useRunChecks, type RunContext } from "../components/RunTable";
import LogsTab from "../components/LogsTab";
import Tabs from "../components/Tabs";
import { hasUpdate } from "../components/UpdateBadge";
import { useContainerStats, useStatsHistory } from "../hooks/useContainerStats";
import { isActive, useJobs, waitForJob } from "../hooks/useJobs";

import { useUrlTab } from "../hooks/useUrlTab";
import { useT } from "../i18n";

import {
  askDelete,
  confirmStackAction,
  primaryStackAction,
  STACK_ACTION_HINTS,
  STACK_ACTION_ICONS,
  STACK_ACTION_LABELS,
  STACK_ACTIONS,
  stackActionLabel,
  stackMenuItems,
  stackQuickRestart,
} from "../stackActions";
import type { Project, ProjectAction } from "../types";
import PageHeader from "../components/PageHeader";
import ComposeTab from "./stack/ComposeTab";
import OverviewTab from "./stack/OverviewTab";
import { useLoad } from "../hooks/useLoad";
import Messages, { Loading } from "../components/Messages";

type Tab = "overview" | "compose" | "env" | "logs";

export default function ProjectDetail() {
  const confirm = useConfirm();
  const choose = useChoose();
  const t = useT();
  const { id = "" } = useParams();
  const [actionError, setActionError] = useState<string | null>(null);
  // Label of the delete, rename or duplicate job while it runs.
  const [stackBusy, setStackBusy] = useState<string | null>(null);
  const [stackNotice, setStackNotice] = useState<ReactNode>(null);
  const { scans, updates, web, autoUpdate, reload: loadChecks } = useRunChecks();
  const stats = useContainerStats();
  const history = useStatsHistory(stats);
  const navigate = useNavigate();
  const { user } = useAuth();
  // The .env editor mounts on first open and then stays, so switching tabs keeps edits.
  const [envOpened, setEnvOpened] = useState(false);
  // `?retag=<image>` opens the Compose tab with that image's newer tags.
  const [searchParams] = useSearchParams();
  const retag = searchParams.get("retag");
  const [dirty, setDirty] = useState(false);
  // In the URL, so a reload or a link opens the same tab. A retag opens the file.
  const [urlTab, setUrlTab] = useUrlTab<Tab>(
    user?.is_admin ? ["overview", "compose", "env", "logs"] : ["overview", "compose", "logs"],
    "overview",
    { keepParams: true },
  );
  const tab: Tab = urlTab === "overview" && retag ? "compose" : urlTab;

  const {
    data: project,
    error: loadError,
    reload: reloadProject,
  } = useLoad(() => api.getProject(id), [id]);
  useEffect(() => {
    loadChecks();
  }, [id, loadChecks]);

  // Mounted on first open, also when the page opens on ?tab=env, then kept.
  useEffect(() => {
    if (tab === "env") setEnvOpened(true);
  }, [tab]);
  const setTab = setUrlTab;

  // Compose actions run as background jobs. Container state almost always
  // changes, so the project and its checks reload when one ends.
  const { jobs, start, track } = useJobs(() => {
    void reloadProject();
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
    web,
    projectOf,
    jobs,
    isAdmin: !!user?.is_admin,
    autoUpdate,
    start,
    track,
    setError: setActionError,
    refresh: () => void reloadProject(),
  };

  const runAction = useCallback(
    async (action: ProjectAction): Promise<void> => {
      if (!project) return;
      const decision = await confirmStackAction(choose, project, action, updates);
      if (decision && "retag" in decision) navigate(decision.retag);
      else if (decision) await start(() => api.runAction(id, action));
    },
    [id, project, start, choose, updates, navigate],
  );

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

  if (loadError && !project) {
    return <div className="error">{t("Failed to load: {error}", { error: loadError })}</div>;
  }
  if (!project) return <Loading />;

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
  const quickRestart = stackQuickRestart(project, primary);
  const outdated = project.containers.some((container) => hasUpdate(updates[container.image]));

  return (
    <div>
      <PageHeader
        back={{ to: "/projects", label: t("Stacks") }}
        icon={<AppIcon name={project.name} source={projectIcon(project)} />}
        title={project.name}
        badges={
          <>
            <StackStatus project={project} />
            <StackCvesBadge project={project} scans={scans} hideEmpty />
            {outdated && (
              <span className="badge paused">
                <ArrowUpCircle size={12} /> {t("update")}
              </span>
            )}
          </>
        }
        sub={<code>{project.relative_path}</code>}
        actions={
          <>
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
                ...stackMenuItems({
                  project,
                  primary,
                  quickRestart,
                  disabled: busyAction !== undefined,
                  run: (action) => void runAction(action),
                  start,
                  t,
                }),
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
          </>
        }
      />

      <Messages notice={stackNotice} />
      <Messages error={actionError} />

      <Tabs
        items={[
          { id: "overview", label: t("Overview"), icon: LayoutList },
          { id: "compose", label: t("Compose file"), icon: FileCode2, dot: dirty },
          {
            id: "env",
            label: ".env",
            icon: KeyRound,
            title: t("Variables Compose substitutes into the file"),
            hidden: !user?.is_admin,
          },
          { id: "logs", label: t("Logs"), icon: ScrollText },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "overview" && (
        <OverviewTab
          project={project}
          context={context}
          lastJob={lastJob}
          busy={busyAction !== undefined}
          onUp={() => void runAction("up")}
        />
      )}

      {envOpened && (
        <div hidden={tab !== "env"}>
          <EnvFile projectId={id} />
        </div>
      )}

      <div hidden={tab !== "compose"}>
        <ComposeTab
          projectId={id}
          updates={updates}
          busy={busyAction !== undefined}
          onSaved={reloadProject}
          onDeploy={() => start(() => api.runAction(id, "up"))}
          onDirtyChange={setDirty}
        />
      </div>

      {tab === "logs" && (
        <LogsTab
          title={t("{name} (stack)", { name: project.name })}
          url={`/api/logs/project/${project.id}?tail=200`}
        />
      )}
    </div>
  );
}
