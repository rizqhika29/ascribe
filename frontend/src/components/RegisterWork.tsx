import { useState } from "react";
import type { Work } from "../lib/types";
import { formatGen, initials, isImageUrl, parseGen, shortAddress } from "../lib/format";
import { Field, Spinner } from "./ui";

export type RegisterInput = {
  title: string;
  mediaUrl: string;
  description: string;
  terms: string;
  allowedUses: string;
  fee: bigint;
  attribution: boolean;
  derivatives: boolean;
};

type Draft = {
  title: string;
  mediaUrl: string;
  description: string;
  terms: string;
  allowedUses: string;
  fee: string;
  attribution: boolean;
  derivatives: boolean;
};

const EMPTY: Draft = {
  title: "",
  mediaUrl: "",
  description: "",
  terms: "",
  allowedUses: "",
  fee: "0.01",
  attribution: true,
  derivatives: false,
};

export function RegisterWork({
  account,
  busy,
  onConnect,
  onSubmit,
}: {
  account: string | null;
  busy: string | null;
  onConnect: () => void;
  onSubmit: (input: RegisterInput) => void;
}) {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [error, setError] = useState("");

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const submit = () => {
    setError("");
    if (!account) {
      setError("Connect a wallet to publish the registry entry.");
      return;
    }
    if (draft.title.trim().length < 2) {
      setError("Give the work a title.");
      return;
    }
    if (!/^https?:\/\//.test(draft.mediaUrl.trim())) {
      setError("The work URL must start with http:// or https://.");
      return;
    }
    if (draft.terms.trim().length < 20) {
      setError("Write the license terms in plain language — at least a sentence.");
      return;
    }
    if (draft.allowedUses.trim().length < 3) {
      setError("List the allowed uses (for example: commercial, editorial, personal).");
      return;
    }
    let fee: bigint;
    try {
      fee = parseGen(draft.fee);
    } catch (parseError) {
      setError((parseError as Error).message);
      return;
    }
    if (fee <= 0n) {
      setError("The fee floor must be greater than zero.");
      return;
    }
    onSubmit({
      title: draft.title.trim(),
      mediaUrl: draft.mediaUrl.trim(),
      description: draft.description.trim(),
      terms: draft.terms.trim(),
      allowedUses: draft.allowedUses.trim(),
      fee,
      attribution: draft.attribution,
      derivatives: draft.derivatives,
    });
  };

  return (
    <section className="wrap register-page">
      <div className="page-head">
        <p className="eyebrow">Publish to the registry</p>
        <h1>Set the terms once.</h1>
        <p className="page-lede">
          Ascribe stores the reference URL, the plain-language license, and the fee floor. Validators read the
          same public record when a licensee asks for permission.
        </p>
      </div>

      <div className="register-grid">
        <div className="form-card">
          <div className="form-section">
            <span className="form-section-label">01 — The work</span>
            <Field label="Title" counter={draft.title.length + "/120"}>
              <input
                value={draft.title}
                maxLength={120}
                onChange={(event) => set("title", event.target.value)}
                placeholder="Neon Garden No. 4"
              />
            </Field>
            <Field label="Public work URL" hint="Direct image or a public page. Validators fetch this.">
              <input
                value={draft.mediaUrl}
                onChange={(event) => set("mediaUrl", event.target.value)}
                placeholder="https://…/neon-garden.png"
              />
            </Field>
            <Field label="Description" counter={draft.description.length + "/800"}>
              <textarea
                rows={3}
                maxLength={800}
                value={draft.description}
                onChange={(event) => set("description", event.target.value)}
                placeholder="What the work is, and what makes it distinctive."
              />
            </Field>
          </div>

          <div className="form-section">
            <span className="form-section-label">02 — The license</span>
            <Field label="License terms" counter={draft.terms.length + "/1200"}>
              <textarea
                rows={5}
                maxLength={1200}
                value={draft.terms}
                onChange={(event) => set("terms", event.target.value)}
                placeholder="Commercial use is licensed for a single campaign. Credit the creator. No derivatives without a separate license."
              />
            </Field>
            <Field label="Allowed uses" counter={draft.allowedUses.length + "/160"} hint="Comma-separated shorthand.">
              <input
                value={draft.allowedUses}
                maxLength={160}
                onChange={(event) => set("allowedUses", event.target.value)}
                placeholder="commercial, editorial, social"
              />
            </Field>
            <Field label="Fee floor (GEN)" hint="Licensees may offer more, never less.">
              <input
                value={draft.fee}
                inputMode="decimal"
                onChange={(event) => set("fee", event.target.value)}
                placeholder="0.05"
              />
            </Field>

            <div className="checks">
              <button
                type="button"
                className={"check" + (draft.attribution ? " is-on" : "")}
                onClick={() => set("attribution", !draft.attribution)}
                aria-pressed={draft.attribution}
              >
                <span className="check-box">{draft.attribution ? "✓" : ""}</span>
                <span>
                  <strong>Require attribution</strong>
                  <small>Refuse uses that strip the creator's credit.</small>
                </span>
              </button>
              <button
                type="button"
                className={"check" + (draft.derivatives ? " is-on" : "")}
                onClick={() => set("derivatives", !draft.derivatives)}
                aria-pressed={draft.derivatives}
              >
                <span className="check-box">{draft.derivatives ? "✓" : ""}</span>
                <span>
                  <strong>Allow derivatives</strong>
                  <small>If off, substantial reuse of the work is refused.</small>
                </span>
              </button>
            </div>
          </div>

          {error ? <p className="form-error">{error}</p> : null}

          {!account ? (
            <div className="connect-gate inline">
              <p>Connect a wallet to sign the registration.</p>
              <button className="btn btn-primary" onClick={onConnect}>
                Connect wallet
              </button>
            </div>
          ) : (
            <button className="btn btn-primary wide" onClick={submit} disabled={!!busy}>
              {busy ? <Spinner size={14} /> : null} Publish work & terms
            </button>
          )}
          <p className="fine-print">
            No file is uploaded. Ascribe stores a reference and your terms; the source stays where it lives.
          </p>
        </div>

        <aside className="preview-card">
          <span className="mono-label">preview · registry entry</span>
          <div className="preview-media">
            {isImageUrl(draft.mediaUrl) ? (
              <img
                src={draft.mediaUrl}
                alt=""
                onError={(event) => {
                  (event.target as HTMLImageElement).style.display = "none";
                }}
              />
            ) : (
              <div className="work-fallback">
                <span>{initials(draft.title || "A")}</span>
              </div>
            )}
          </div>
          <h3>{draft.title || "Untitled work"}</h3>
          <p className="byline">
            by <strong>{account ? shortAddress(account, 5) : "you"}</strong>
          </p>
          <div className="preview-rows">
            <div>
              <span>floor</span>
              <strong>{safeFormat(draft.fee)} GEN</strong>
            </div>
            <div>
              <span>credit</span>
              <strong>{draft.attribution ? "required" : "optional"}</strong>
            </div>
            <div>
              <span>derivatives</span>
              <strong>{draft.derivatives ? "allowed" : "not licensed"}</strong>
            </div>
          </div>
          <p className="preview-terms">{draft.terms || "Your plain-language terms appear here, exactly as validators will read them."}</p>
          <div className="preview-checks">
            <p>What the court reads</p>
            <ul>
              <li>The source at the URL</li>
              <li>These terms and allowed uses</li>
              <li>The licensee's declared use</li>
              <li>Any derivative evidence</li>
            </ul>
          </div>
        </aside>
      </div>
    </section>
  );
}

function safeFormat(input: string): string {
  try {
    return formatGen(parseGen(input));
  } catch {
    return "—";
  }
}
