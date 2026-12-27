import { ChevronDown, ChevronRight, RotateCw, ScrollText, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { formatBytes } from "../format";
import { useT } from "../i18n";
import {
  primaryStackAction,
  STACK_ACTION_HINTS,
  STACK_ACTION_ICONS,
  STACK_ACTION_LABELS,
  stackMenuItems,
  stackQuickRestart,
} from "../stackActions";
import type { Project } from "../types";
import ActionMenu, { type MenuItem } from "./ActionMenu";
import AppIcon, { projectIcon } from "./AppIcon";
import {
  QuickButton,
  StackCvesBadge,
  StackStatus,
  stackStat,
  StackUpdateBadge,
  type RowActions,
  type RunContext,
} from "./RunTable";
import { hasUpdate } from "./UpdateBadge";
import { OpenWebButton } from "./WebLinks";

/** One stack: totals over its containers, its main action, the rest in ⋯. */
export default function StackRow({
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
  // The web port of its first container that has one: most stacks hold one web app.
  const web = project.containers
    .map((container) => context.web[container.id])
    .find((ports) => ports?.length);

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
          <OpenWebButton web={web} small />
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
