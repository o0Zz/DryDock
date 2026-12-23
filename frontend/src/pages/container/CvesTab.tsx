import { ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import JobList from "../../components/JobList";
import { isStaleScan } from "../../components/ScanBadge";
import ScanFindings from "../../components/ScanFindings";
import { formatDate } from "../../format";
import { useJobs } from "../../hooks/useJobs";
import { fillElements, useT } from "../../i18n";
import type { ScanDetail, ScanSummary } from "../../types";

/** Container › CVEs: the newest scan of its image, and the earlier ones. */
export default function CvesTab({ image, imageId }: { image: string; imageId: string | null }) {
  const [history, setHistory] = useState<ScanSummary[] | null>(null);
  const [scan, setScan] = useState<ScanDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const t = useT();

  const openScan = useCallback((summary: ScanSummary): void => {
    api
      .getScan(summary.id)
      .then(setScan)
      .catch((scanError: Error) => setError(scanError.message));
  }, []);

  const load = useCallback((): void => {
    api
      .scanHistory(image)
      .then((pastScans) => {
        setHistory(pastScans);
        if (pastScans.length) openScan(pastScans[0]);
      })
      .catch((historyError: Error) => setError(historyError.message));
  }, [image, openScan]);

  const { jobs, start, dismiss, busy } = useJobs(load, setError);

  useEffect(load, [load]);

  return (
    <>
      <div className="row-between">
        <div className="muted">
          {scan && !scan.error ? (
            <>
              {fillElements(
                t("Scanned {date} — {critical} critical, {high} high, {medium} medium, {low} low", {
                  date: formatDate(scan.scanned_at),
                  medium: scan.medium,
                  low: scan.low,
                }),
                { critical: <strong>{scan.critical}</strong>, high: <strong>{scan.high}</strong> },
              )}
              {scan.fixable > 0 && ` · ${t("{count} fixable", { count: scan.fixable })}`}
            </>
          ) : history?.length === 0 ? (
            t("Image not scanned yet.")
          ) : null}
        </div>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => start(() => api.scanImage(image))}
        >
          <ShieldCheck size={15} /> {history?.length ? t("Rescan") : t("Scan now")}
        </button>
      </div>
      <JobList jobs={jobs} onDismiss={dismiss} />
      {error && <div className="error">{error}</div>}
      {scan && history?.[0]?.id === scan.id && isStaleScan(scan, imageId) && (
        <div className="notice">
          {t("This scan is of an older image. The container now runs another one: rescan it.")}
        </div>
      )}

      {history === null ? (
        <div className="empty">{t("Loading…")}</div>
      ) : (
        scan && <ScanFindings key={scan.id} detail={scan} />
      )}

      {history && history.length > 1 && (
        <section className="section">
          <h2>{t("Scan history")}</h2>
          <table className="projects-table">
            <tbody>
              {history.map((pastScan) => (
                <tr key={pastScan.id} className={scan?.id === pastScan.id ? "selected" : undefined}>
                  <td>
                    <button type="button" className="linklike" onClick={() => openScan(pastScan)}>
                      {formatDate(pastScan.scanned_at)}
                    </button>
                  </td>
                  <td>
                    {pastScan.error ? (
                      <span className="muted">{t("failed")}</span>
                    ) : (
                      `${pastScan.critical}C · ${pastScan.high}H · ${pastScan.medium}M · ${pastScan.low}L`
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
