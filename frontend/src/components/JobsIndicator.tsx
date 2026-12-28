import { AlertCircle, ListChecks, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { isActive, JOBS_CHANGED_EVENT } from "../hooks/useJobs";
import { useT } from "../i18n";
import type { Job } from "../types";
import JobList from "./JobList";

const RECENT_JOB_COUNT = 10;
const ACTIVE_POLL_MS = 1500;
const IDLE_POLL_MS = 10_000;
// Clearing only hides finished jobs in this browser: the server keeps them for
// the history and for the Logs filter a failed job links to.
const CLEARED_KEY = "drydock.jobs.clearedAt";
const DISMISSED_KEY = "drydock.jobs.dismissed";

function readDismissed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function finishedAt(job: Job): number {
  return Date.parse(job.finished_at ?? job.created_at);
}

/** Topbar pill showing background jobs (scans, update checks, scheduled runs)
 * from any page; click for the recent list with progress. */
export default function JobsIndicator() {
  const t = useT();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<Set<string>>(readDismissed);
  // The newest finish time when the list was cleared. It comes from the server's
  // own timestamps, so a clock gap with the browser does not matter.
  const [clearedAt, setClearedAt] = useState<number>(
    () => Number(localStorage.getItem(CLEARED_KEY)) || 0,
  );
  const rootRef = useRef<HTMLDivElement | null>(null);

  const activeJobs = jobs.filter(isActive);

  // Poll fast while something runs, slowly otherwise; a job started anywhere in
  // the UI triggers an immediate refresh through JOBS_CHANGED_EVENT.
  useEffect(() => {
    let timer: number | undefined;
    let cancelled = false;
    // Only the newest request may schedule the next poll, so an event-triggered
    // refresh during an in-flight one does not start a second polling chain.
    let generation = 0;
    const poll = (): void => {
      window.clearTimeout(timer);
      const requestGeneration = ++generation;
      const isLatest = (): boolean => !cancelled && requestGeneration === generation;
      api
        .listJobs(RECENT_JOB_COUNT)
        .then((recentJobs) => {
          if (!isLatest()) return;
          setJobs(recentJobs);
          timer = window.setTimeout(
            poll,
            recentJobs.some(isActive) ? ACTIVE_POLL_MS : IDLE_POLL_MS,
          );
        })
        .catch(() => {
          if (isLatest()) timer = window.setTimeout(poll, IDLE_POLL_MS);
        });
    };
    poll();
    window.addEventListener(JOBS_CHANGED_EVENT, poll);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener(JOBS_CHANGED_EVENT, poll);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [open]);

  const visibleJobs = jobs.filter(
    (job) => isActive(job) || (!dismissed.has(job.id) && finishedAt(job) > clearedAt),
  );
  const finishedJobs = visibleJobs.filter((job) => !isActive(job));
  // Pages do not list their jobs: the pill is where a failure shows, until dismissed.
  // A summary with "N failed" (an image no registry knows) stays a warning in the list:
  // update checks of locally built images would keep the pill red.
  const failedJobs = finishedJobs.filter((job) => job.status === "error");
  const firstActive = activeJobs[0];

  function dismiss(id: string): void {
    // Only the ids still listed matter, so the stored list stays short.
    const next = new Set([...dismissed].filter((known) => jobs.some((job) => job.id === known)));
    next.add(id);
    setDismissed(next);
    localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next]));
  }

  function clearFinished(): void {
    const newest = Math.max(clearedAt, ...finishedJobs.map(finishedAt));
    setClearedAt(newest);
    setDismissed(new Set());
    localStorage.setItem(CLEARED_KEY, String(newest));
    localStorage.removeItem(DISMISSED_KEY);
  }

  return (
    <div className="jobs-indicator" ref={rootRef}>
      <button
        type="button"
        className={`secondary small jobs-pill${activeJobs.length ? " active" : failedJobs.length ? " failed" : ""}`}
        title={t("Background jobs")}
        onClick={() => setOpen((previous) => !previous)}
      >
        {activeJobs.length ? (
          <>
            <Loader2 size={14} className="spin" />
            <span className="jobs-pill-label">
              {activeJobs.length > 1
                ? t("{count} jobs running", { count: activeJobs.length })
                : firstActive.label}
              {firstActive.total > 0 && ` · ${firstActive.done}/${firstActive.total}`}
            </span>
          </>
        ) : failedJobs.length ? (
          <>
            <AlertCircle size={14} />{" "}
            <span className="jobs-pill-label">
              {t("{count} failed", { count: failedJobs.length })}
            </span>
          </>
        ) : (
          <>
            <ListChecks size={14} /> {t("Jobs")}
          </>
        )}
      </button>
      {open && (
        <div className="jobs-dropdown">
          {finishedJobs.length > 0 && (
            <div className="jobs-dropdown-head">
              <button type="button" className="secondary small" onClick={clearFinished}>
                <X size={13} /> {t("Clear finished jobs")}
              </button>
            </div>
          )}
          {visibleJobs.length === 0 ? (
            <div className="muted">{t("No recent jobs.")}</div>
          ) : (
            <JobList jobs={visibleJobs} onDismiss={dismiss} />
          )}
        </div>
      )}
    </div>
  );
}
