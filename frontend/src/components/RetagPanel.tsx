import { ArrowUpCircle, Play } from "lucide-react";
import { fillElements, msg, useT } from "../i18n";
import { imageRepo } from "../imageRef";
import type { UpdateSummary } from "../types";
import Messages from "./Messages";

/** Offers the newer tags of an image as a one-click edit of the Compose file. */
export default function RetagPanel({
  image,
  update,
  applied,
  note,
  busy,
  onApply,
  onDeploy,
  onDismiss,
}: {
  image: string;
  update: UpdateSummary | null;
  applied: string | null;
  note: string | null;
  busy: boolean;
  onApply: (tag: string) => void;
  onDeploy: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  // Same-major first: it is the safer upgrade; a new major may need config changes.
  const choices: [string, string][] = [];
  if (update?.newest_same_major_tag)
    choices.push([update.newest_same_major_tag, msg("same major")]);
  if (update?.newest_tag && update.newest_tag !== update.newest_same_major_tag) {
    choices.push([update.newest_tag, msg("newest")]);
  }

  return (
    <div className="output padded">
      {applied ? (
        <div className="button-row">
          <span>
            {t("Image changed to")}{" "}
            <code>
              {imageRepo(image)}:{applied}
            </code>{" "}
            {t("(not saved yet). Review it below, then:")}
          </span>
          <button type="button" disabled={busy} onClick={onDeploy}>
            <Play size={15} /> {t("Save & deploy")}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={onDismiss}>
            {t("Close")}
          </button>
        </div>
      ) : (
        <div className="button-row">
          <span>
            <ArrowUpCircle size={14} />{" "}
            {fillElements(t("Update {image}:"), { image: <code>{image}</code> })}
          </span>
          {choices.length === 0 ? (
            <span className="muted">{t("no newer tag recorded. Run an update check first.")}</span>
          ) : (
            choices.map(([tag, label]) => (
              <button key={tag} type="button" className="small" onClick={() => onApply(tag)}>
                {t("Use {tag}", { tag })} <span className="muted">({t(label)})</span>
              </button>
            ))
          )}
          <button type="button" className="secondary small" onClick={onDismiss}>
            {t("Cancel")}
          </button>
        </div>
      )}
      <Messages error={note} />
    </div>
  );
}
