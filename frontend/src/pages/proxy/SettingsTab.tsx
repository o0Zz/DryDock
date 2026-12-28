import { Lock, Save } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api } from "../../api";
import { useT } from "../../i18n";
import { Link } from "react-router-dom";
import Fact from "../../components/Fact";
import type { ProxyAllowlist, ProxyContainer, ProxyOverview } from "../../types";
import Messages from "../../components/Messages";

/** The proxy's domain and Docker network (`proxy_domain`, `proxy_network`), and who a
 * private route answers. */
export default function ProxySettings({
  proxy,
  editable,
  onSaved,
}: {
  proxy: ProxyOverview;
  editable: boolean;
  onSaved: () => Promise<void>;
}) {
  const t = useT();
  const [domain, setDomain] = useState(proxy.domain);
  const [network, setNetwork] = useState(proxy.network);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = domain !== proxy.domain || network !== proxy.network;

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.updateSettings({
        proxy_domain: domain.trim(),
        proxy_network: network.trim(),
      });
      await onSaved();
    } catch (saveError) {
      setError((saveError as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings-panel">
      <form className="section" onSubmit={save}>
        <label className="field">
          {t("Domain")}
          <input
            type="text"
            placeholder="example.org"
            disabled={!editable}
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
          />
          <span className="muted">
            {t(
              "A bare name in the Services panel becomes <name>.<domain>. Use the domain of the proxy's wildcard certificate.",
            )}
          </span>
        </label>
        <label className="field">
          {t("Docker network")}
          <input
            type="text"
            disabled={!editable}
            value={network}
            onChange={(event) => setNetwork(event.target.value)}
          />
          <span className="muted">
            {t("Exposed services join it so the proxy can reach them. The proxy stack creates it.")}
          </span>
        </label>
        <Messages error={error} />
        {editable && (
          <div className="button-row">
            <button type="submit" disabled={!dirty || saving}>
              <Save size={15} /> {saving ? t("Saving…") : t("Save")}
            </button>
          </div>
        )}
      </form>
      {proxy.sync && <PrivateAccess allowlist={proxy.allowlist} sync={proxy.sync} />}
    </div>
  );
}

/** The addresses a private route answers: read from the proxy sync, edited in its stack. */
function PrivateAccess({
  allowlist,
  sync,
}: {
  allowlist: ProxyAllowlist | null;
  sync: ProxyContainer;
}) {
  const t = useT();
  const none = <span className="muted">{t("none")}</span>;
  return (
    <section className="section">
      <h2>
        <Lock size={18} /> {t("Private access")}
      </h2>
      <p className="muted">
        {t("A private route answers only these addresses. Everyone else gets 403 Forbidden.")}
      </p>
      {allowlist === null ? (
        <p className="muted">{t("Only admins see the allowed addresses.")}</p>
      ) : (
        <>
          <ul className="fact-list">
            <Fact label={t("Your LAN")}>{allowlist.lan_ranges.join(", ") || none}</Fact>
            <Fact label={t("Your public IP")}>
              {allowlist.public_ip ??
                (allowlist.allowlist_file ? (
                  <span className="muted">{t("not known yet")}</span>
                ) : (
                  <span className="muted">{t("allowed, not shown (no ALLOWLIST_FILE)")}</span>
                ))}
            </Fact>
            <Fact label={t("Trusted IPs")}>{allowlist.trusted_ips.join(", ") || none}</Fact>
          </ul>
          <p className="muted">
            {t(
              "The public IP is found by itself, so LAN and VPN clients that come back through it are allowed. To change the others, edit LAN_RANGES and TRUSTED_IPS (commas or spaces) in the proxy stack's .env, then restart the stack.",
            )}{" "}
            <Link to={`/containers/${sync.id}`}>{t("Open the proxy sync")}</Link>
          </p>
        </>
      )}
    </section>
  );
}
