import {
  ArrowUpCircle,
  ExternalLink,
  RefreshCw,
  RotateCw,
  ScrollText,
  ShieldCheck,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import {
  actionWhileBusy,
  CONTAINER_ACTION_ICONS,
  CONTAINER_ACTION_LABELS,
  containerActionsFor,
} from "../containerActions";
import { formatBytes, formatDate } from "../format";
import { useT } from "../i18n";
import { askRetag, retagUrl } from "../stackActions";
import type { Container, ContainerAction, ContainerStats, StatsSample } from "../types";
import ActionMenu, { type MenuItem } from "./ActionMenu";
import AppIcon, { containerIcon } from "./AppIcon";
import { useConfirm } from "./ConfirmDialog";
import ContainerStatus from "./ContainerStatus";
import ImageName from "./ImageName";
import { QuickButton, type RowActions, type RunContext } from "./RunTable";
import { OpenWebButton, PortList } from "./WebLinks";
import ScanBadge from "./ScanBadge";
import Sparkline from "./Sparkline";
import UpdateAction from "./UpdateAction";
import { hasUpdate } from "./UpdateBadge";
import Uptime from "./Uptime";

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

/** One container. `nested` is a service row under its stack: the service name leads. */
export default function ContainerRow({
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
  const published = container.ports.some((port) => port.public_port);
  const web = context.web[container.id];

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
      {published && (
        <>
          {" · "}
          <PortList ports={container.ports} web={web} />
        </>
      )}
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
          <OpenWebButton web={web} small />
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
