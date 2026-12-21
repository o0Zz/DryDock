import { ArrowUpCircle, RefreshCw, ShieldAlert, ShieldCheck, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import ActionMenu from "../components/ActionMenu";
import AppIcon from "../components/AppIcon";
import { useConfirm } from "../components/ConfirmDialog";
import JobList from "../components/JobList";
import ScanBadge, { cveRank } from "../components/ScanBadge";
import SortHeader from "../components/SortHeader";
import RowTitle from "../components/RowTitle";
import ScanFindings from "../components/ScanFindings";
import UpdateBadge, { hasUpdate } from "../components/UpdateBadge";
import { formatBytes, formatDate } from "../format";
import { useJobs } from "../hooks/useJobs";
import { useSort } from "../hooks/useSort";
import { useT } from "../i18n";
import type { LocalImage, ScanDetail, ScanSummary, UpdateSummary } from "../types";

interface ImageRow {
  image: string;
  scan?: ScanSummary;
  update?: UpdateSummary;
  /** Present when the image exists in the local Docker image store. */
  local?: LocalImage;
  inUse: boolean;
  inCompose: boolean;
}

/** "nginx" and "nginx:latest" name the same image; Docker always lists the latter. */
function withDefaultTag(image: string): string {
  if (image.includes("@")) return image;
  return image.slice(image.lastIndexOf("/") + 1).includes(":") ? image : `${image}:latest`;
}

/** Sort worst first: criticals, then highs, then pending updates, then name. */
function rank(row: ImageRow): [number, number, number, string] {
  return [
    row.scan?.critical ? 0 : 1,
    row.scan?.high ? 0 : 1,
    hasUpdate(row.update) ? 0 : 1,
    row.image,
  ];
}

export default function Images() {
  const confirm = useConfirm();
  const t = useT();
  const [scans, setScans] = useState<ScanSummary[]>([]);
  const [updates, setUpdates] = useState<UpdateSummary[]>([]);
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [composeImages, setComposeImages] = useState<Set<string>>(new Set());
  const [localImages, setLocalImages] = useState<LocalImage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<ScanDetail | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const [scanList, updateList] = await Promise.all([api.listScans(), api.listUpdates()]);
      setScans(scanList);
      setUpdates(updateList);
      setError(null);
    } catch (loadError) {
      setError((loadError as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadImages = useCallback(async (): Promise<void> => {
    // Images worth listing even when never scanned: anything running, plus
    // anything a Compose file references. Docker being down is not fatal here.
    const [containers, projects, images] = await Promise.all([
      api.listContainers().catch(() => []),
      api.listProjects().catch(() => []),
      api.listImages().catch(() => []),
    ]);
    setLocalImages(images);
    setRunning(
      new Set(
        containers
          .filter((container) => container.state === "running")
          .map((container) => container.image),
      ),
    );
    setComposeImages(
      new Set(
        projects.flatMap(
          (project) => project.services.map((service) => service.image).filter(Boolean) as string[],
        ),
      ),
    );
  }, []);

  // Scans and update checks change the summaries, prunes change the local list.
  const onJobSettled = useCallback((): void => {
    load();
    loadImages();
  }, [load, loadImages]);
  const { jobs, start, dismiss, busy } = useJobs(onJobSettled, setError);

  useEffect(() => {
    load();
    loadImages();
  }, [load, loadImages]);

  const rows = useMemo(() => {
    const byImage = new Map<string, ImageRow>();
    const rowFor = (image: string): ImageRow => {
      let row = byImage.get(image);
      if (!row) {
        row = { image, inUse: running.has(image), inCompose: composeImages.has(image) };
        byImage.set(image, row);
      }
      return row;
    };
    running.forEach((image) => rowFor(image));
    composeImages.forEach((image) => rowFor(image));
    // Attach local images to the rows that name them, and list the ones
    // nothing else mentions — those are the usual cleanup candidates.
    const byTag = new Map<string, ImageRow>();
    byImage.forEach((row) => byTag.set(withDefaultTag(row.image), row));
    localImages.forEach((localImage) =>
      localImage.tags.forEach((tag) => {
        let row = byTag.get(withDefaultTag(tag));
        if (!row) {
          row = rowFor(tag);
          byTag.set(withDefaultTag(tag), row);
        }
        row.local = localImage;
        if (localImage.used_by.some((imageUser) => imageUser.running)) row.inUse = true;
      }),
    );
    // Scans and update checks outlive their image: a deleted image that nothing
    // runs or names keeps its history, but gets no row.
    scans.forEach((scan) => {
      const row = byTag.get(withDefaultTag(scan.image));
      if (row) row.scan = scan;
    });
    updates.forEach((update) => {
      const row = byTag.get(withDefaultTag(update.image));
      if (row) row.update = update;
    });

    return [...byImage.values()].sort((left, right) => {
      const [leftCritical, leftHigh, leftUpdate, leftName] = rank(left);
      const [rightCritical, rightHigh, rightUpdate, rightName] = rank(right);
      return (
        leftCritical - rightCritical ||
        leftHigh - rightHigh ||
        leftUpdate - rightUpdate ||
        leftName.localeCompare(rightName)
      );
    });
  }, [scans, updates, running, composeImages, localImages]);

  // No default: rows stay worst first until a header is clicked.
  const sorting = useSort(rows, {
    storageKey: "drydock.sort.images",
    columns: {
      image: (row) => row.image,
      cves: (row) => cveRank(row.scan),
      fixable: (row) => (row.scan && !row.scan.error ? row.scan.fixable : null),
      update: (row) => (hasUpdate(row.update) ? 1 : 0),
      scanned: (row) => (row.scan ? Date.parse(row.scan.scanned_at) : null),
    },
    descendingFirst: ["cves", "fixable", "update", "scanned"],
    filter: {
      placeholder: t("Filter images…"),
      text: (row) => [row.image],
      // Enter opens the CVE list of a scanned image.
      open: (row) => {
        if (row.scan && !row.scan.error) void openDetail(row.scan);
      },
    },
  });

  const onDelete = useCallback(
    async (row: ImageRow): Promise<void> => {
      const stoppedContainers = (row.local?.used_by ?? []).map((imageUser) => imageUser.name);
      const confirmed = await confirm({
        title: t("Delete image {name}?", { name: row.image }),
        message: stoppedContainers.length
          ? t(
              "Stopped container(s) {names} still use it, so Docker will only untag it. Remove those containers to free the space.",
              { names: stoppedContainers.join(", ") },
            )
          : t("It will need to be pulled again to be used."),
        confirmLabel: t("Delete"),
        tone: "danger",
      });
      if (!confirmed) return;
      setRemoving(true);
      setError(null);
      setNotice(null);
      try {
        await api.deleteImage(row.image, stoppedContainers.length > 0);
        setNotice(t('Image "{name}" removed.', { name: row.image }));
      } catch (removeError) {
        setError((removeError as Error).message);
      } finally {
        setRemoving(false);
        loadImages();
      }
    },
    [loadImages, confirm, t],
  );

  const onPrune = useCallback(async (): Promise<void> => {
    const confirmed = await confirm({
      title: t("Prune unused images?"),
      message: t(
        "Removes every image no container uses, running or stopped. They will need to be pulled again.",
      ),
      confirmLabel: t("Prune"),
      tone: "danger",
    });
    if (!confirmed) return;
    start(api.pruneImages);
  }, [start, confirm, t]);

  const openDetail = useCallback(async (scan: ScanSummary): Promise<void> => {
    try {
      setDetail(await api.getScan(scan.id));
    } catch (scanError) {
      setError((scanError as Error).message);
    }
  }, []);

  return (
    <div>
      <div className="row-between">
        <h1>{t("Images")}</h1>
        <div className="button-row inline">
          <button
            type="button"
            className="secondary"
            disabled={busy}
            title={t("Trivy scan of every image used by a running container")}
            onClick={() => start(api.scanRunning)}
          >
            <ShieldCheck size={15} /> {t("Scan running")}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            title={t("Trivy scan of every image referenced by a Compose file")}
            onClick={() => start(api.scanCompose)}
          >
            <ShieldCheck size={15} /> {t("Scan Compose")}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            title={t("Compare local image digests against their registries")}
            onClick={() => start(() => api.checkUpdates())}
          >
            <ArrowUpCircle size={15} /> {t("Check updates")}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={removing || busy}
            title={t("Remove every image no container uses")}
            onClick={onPrune}
          >
            <Trash2 size={15} /> {t("Prune")}
          </button>
          <button
            type="button"
            className="secondary icon-only"
            title={t("Refresh")}
            aria-label={t("Refresh")}
            onClick={() => {
              load();
              loadImages();
            }}
          >
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      <JobList jobs={jobs} onDismiss={dismiss} />
      {error && <div className="error">{error}</div>}
      {notice && <div className="output ok padded">{notice}</div>}

      {loading ? (
        <div className="empty">{t("Loading…")}</div>
      ) : rows.length === 0 ? (
        <div className="empty">
          {t("No images known yet. Start a stack or add a Compose file to the repo.")}
        </div>
      ) : (
        <div className="run-table-wrap">
          <table className="projects-table run-table">
            <thead>
              <tr>
                <SortHeader sorting={sorting} column="image">
                  {t("Image")}
                </SortHeader>
                <SortHeader sorting={sorting} column="cves">
                  {t("CVEs")}
                </SortHeader>
                <SortHeader sorting={sorting} column="fixable">
                  {t("Fixable")}
                </SortHeader>
                <SortHeader sorting={sorting} column="update">
                  {t("Update")}
                </SortHeader>
                <SortHeader sorting={sorting} column="scanned">
                  {t("Last scanned")}
                </SortHeader>
                <th />
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((row) => (
                <tr key={row.image}>
                  <td>
                    <RowTitle
                      icon={<AppIcon name={row.image} source={{ image: row.image }} />}
                      name={row.image}
                      badges={
                        <>
                          {row.inUse && <span className="badge running">{t("running")}</span>}{" "}
                          {row.inCompose && <span className="badge">compose</span>}
                        </>
                      }
                      sub={[row.local && formatBytes(row.local.size)]}
                    />
                  </td>
                  <td>
                    <ScanBadge
                      scan={row.scan}
                      imageId={row.local?.id}
                      pending={false}
                      onScan={() => start(() => api.scanImage(row.image))}
                      onOpen={openDetail}
                    />
                  </td>
                  <td>{row.scan && !row.scan.error ? row.scan.fixable : "—"}</td>
                  <td>
                    <UpdateBadge update={row.update} />
                  </td>
                  <td className="muted">{formatDate(row.scan?.scanned_at, t("never"))}</td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="secondary small"
                        disabled={busy}
                        onClick={() => start(() => api.scanImage(row.image))}
                      >
                        <ShieldCheck size={14} /> {t("Scan")}
                      </button>
                      <ActionMenu
                        small
                        label={t("More actions for {name}", { name: row.image })}
                        items={[
                          {
                            label: t("Check for updates"),
                            icon: ArrowUpCircle,
                            disabled: busy,
                            onSelect: () => void start(() => api.checkUpdates([row.image])),
                          },
                          row.scan &&
                            !row.scan.error && {
                              label: t("Show the CVEs"),
                              icon: ShieldAlert,
                              onSelect: () => void openDetail(row.scan as ScanSummary),
                            },
                          row.local && {
                            label: t("Delete…"),
                            icon: Trash2,
                            danger: true,
                            separator: true,
                            disabled: removing || row.inUse,
                            title: row.inUse
                              ? t("Image is used by a running container")
                              : t("Remove image from the local store"),
                            onSelect: () => void onDelete(row),
                          },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {detail && <FindingsPanel detail={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

function FindingsPanel({ detail, onClose }: { detail: ScanDetail; onClose: () => void }) {
  const t = useT();
  return (
    <div className="drawer">
      <div className="log-header">
        <div>
          <strong>{detail.image}</strong>{" "}
          <span className="muted">
            — {t("scanned {date}", { date: formatDate(detail.scanned_at) })}
          </span>
        </div>
        <button type="button" className="secondary small" onClick={onClose}>
          <X size={15} /> {t("Close")}
        </button>
      </div>

      <div className="drawer-body">
        <ScanFindings detail={detail} />
      </div>
    </div>
  );
}
