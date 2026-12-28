import { Save } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api } from "../../api";
import { useT } from "../../i18n";
import type { ProxyOverview } from "../../types";
import Messages from "../../components/Messages";

/** The proxy's domain and Docker network (`proxy_domain`, `proxy_network`). */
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
    </div>
  );
}
