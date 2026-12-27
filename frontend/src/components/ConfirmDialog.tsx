import { AlertTriangle, HelpCircle, type LucideIcon } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { translate, useT } from "../i18n";

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** "danger" for anything that deletes or removes. */
  tone?: "primary" | "danger";
  icon?: LucideIcon;
}

export type Confirm = (options: ConfirmOptions) => Promise<boolean>;

/** A dialog with an optional second way forward, between Cancel and the main button. */
export interface ChoiceOptions extends ConfirmOptions {
  alternativeLabel?: string;
}

/** Resolves to the button pressed; null for Cancel, Escape or the backdrop. */
export type Choose = (options: ChoiceOptions) => Promise<"confirm" | "alternative" | null>;

type Choice = "confirm" | "alternative" | null;

const ConfirmContext = createContext<{ confirm: Confirm; choose: Choose } | null>(null);

/**
 * In-app replacement for `window.confirm`: `await confirm({...})` resolves to
 * true when the user accepts. Built on <dialog>, so focus trapping, Escape and
 * the backdrop come from the browser.
 */
export function useConfirm(): Confirm {
  const context = useContext(ConfirmContext);
  if (!context) throw new Error("useConfirm must be used inside <ConfirmProvider>");
  return context.confirm;
}

/** Like `useConfirm`, with a third button (`alternativeLabel`). */
export function useChoose(): Choose {
  const context = useContext(ConfirmContext);
  if (!context) throw new Error("useChoose must be used inside <ConfirmProvider>");
  return context.choose;
}

interface Pending extends ChoiceOptions {
  resolve: (choice: Choice) => void;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [pending, setPending] = useState<Pending | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const choose = useCallback<Choose>(
    (options) =>
      new Promise<Choice>((resolve) => {
        setPending((previous) => {
          // A second request replaces the first; the first counts as cancelled.
          previous?.resolve(null);
          return { ...options, resolve };
        });
      }),
    [],
  );
  const confirm = useCallback<Confirm>(
    async (options) => (await choose(options)) === "confirm",
    [choose],
  );
  const value = useMemo(() => ({ confirm, choose }), [confirm, choose]);

  useEffect(() => {
    const dialogElement = dialogRef.current;
    if (pending && dialogElement && !dialogElement.open) dialogElement.showModal();
  }, [pending]);

  const settle = useCallback(
    (choice: Choice): void => {
      pending?.resolve(choice);
      setPending(null);
      dialogRef.current?.close();
    },
    [pending],
  );

  const tone = pending?.tone ?? "primary";
  const Icon = pending?.icon ?? (tone === "danger" ? AlertTriangle : HelpCircle);

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      <dialog
        ref={dialogRef}
        className={`confirm-dialog ${tone}`}
        aria-labelledby="confirm-title"
        // Escape fires "cancel"; treat it like the Cancel button.
        onCancel={(event) => {
          event.preventDefault();
          settle(null);
        }}
        // A click on the backdrop lands on the <dialog> element itself.
        onClick={(event) => event.target === event.currentTarget && settle(null)}
      >
        {pending && (
          <div className="confirm-body">
            <div className="confirm-icon">
              <Icon size={22} />
            </div>
            <div className="confirm-content">
              <h3 id="confirm-title">{pending.title}</h3>
              {pending.message && <div className="confirm-message">{pending.message}</div>}
              <div className="confirm-actions">
                {/* Enter should never delete by accident: danger focuses Cancel. */}
                <button
                  type="button"
                  className="secondary"
                  autoFocus={tone === "danger"}
                  onClick={() => settle(null)}
                >
                  {pending.cancelLabel ?? t("Cancel")}
                </button>
                {pending.alternativeLabel && (
                  <button type="button" className="secondary" onClick={() => settle("alternative")}>
                    {pending.alternativeLabel}
                  </button>
                )}
                <button
                  type="button"
                  className={tone === "danger" ? "danger" : undefined}
                  autoFocus={tone !== "danger"}
                  onClick={() => settle("confirm")}
                >
                  {pending.confirmLabel ?? t("Confirm")}
                </button>
              </div>
            </div>
          </div>
        )}
      </dialog>
    </ConfirmContext.Provider>
  );
}

/** Ask for a name (a new stack, a volume). Resolves to null when cancelled. */
export async function askName(
  confirm: Confirm,
  options: {
    title: string;
    message: string;
    confirmLabel: string;
    initial: string;
    /** The field's label; by default the rule for stack names. */
    label?: string;
  },
): Promise<string | null> {
  const choice = { name: options.initial };
  const accepted = await confirm({
    title: options.title,
    message: (
      <>
        <p>{options.message}</p>
        <label className="field">
          {options.label ?? translate("New name (lowercase letters, digits, - and _)")}
          <input
            defaultValue={options.initial}
            autoFocus
            onChange={(event) => {
              choice.name = event.target.value;
            }}
          />
        </label>
      </>
    ),
    confirmLabel: options.confirmLabel,
  });
  const name = choice.name.trim();
  return accepted && name ? name : null;
}
