import { ShieldBan } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "../../api";
import { formatDate } from "../../format";
import { useAction } from "../../hooks/useAction";
import { useSort } from "../../hooks/useSort";
import { translate, useT } from "../../i18n";
import type { Fail2banBan, Fail2banReport } from "../../types";
import Fail2banJails from "../../components/Fail2banJails";
import SortHeader from "../../components/SortHeader";
import Messages from "../../components/Messages";

/**
 * Security › fail2ban (admin only): the host's jails, then who is banned now. fail2ban
 * runs on the host; DryDock reads its state and writes its config. A jail opens on its
 * own page to edit.
 */
export default function Fail2banTab() {
  const t = useT();
  const [report, setReport] = useState<Fail2banReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((): void => {
    setError(null);
    api
      .fail2ban()
      .then(setReport)
      .catch((loadError: Error) =>
        setError(
          loadError instanceof ApiError && loadError.status === 404
            ? translate(
                "fail2ban was not found on the host ({error}). Set DRYDOCK_FAIL2BAN_DB if its database lives elsewhere.",
                { error: loadError.message },
              )
            : loadError.message,
        ),
      );
  }, []);

  useEffect(load, [load]);

  // The page's Reload button remounts this tab, so it has no refresh button of its own.
  return (
    <>
      <section className="section">
        <h2>
          <ShieldBan size={18} /> {t("Jails")}
        </h2>
        <Messages error={error} />
        <Fail2banJails report={report} onApplied={load} />
      </section>
      {report && <Bans report={report} onChanged={load} />}
    </>
  );
}

function Bans({ report, onChanged }: { report: Fail2banReport; onChanged: () => void }) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { busy, run } = useAction(onChanged, setError, setNotice);
  const unban = (ban: Fail2banBan): Promise<void> =>
    run(
      () => api.unbanFail2ban(ban.ip, ban.jail),
      t("{ip} is unbanned from {jail}. fail2ban bans it again if it keeps failing.", {
        ip: ban.ip,
        jail: ban.jail,
      }),
    );
  // No default: the server lists the newest bans first.
  const sorting = useSort(report.active_bans, {
    storageKey: "drydock.sort.bans",
    columns: {
      banned: (ban) => Date.parse(ban.banned_at),
      ip: (ban) => ban.ip,
      jail: (ban) => ban.jail,
      // A permanent ban outlasts every dated one.
      until: (ban) => (ban.expires_at ? Date.parse(ban.expires_at) : Number.MAX_SAFE_INTEGER),
      times: (ban) => ban.ban_count,
    },
    descendingFirst: ["banned", "until", "times"],
    filter: { placeholder: t("Filter bans by IP or jail…"), text: (ban) => [ban.ip, ban.jail] },
  });

  return (
    <section className="section">
      <h2>{t("Active bans ({count})", { count: report.active_bans.length })}</h2>
      <Messages error={error} notice={notice} />
      {report.active_bans.length === 0 ? (
        <p className="muted">{t("Nobody is banned right now.")}</p>
      ) : (
        <>
          <div className="run-table-wrap">
            <table className="projects-table run-table">
              <thead>
                <tr>
                  <SortHeader sorting={sorting} column="ip">
                    IP
                  </SortHeader>
                  <SortHeader sorting={sorting} column="jail">
                    {t("Jail")}
                  </SortHeader>
                  <SortHeader sorting={sorting} column="banned">
                    {t("Banned")}
                  </SortHeader>
                  <SortHeader sorting={sorting} column="until">
                    {t("Until")}
                  </SortHeader>
                  <SortHeader sorting={sorting} column="times">
                    {t("Times")}
                  </SortHeader>
                  <th>{t("Log lines")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sorting.rows.map((ban) => (
                  <BanRow
                    key={`${ban.jail}-${ban.ip}-${ban.banned_at}`}
                    ban={ban}
                    busy={busy}
                    onUnban={() => void unban(ban)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {report.top_users.length > 0 && (
        <details className="subsection">
          <summary className="muted">{t("User names tried on SSH")}</summary>
          <div className="button-row">
            {report.top_users.map((user) => (
              <span key={user.name} className="badge">
                {user.name} × {user.count}
              </span>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

function BanRow({ ban, busy, onUnban }: { ban: Fail2banBan; busy: boolean; onUnban: () => void }) {
  const t = useT();
  return (
    <tr>
      <td>
        <span className="row-name">
          <code>{ban.ip}</code>
        </span>
      </td>
      <td>{ban.jail}</td>
      <td className="muted">{formatDate(ban.banned_at)}</td>
      <td className="muted">{formatDate(ban.expires_at, t("permanent"))}</td>
      <td>{ban.ban_count}</td>
      <td>
        {ban.matches.length > 0 ? (
          <details>
            <summary className="muted">
              {t("{count} line(s)", { count: ban.matches.length })}
            </summary>
            <pre className="match-lines">{ban.matches.join("\n")}</pre>
          </details>
        ) : (
          "—"
        )}
      </td>
      <td className="row-actions">
        <button type="button" disabled={busy} onClick={onUnban}>
          {t("Unban")}
        </button>
      </td>
    </tr>
  );
}
