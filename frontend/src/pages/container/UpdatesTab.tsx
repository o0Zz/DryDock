import { ArrowUpCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../api";
import AutoUpdateBadge from "../../components/AutoUpdateBadge";
import JobList from "../../components/JobList";
import UpdateAction from "../../components/UpdateAction";
import UpdateBadge, { hasUpdate } from "../../components/UpdateBadge";
import { formatDate, shortCommit } from "../../format";
import { useJobs } from "../../hooks/useJobs";
import { useT } from "../../i18n";
import type { ContainerDetail as ContainerDetailData, Project, UpdateSummary } from "../../types";
import { Facts } from "../../components/Fact";
import Messages, { Loading } from "../../components/Messages";

/** Container › Updates: the last update check of its image, and how to apply one. */
export default function UpdatesTab({
  container,
  project,
}: {
  container: ContainerDetailData;
  project: Project | null;
}) {
  const image = container.image;
  const [update, setUpdate] = useState<UpdateSummary | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const t = useT();

  const load = useCallback((): void => {
    api
      .listUpdates()
      .then((updateList) =>
        setUpdate(updateList.find((summary) => summary.image === image) ?? null),
      )
      .catch((loadError: Error) => setError(loadError.message));
  }, [image]);

  // A finished update recreated the container under a new id: follow it there.
  const onJobSettled = useCallback((): void => {
    load();
    api
      .listContainers()
      .then((containerList) => {
        const recreated = containerList.find((candidate) => candidate.name === container.name);
        if (recreated && recreated.id !== container.id) {
          navigate(`/containers/${recreated.id}?tab=updates`);
        }
      })
      .catch(() => undefined);
  }, [load, container.name, container.id, navigate]);

  const { jobs, track, start, dismiss, busy } = useJobs(onJobSettled, setError);

  useEffect(load, [load]);

  const outdated = hasUpdate(update);

  return (
    <>
      <div className="row-between">
        <div className="button-row inline">
          <UpdateBadge update={update ?? undefined} />
          <AutoUpdateBadge container={container} />
          <UpdateAction
            container={container}
            update={update ?? undefined}
            project={project}
            pending={busy}
            onJob={track}
            onError={setError}
          />
        </div>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => start(() => api.checkUpdates([image]))}
        >
          <ArrowUpCircle size={15} /> {t("Check now")}
        </button>
      </div>
      <JobList jobs={jobs} onDismiss={dismiss} />
      <Messages error={error} />

      {update === undefined ? (
        <Loading />
      ) : update === null ? (
        <div className="empty">{t("No update check recorded for this image yet.")}</div>
      ) : (
        <Facts
          rows={
            update.git_source
              ? [
                  [t("Checked"), formatDate(update.checked_at)],
                  [t("Git source"), <code key="source">{update.git_source}</code>],
                  [t("Built commit"), <code key="built">{shortCommit(update.local_digest)}</code>],
                  [
                    t("Latest commit"),
                    <code key="latest">{shortCommit(update.remote_digest)}</code>,
                  ],
                  [
                    t("New commit"),
                    update.update_available ? t("yes — update to rebuild") : t("no"),
                  ],
                  [t("Error"), update.error],
                ]
              : [
                  [t("Checked"), formatDate(update.checked_at)],
                  [
                    t("Local digest"),
                    update.local_digest ? <code>{update.local_digest}</code> : "—",
                  ],
                  [
                    t("Remote digest"),
                    update.remote_digest ? <code>{update.remote_digest}</code> : "—",
                  ],
                  [
                    t("Same tag rebuilt"),
                    update.update_available ? t("yes — pull to update") : t("no"),
                  ],
                  [t("Newest tag"), update.newest_tag],
                  [t("Newest in current major"), update.newest_same_major_tag],
                  [t("Error"), update.error ?? update.tag_error],
                ]
          }
        />
      )}

      {outdated && (
        <div className="output padded">
          {!project ? (
            t("Container not managed by a known Compose project; recreate it with the new image.")
          ) : update?.newest_tag ? (
            <Link to={`/projects/${project.id}?retag=${encodeURIComponent(container.image)}`}>
              {t("Change the tag to {tag} in {name}'s Compose file", {
                tag: update.newest_same_major_tag ?? update.newest_tag,
                name: project.name,
              })}
            </Link>
          ) : (
            t(
              "Update, at the top of the page, pulls or rebuilds the image and recreates this container.",
            )
          )}
        </div>
      )}
    </>
  );
}
