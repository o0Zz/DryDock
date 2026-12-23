import { Save, Undo2 } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { api } from "../api";
import { useT } from "../i18n";

// CodeMirror is by far the heaviest dependency in the bundle, so it loads on demand.
const YamlEditor = lazy(() => import("./YamlEditor"));

/** Editor for the `.env` next to the Compose file. Same validate, back up, write flow. */
export default function EnvFile({ projectId }: { projectId: string }) {
  const t = useT();
  const [content, setContent] = useState<string | null>(null);
  const [original, setOriginal] = useState("");
  const [exists, setExists] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    api
      .getEnv(projectId)
      .then((envFile) => {
        setContent(envFile.content);
        setOriginal(envFile.content);
        setExists(envFile.exists);
      })
      .catch((loadError: Error) => setError(loadError.message));
  }, [projectId]);

  const save = async (): Promise<void> => {
    if (content === null) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await api.putEnv(projectId, content);
      setOriginal(content);
      setExists(true);
      setSavedAt(
        saved.backup_path ? t("Saved. Backup: {path}", { path: saved.backup_path }) : t("Saved."),
      );
    } catch (saveError) {
      setError((saveError as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (content === null) {
    return error ? (
      <div className="error">{error}</div>
    ) : (
      <div className="empty">{t("Loading…")}</div>
    );
  }
  const dirty = content !== original;

  return (
    <>
      <div className="muted" style={{ marginBottom: "0.5rem" }}>
        {exists
          ? t("Stacks in the same folder share this file. Changes apply on the next up.")
          : t("No .env in this folder yet. Saving creates it.")}
      </div>
      <Suspense fallback={<div className="empty">{t("Loading editor…")}</div>}>
        <YamlEditor
          value={content}
          onChange={setContent}
          onSave={() => {
            if (dirty && !saving) void save();
          }}
          height="320px"
          plain
        />
      </Suspense>
      <div className="button-row">
        <button type="button" onClick={save} disabled={!dirty || saving}>
          <Save size={15} /> {saving ? t("Saving…") : t("Save")}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => setContent(original)}
          disabled={!dirty || saving}
        >
          <Undo2 size={15} /> {t("Revert")}
        </button>
        {savedAt && !dirty && <span className="muted">{savedAt}</span>}
      </div>
      {error && <div className="error">{error}</div>}
    </>
  );
}
