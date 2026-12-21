import { FolderOpen, HardDrive, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import ActionMenu from "../components/ActionMenu";
import { useConfirm } from "../components/ConfirmDialog";
import ContainerLink from "../components/ContainerLink";
import JobList from "../components/JobList";
import RowTitle, { RowIcon } from "../components/RowTitle";
import SortHeader from "../components/SortHeader";
import { formatDate } from "../format";
import { isActive, useJobs } from "../hooks/useJobs";
import { useSort } from "../hooks/useSort";
import { useT } from "../i18n";
import { askName } from "../stackActions";
import type { Volume } from "../types";

export default function Volumes() {
  const confirm = useConfirm();
  const t = useT();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [volumes, setVolumes] = useState<Volume[] | null>(null);
  const sorting = useSort(volumes, {
    storageKey: "drydock.sort.volumes",
    columns: {
      name: (volume) => volume.name,
      driver: (volume) => volume.driver,
      used: (volume) => volume.used_by.length,
      compose: (volume) => volume.compose_project,
      created: (volume) => (volume.created_at ? Date.parse(volume.created_at) : null),
    },
    initial: { column: "name", descending: false },
    descendingFirst: ["used", "created"],
    filter: {
      placeholder: t("Filter volumes…"),
      text: (volume) => [
        volume.name,
        volume.compose_project,
        ...volume.used_by.map((volumeUser) => volumeUser.name),
      ],
      // Only admins may browse a volume's files.
      open: user?.is_admin
        ? (volume) => navigate(`/volumes/${encodeURIComponent(volume.name)}`)
        : undefined,
    },
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback((): void => {
    api
      .listVolumes()
      .then((volumeList) => {
        setVolumes(volumeList);
        setError(null);
      })
      .catch((loadError: Error) => setError(loadError.message));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Prunes run as background jobs; useJobs also re-attaches to unrelated ones
  // (scans), so only this page's own kind is shown.
  const { jobs, start, dismiss } = useJobs(refresh, setError);
  const pruneJobs = jobs.filter((job) => job.kind === "volume_prune");
  const pruning = pruneJobs.some(isActive);

  async function run(action: () => Promise<unknown>, successNotice?: string): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      if (successNotice) setNotice(successNotice);
      refresh();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : t("Action failed"));
    } finally {
      setBusy(false);
    }
  }

  async function onCreate(): Promise<void> {
    const name = await askName(confirm, {
      title: t("New volume"),
      message: t("An empty named volume. Compose files can use it as external."),
      confirmLabel: t("Create"),
      initial: "",
      label: t("Name"),
    });
    if (!name) return;
    run(() => api.createVolume(name), t('Volume "{name}" created.', { name }));
  }

  async function onDelete(volume: Volume): Promise<void> {
    const confirmed = await confirm({
      title: t("Delete volume {name}?", { name: volume.name }),
      message: t("The data in it will be lost."),
      confirmLabel: t("Delete"),
      tone: "danger",
    });
    if (!confirmed) return;
    run(() => api.deleteVolume(volume.name), t('Volume "{name}" removed.', { name: volume.name }));
  }

  async function onPrune(): Promise<void> {
    const confirmed = await confirm({
      title: t("Prune unused volumes?"),
      message: t("Removes every volume no container uses. This cannot be undone."),
      confirmLabel: t("Prune"),
      tone: "danger",
    });
    if (!confirmed) return;
    setNotice(null);
    start(api.pruneVolumes);
  }

  return (
    <div>
      <div className="row-between">
        <h1>{t("Volumes")}</h1>
        <div className="button-row inline">
          <button type="button" className="secondary" disabled={busy || pruning} onClick={onPrune}>
            <Trash2 size={15} /> {t("Prune unused")}
          </button>
          <button
            type="button"
            className="secondary icon-only"
            title={t("Refresh")}
            aria-label={t("Refresh")}
            onClick={refresh}
          >
            <RefreshCw size={15} />
          </button>
          <button type="button" disabled={busy} onClick={() => void onCreate()}>
            <Plus size={15} /> {t("New volume")}
          </button>
        </div>
      </div>

      {error && <div className="error">{error}</div>}
      {notice && <div className="output ok padded">{notice}</div>}
      <JobList jobs={pruneJobs} onDismiss={dismiss} />

      {!volumes ? (
        <div className="empty">{t("Loading…")}</div>
      ) : volumes.length === 0 ? (
        <div className="empty">{t("No volumes found.")}</div>
      ) : (
        <div className="run-table-wrap">
          <table className="projects-table run-table">
            <thead>
              <tr>
                <SortHeader sorting={sorting} column="name">
                  {t("Name")}
                </SortHeader>
                <SortHeader sorting={sorting} column="used">
                  {t("Used by")}
                </SortHeader>
                <SortHeader sorting={sorting} column="compose">
                  {t("Stack")}
                </SortHeader>
                <SortHeader sorting={sorting} column="driver">
                  {t("Driver")}
                </SortHeader>
                <SortHeader sorting={sorting} column="created">
                  {t("Created")}
                </SortHeader>
                <th />
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((volume) => {
                const inUse = volume.used_by.length > 0;
                // Only admins may browse a volume's files.
                const browse = !!user?.is_admin;
                return (
                  <tr key={volume.name}>
                    <td>
                      <RowTitle
                        icon={
                          <RowIcon>
                            <HardDrive size={13} />
                          </RowIcon>
                        }
                        name={volume.name}
                        to={browse ? `/volumes/${encodeURIComponent(volume.name)}` : undefined}
                        title={browse ? t("Browse files") : undefined}
                        badges={!inUse && <span className="badge">{t("unused")}</span>}
                        sub={[<code key="path">{volume.mountpoint}</code>]}
                      />
                    </td>
                    <td>
                      {volume.used_by.map((attachment) => (
                        <div key={`${attachment.id}:${attachment.destination}`}>
                          <ContainerLink
                            id={attachment.id}
                            name={attachment.name}
                            running={attachment.running}
                          />
                          <span className="muted">
                            {" "}
                            <code>{attachment.destination}</code>
                            {!attachment.rw && ` (${t("ro")})`}
                          </span>
                        </div>
                      ))}
                      {!inUse && <span className="muted">—</span>}
                    </td>
                    <td>{volume.compose_project ?? "—"}</td>
                    <td>{volume.driver}</td>
                    <td className="muted">{formatDate(volume.created_at)}</td>
                    <td>
                      <div className="row-actions">
                        {browse && (
                          <Link
                            className="button secondary small"
                            to={`/volumes/${encodeURIComponent(volume.name)}`}
                          >
                            <FolderOpen size={14} /> {t("Browse")}
                          </Link>
                        )}
                        <ActionMenu
                          small
                          label={t("More actions for {name}", { name: volume.name })}
                          items={[
                            {
                              label: t("Delete…"),
                              icon: Trash2,
                              danger: true,
                              disabled: busy || inUse,
                              title: inUse
                                ? t("Volume is attached to a container")
                                : t("Delete volume"),
                              onSelect: () => void onDelete(volume),
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
