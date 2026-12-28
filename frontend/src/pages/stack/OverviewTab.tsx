import { Play } from "lucide-react";
import ContainerRow from "../../components/ContainerRow";
import { JOB_STATUS_TEXT } from "../../components/JobList";
import {
  containerColumns,
  RUN_DESCENDING_FIRST,
  RunTableHead,
  useRowActions,
  type RunContext,
} from "../../components/RunTable";
import { isActive } from "../../hooks/useJobs";
import { useSort } from "../../hooks/useSort";
import { useT } from "../../i18n";
import type { Job, Project } from "../../types";

/** The stack's state: a hint when the file was not deployed, the last job, its containers. */
export default function OverviewTab({
  project,
  context,
  lastJob,
  busy,
  onUp,
}: {
  project: Project;
  context: RunContext;
  /** The newest action or container update of this stack, with its output. */
  lastJob: Job | undefined;
  busy: boolean;
  onUp: () => void;
}) {
  const t = useT();
  const rowActions = useRowActions(context);
  // The containers sort like the Stacks page's, by service name first.
  const sorting = useSort(project.containers, {
    storageKey: "drydock.sort.services",
    columns: {
      ...containerColumns(context),
      name: (container) => container.compose_service ?? container.name,
    },
    initial: { column: "name", descending: false },
    descendingFirst: RUN_DESCENDING_FIRST,
  });

  // `up` recreates the containers of services whose config changed, so a file
  // newer than every container was most likely not deployed yet.
  const newestContainer = Math.max(
    ...project.containers.map((container) => Date.parse(container.created_at)),
  );
  const changedSinceDeploy =
    project.containers.length > 0 && Date.parse(project.modified_at) > newestContainer;

  return (
    <>
      {changedSinceDeploy && (
        <div className="notice row-between">
          <span>
            {t("The Compose file changed after these containers were created. Run up to apply it.")}
          </span>
          <button type="button" className="small" disabled={busy} onClick={onUp}>
            <Play size={14} /> {t("Up")}
          </button>
        </div>
      )}
      {lastJob && <LastJob job={lastJob} />}
      {project.containers.length === 0 ? (
        <div className="empty">
          {t("No containers for this stack. Deploy it with")} <strong>up</strong>.
        </div>
      ) : (
        <div className="run-table-wrap">
          <table className="projects-table run-table">
            <RunTableHead sorting={sorting} nameLabel={t("Service")} />
            <tbody>
              {sorting.rows.map((container) => (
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
  );
}

function LastJob({ job }: { job: Job }) {
  const t = useT();
  const active = isActive(job);
  return (
    <div className={active ? "output" : job.status === "success" ? "output ok" : "output fail"}>
      <div className="output-header">
        <strong>{job.label}</strong>
        <span>
          {active ? `${t(JOB_STATUS_TEXT[job.status])}…` : t(JOB_STATUS_TEXT[job.status])}
        </span>
      </div>
      {(job.output || job.error) && (
        // Folded once done: the containers table is what the page is for.
        <details open={active || job.status === "error"}>
          <summary className="muted">{t("Output")}</summary>
          {job.output && <pre>{job.output}</pre>}
          {job.error && !job.output && <pre className="stderr">{job.error}</pre>}
        </details>
      )}
    </div>
  );
}
