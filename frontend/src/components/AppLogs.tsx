import { useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../format";
import { useT } from "../i18n";
import { useFilterQuery, usePageFilter } from "../pageFilter";
import type { Job } from "../types";
import { JOB_STATUS_TEXT } from "./JobList";
import LogPanel from "./LogPanel";

const RECENT_JOB_COUNT = 20;

/** Settings › Logs (admin only): DryDock's own log, then the recent background jobs. */
export default function AppLogs() {
  const t = useT();
  const filter = useFilterQuery();
  usePageFilter({ placeholder: t("Filter (e.g. WARNING, trivy)") });
  const [jobs, setJobs] = useState<Job[]>([]);

  useEffect(() => {
    api
      .listJobs(RECENT_JOB_COUNT)
      .then(setJobs)
      .catch(() => setJobs([]));
  }, []);

  return (
    <>
      <LogPanel
        title={t("DryDock backend")}
        url="/api/logs/app?tail=500"
        filter={filter}
        inline
      />

      <section className="section">
        <h2>{t("Recent background jobs")}</h2>
        {jobs.length === 0 ? (
          <div className="empty">{t("Nothing has run yet.")}</div>
        ) : (
          <table className="projects-table">
            <thead>
              <tr>
                <th>{t("Job")}</th>
                <th>{t("Status")}</th>
                <th>{t("Trigger")}</th>
                <th>{t("Result")}</th>
                <th>{t("Started")}</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.id}>
                  <td>{job.label}</td>
                  <td>
                    <span
                      className={`badge ${
                        job.status === "success"
                          ? "running"
                          : job.status === "error"
                            ? "exited"
                            : "paused"
                      }`}
                    >
                      {t(JOB_STATUS_TEXT[job.status])}
                    </span>
                  </td>
                  <td className="muted">{job.trigger}</td>
                  <td className="muted">{job.error ?? job.message ?? "—"}</td>
                  <td className="muted">{formatDate(job.started_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
