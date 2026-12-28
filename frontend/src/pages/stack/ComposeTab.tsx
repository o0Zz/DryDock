import { Save, Sparkles, Tags, Undo2 } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../api";
import ComposeAssistant from "../../components/ComposeAssistant";
import ExposurePanel from "../../components/ExposurePanel";
import Messages from "../../components/Messages";
import RetagPanel from "../../components/RetagPanel";
import { useT } from "../../i18n";
import { retagImage } from "../../imageRef";
import type { UpdateSummary } from "../../types";

// CodeMirror is by far the heaviest dependency in the bundle, so it loads on demand.
const YamlEditor = lazy(() => import("../../components/YamlEditor"));

/**
 * The stack's Compose file: the editor, the AI assistant and Services side panels,
 * and the tag change a container's or the stack's Update opens (`?retag=<image>`).
 * It stays mounted while hidden, so switching tabs keeps unsaved edits.
 */
export default function ComposeTab({
  projectId,
  updates,
  busy,
  onSaved,
  onDeploy,
  onDirtyChange,
}: {
  projectId: string;
  updates: Record<string, UpdateSummary>;
  /** A stack action runs: no deploy from the tag panel meanwhile. */
  busy: boolean;
  /** After a save, so the page picks up the file's new modified time. */
  onSaved: () => void;
  /** Runs `up` once the tag panel's change is saved. */
  onDeploy: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useT();
  const [compose, setCompose] = useState("");
  const [originalCompose, setOriginalCompose] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  // The assistant mounts on first open and then stays hidden, so closing keeps the
  // conversation. One side panel shows at a time.
  const [assistantOpened, setAssistantOpened] = useState(false);
  const [sidePanel, setSidePanel] = useState<"assistant" | "exposure" | null>(null);
  // `?retag=<image>` arrives from an Update: offer the newer tags for that image
  // as a one-click edit of the file.
  const [searchParams, setSearchParams] = useSearchParams();
  const retag = searchParams.get("retag");
  const [retagApplied, setRetagApplied] = useState<string | null>(null);
  const [retagNote, setRetagNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getCompose(projectId)
      .then((file) => {
        if (cancelled) return;
        setCompose(file.content);
        setOriginalCompose(file.content);
      })
      .catch((error: Error) => !cancelled && setLoadError(error.message));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const dirty = compose !== originalCompose;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const save = useCallback(async (): Promise<boolean> => {
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await api.putCompose(projectId, compose);
      setOriginalCompose(compose);
      setSavedAt(t("Saved. Backup: {path}", { path: saved.backup_path }));
      onSaved();
      return true;
    } catch (error) {
      setSaveError((error as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  }, [projectId, compose, t, onSaved]);

  const applyTag = (tag: string): void => {
    if (!retag) return;
    const result = retagImage(compose, retag, tag);
    if (result.count === 0) {
      setRetagNote(
        t('Could not find "image: {image}" in this file. Change the tag by hand below.', {
          image: retag,
        }),
      );
      return;
    }
    setRetagNote(null);
    setCompose(result.content);
    setRetagApplied(tag);
  };

  // `&tag=` comes from the Update dialog, where the tag was already chosen:
  // apply it once the file is loaded, so the page opens on "Save & deploy".
  const presetTag = searchParams.get("tag");
  useEffect(() => {
    if (!retag || !presetTag || !originalCompose || retagApplied) return;
    applyTag(presetTag);
    searchParams.delete("tag");
    setSearchParams(searchParams, { replace: true });
  }, [retag, presetTag, originalCompose]);

  const dismissRetag = (): void => {
    searchParams.delete("retag");
    searchParams.delete("tag");
    setSearchParams(searchParams, { replace: true });
    setRetagApplied(null);
    setRetagNote(null);
  };

  const saveAndDeploy = async (): Promise<void> => {
    if (await save()) {
      // Up without its own question: the panel was the question.
      await onDeploy();
      // Back to the overview in the same URL change that drops the retag.
      searchParams.delete("tab");
      dismissRetag();
    }
  };

  if (loadError) return <Messages error={t("Failed to load: {error}", { error: loadError })} />;

  return (
    <>
      {retag && (
        <RetagPanel
          image={retag}
          update={updates[retag] ?? null}
          applied={retagApplied}
          note={retagNote}
          busy={saving || busy}
          onApply={applyTag}
          onDeploy={saveAndDeploy}
          onDismiss={dismissRetag}
        />
      )}
      <div className={sidePanel ? "editor-with-assistant" : undefined}>
        <Suspense fallback={<div className="empty">{t("Loading editor…")}</div>}>
          <YamlEditor
            value={compose}
            onChange={setCompose}
            onSave={() => {
              if (dirty && !saving) void save();
            }}
          />
        </Suspense>
        {assistantOpened && (
          <div hidden={sidePanel !== "assistant"}>
            <ComposeAssistant
              content={compose}
              onApply={setCompose}
              onClose={() => setSidePanel(null)}
            />
          </div>
        )}
        {sidePanel === "exposure" && (
          <ExposurePanel
            projectId={projectId}
            content={compose}
            onApply={setCompose}
            onClose={() => setSidePanel(null)}
          />
        )}
      </div>
      <div className="button-row">
        <button type="button" onClick={save} disabled={!dirty || saving}>
          <Save size={15} /> {saving ? t("Saving…") : t("Save")}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => setCompose(originalCompose)}
          disabled={!dirty || saving}
        >
          <Undo2 size={15} /> {t("Revert")}
        </button>
        <button
          type="button"
          className="secondary"
          aria-pressed={sidePanel === "assistant"}
          onClick={() => {
            setAssistantOpened(true);
            setSidePanel(sidePanel === "assistant" ? null : "assistant");
          }}
        >
          <Sparkles size={15} /> {t("Ask AI")}
        </button>
        <button
          type="button"
          className="secondary"
          aria-pressed={sidePanel === "exposure"}
          title={t("Host names and auto-update for each service")}
          onClick={() => setSidePanel(sidePanel === "exposure" ? null : "exposure")}
        >
          <Tags size={15} /> {t("Services")}
        </button>
        {savedAt && !dirty && <span className="muted">{savedAt}</span>}
      </div>
      <Messages error={saveError} />
    </>
  );
}
