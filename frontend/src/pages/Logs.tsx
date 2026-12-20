import LogPanel from "../components/LogPanel";
import { useT } from "../i18n";
import { useFilterQuery, usePageFilter } from "../pageFilter";

/** DryDock's own backend logs: scans, jobs, scheduler, errors. */
export default function Logs() {
  const t = useT();
  const filter = useFilterQuery();
  usePageFilter({ placeholder: t("Filter (e.g. WARNING, trivy)") });

  return (
    <div>
      <h1>{t("Logs")}</h1>
      <LogPanel
        title={t("DryDock backend")}
        url="/api/logs/app?tail=500"
        filter={filter}
        inline
      />
    </div>
  );
}
