import { Download, File, FileSymlink, Folder } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import SortHeader from "../components/SortHeader";
import { formatBytes, formatDate } from "../format";
import { useSort } from "../hooks/useSort";
import { useT } from "../i18n";
import type { VolumeEntry, VolumeListing } from "../types";
import PageHeader, { RefreshButton } from "../components/PageHeader";
import Messages, { Loading } from "../components/Messages";

const ENTRY_ICONS = { dir: Folder, file: File, link: FileSymlink, other: File };

function joinPath(folder: string, name: string): string {
  return folder === "/" ? `/${name}` : `${folder}/${name}`;
}

export default function VolumeFiles() {
  const t = useT();
  const { name = "" } = useParams();
  // The folder lives in the URL, so back/forward and reloads keep it.
  const [searchParams, setSearchParams] = useSearchParams();
  const path = searchParams.get("path") || "/";
  const [listing, setListing] = useState<VolumeListing | null>(null);
  // The server sends folders first, by name; they stay first in every order.
  const sorting = useSort(listing?.entries, {
    storageKey: "drydock.sort.volume-files",
    columns: {
      name: (entry) => entry.name,
      size: (entry) => (entry.type === "file" ? entry.size : null),
      modified: (entry) => (entry.modified_at ? Date.parse(entry.modified_at) : null),
    },
    descendingFirst: ["size", "modified"],
    group: (entry) => (entry.type === "dir" ? 0 : 1),
    filter: {
      placeholder: t("Filter files…"),
      text: (entry) => [entry.name],
      open: (entry) => {
        if (entry.type === "dir") open(joinPath(listing?.path ?? path, entry.name));
      },
    },
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback((): void => {
    setLoading(true);
    api
      .listVolumeFiles(name, path)
      .then((result) => {
        setListing(result);
        setError(null);
      })
      .catch((loadError: Error) => setError(loadError.message))
      .finally(() => setLoading(false));
  }, [name, path]);

  useEffect(() => {
    load();
  }, [load]);

  function open(folder: string): void {
    setSearchParams(folder === "/" ? {} : { path: folder });
  }

  const segments = path.split("/").filter(Boolean);

  function renderName(entry: VolumeEntry) {
    const Icon = ENTRY_ICONS[entry.type];
    const label = (
      <>
        <Icon size={15} /> {entry.name}
      </>
    );
    if (entry.type === "dir") {
      return (
        <button
          type="button"
          className="linklike row-name"
          style={{ fontSize: "inherit" }}
          onClick={() => open(joinPath(listing?.path ?? path, entry.name))}
        >
          {label}
        </button>
      );
    }
    return <span className="icon-link row-name">{label}</span>;
  }

  return (
    <div>
      <PageHeader
        back={{ to: "/volumes", label: t("Volumes") }}
        title={name}
        badges={<span className="badge">{t("read-only")}</span>}
        actions={<RefreshButton busy={loading} onClick={load} />}
      />

      <div className="muted" style={{ marginBottom: "0.75rem" }}>
        <button type="button" className="linklike" onClick={() => open("/")}>
          {name}
        </button>
        {segments.map((segment, index) => (
          <span key={index}>
            {" / "}
            <button
              type="button"
              className="linklike"
              onClick={() => open(`/${segments.slice(0, index + 1).join("/")}`)}
            >
              {segment}
            </button>
          </span>
        ))}
      </div>

      <Messages error={error} />
      {listing?.truncated && (
        <div className="muted">
          {t("Showing the first {count} entries only.", { count: listing.entries.length })}
        </div>
      )}

      {!listing ? (
        !error && <Loading />
      ) : listing.entries.length === 0 ? (
        <div className="empty">{t("This folder is empty.")}</div>
      ) : (
        <table className="projects-table">
          <thead>
            <tr>
              <SortHeader sorting={sorting} column="name">
                {t("Name")}
              </SortHeader>
              <SortHeader sorting={sorting} column="size">
                {t("Size")}
              </SortHeader>
              <SortHeader sorting={sorting} column="modified">
                {t("Modified")}
              </SortHeader>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sorting.rows.map((entry) => (
              <tr key={entry.name}>
                <td>{renderName(entry)}</td>
                <td className="muted">{entry.type === "file" ? formatBytes(entry.size) : "—"}</td>
                <td className="muted">{formatDate(entry.modified_at)}</td>
                <td>
                  {entry.type === "file" && (
                    <a
                      className="button secondary small"
                      href={api.volumeFileUrl(name, joinPath(listing.path, entry.name))}
                      download={entry.name}
                    >
                      <Download size={14} /> {t("Download")}
                    </a>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
