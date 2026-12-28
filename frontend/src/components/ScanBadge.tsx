import { Shield, ShieldAlert, ShieldCheck, ShieldQuestionMark } from "lucide-react";
import { formatDate } from "../format";
import { useT } from "../i18n";
import type { ScanSummary } from "../types";

/** True when the scan was of another image than `imageId`, e.g. before a rebuild. */
export function isStaleScan(
  scan: ScanSummary | undefined,
  imageId: string | null | undefined,
): boolean {
  return Boolean(scan?.image_id && imageId && scan.image_id !== imageId);
}

/** Sort key for "worst first": critical, then high, medium, low. Null without a usable scan,
 * so unscanned rows sort last. */
export function cveRank(scan: ScanSummary | null | undefined): number | null {
  if (!scan || scan.error) return null;
  return [scan.critical, scan.high, scan.medium, scan.low].reduce(
    (total, count) => total * 10000 + count,
    0,
  );
}

/** A CVE count's badge color: red with a critical, amber with a high, green when clean. */
export function cveTone(counts: { critical: number; high: number; total: number }): string {
  if (counts.total === 0) return "running";
  return counts.critical > 0 ? "exited" : counts.high > 0 ? "paused" : "";
}

/** Compact CVE summary for one image; clicking it queues a (re)scan. */
export default function ScanBadge({
  scan,
  imageId,
  pending,
  onScan,
  onOpen,
}: {
  scan: ScanSummary | undefined;
  /** The image ID in use now: a scan of another ID is shown as outdated. */
  imageId?: string | null;
  pending: boolean;
  onScan: () => void;
  onOpen?: (scan: ScanSummary) => void;
}) {
  const t = useT();
  if (pending) return <span className="muted">{t("scanning…")}</span>;

  if (!scan) {
    return (
      <button
        type="button"
        className="linklike"
        title={t("Not scanned yet — click to run a Trivy scan")}
        onClick={onScan}
      >
        <Shield size={14} /> {t("scan")}
      </button>
    );
  }

  const scannedAt = formatDate(scan.scanned_at);

  if (isStaleScan(scan, imageId)) {
    // Same tag, new image (rebuilt or pulled): the old counts no longer apply.
    return (
      <button
        type="button"
        className="linklike"
        title={t(
          "Scanned an older image on {date} ({critical}C · {high}H)\nClick to scan the current one",
          {
            date: scannedAt,
            critical: scan.critical,
            high: scan.high,
          },
        )}
        onClick={onScan}
      >
        <ShieldQuestionMark size={14} /> {t("rescan")}
      </button>
    );
  }

  if (scan.error) {
    return (
      <button
        type="button"
        className="linklike danger"
        title={t("Scan failed: {error}\nClick to retry", { error: scan.error })}
        onClick={onScan}
      >
        <ShieldAlert size={14} /> {t("failed")}
      </button>
    );
  }

  const total = scan.critical + scan.high + scan.medium + scan.low + scan.unknown;
  const severity = cveTone({ critical: scan.critical, high: scan.high, total });
  const Icon = total === 0 ? ShieldCheck : ShieldAlert;
  const label = total === 0 ? t("clean") : `${scan.critical}C · ${scan.high}H`;

  const tooltip =
    `${t("Last scanned: {date}", { date: scannedAt })}\n` +
    t("Critical {critical} · High {high} · Medium {medium} · Low {low}", {
      critical: scan.critical,
      high: scan.high,
      medium: scan.medium,
      low: scan.low,
    }) +
    (scan.unknown ? ` · ${t("Unknown {count}", { count: scan.unknown })}` : "") +
    (scan.fixable ? `\n${t("{count} with a fix available", { count: scan.fixable })}` : "") +
    `\n${onOpen ? t("Click for details") : t("Click to rescan")}`;

  return (
    <button
      type="button"
      className={`badge ${severity} scan-badge`}
      title={tooltip}
      onClick={() => (onOpen ? onOpen(scan) : onScan())}
    >
      <Icon size={12} /> {label}
    </button>
  );
}
