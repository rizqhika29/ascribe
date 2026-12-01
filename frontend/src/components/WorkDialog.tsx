import { useEffect, useState } from "react";
import type { Config, License, Work } from "../lib/types";
import {
  formatBps,
  formatDate,
  formatGen,
  initials,
  isImageUrl,
  shortAddress,
  toNumber,
  toWei,
} from "../lib/format";
import { Badge, Field, Modal, Spinner } from "./ui";
import { VerdictPanel } from "./VerdictPanel";

export function WorkDialog({
  work,
  license,
  account,
  config,
  busy,
  onClose,
  onConnect,
  onRequest,
  onAdjudicate,
  onAppeal,
  onFinalize,
  onCancel,
  onResolve,
  onReclaim,
  onSubmitEvidence,
  onRefreshLicense,
  onClearLicense,
}: {
  work: Work | null;
  license: License | null;
  account: string | null;
  config: Config | null;
  busy: string | null;
  onClose: () => void;
  onConnect: () => void;
  onRequest: (work: Work, fee: bigint, use: string, derivative: string) => void;
  onAdjudicate: (license: License) => void;
  onAppeal: (license: License, reason: string, evidence: string) => void;
  onFinalize: (license: License) => void;
  onCancel: (license: License) => void;
  onResolve: (license: License) => void;
  onReclaim: (license: License) => void;
  onSubmitEvidence: (license: License, url: string, note: string) => void;
  onRefreshLicense: (id: string) => void;
  onClearLicense: () => void;
}) {
  const [fee, setFee] = useState("");
  const [use, setUse] = useState("");
  const [derivative, setDerivative] = useState("");
  const [broken, setBroken] = useState(false);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    if (!work) return;
    setFee(formatGen(work.min_fee_wei));
    setUse("");
    setDerivative("");
    setBroken(false);
    setFormError("");
  }, [work?.work_id]);

  if (!work) return null;

  const isOwner = !!account && account.toLowerCase() === work.creator.toLowerCase();
  const floor = toWei(work.min_fee_wei);
  const showImage = isImageUrl(work.media_url) && !broken;
  const reviewBps = config ? toNumber(config.review_fee_bps) : 100;

  const submit = () => {
    setFormError("");
    let amount: bigint;
    try {
      amount = parseGenSafe(fee);
    } catch (error) {
      setFormError((error as Error).message);
      return;
    }
    if (amount < floor) {
      setFormError("The fee must be at least the creator's floor of " + formatGen(floor) + " GEN.");
      return;
    }
    if (use.trim().length < 12) {
      setFormError("Describe the intended use in at least a sentence.");
      return;
    }
    onRequest(work, amount, use.trim(), derivative.trim());
  };

  const settled =
    license &&
    (license.status.startsWith("FINAL_") ||
      license.status === "CANCELLED" ||
      license.status === "APPEAL_LAPSED");

  return (
    <Modal open={!!work} onClose={onClose} wide title={work.title}>
      <div className="work-dialog">
        <div className="dialog-left">
          <div className="dialog-media">
            {showImage ? (
              <img src={work.media_url} alt={work.title} onError={() => setBroken(true)} />
            ) : (
              <div className="work-fallback large">
                <span>{initials(work.title)}</span>
              </div>
            )}
          </div>

          <div className="dialog-meta">
            <div className="dialog-kicker">
              <Badge tone="muted">{work.work_id}</Badge>
              {work.active ? <Badge tone="accent">accepting licenses</Badge> : <Badge tone="muted">paused</Badge>}
              {isOwner ? <Badge>your work</Badge> : null}
            </div>
            <h2>{work.title}</h2>
            <p className="byline">
              by <strong>{shortAddress(work.creator, 5)}</strong> · {formatDate(work.created_at)}
            </p>
            <p className="dialog-desc">{work.description || "No description supplied."}</p>

            <dl className="facts">
              <div>
                <dt>Fee floor</dt>
                <dd>{formatGen(work.min_fee_wei)} GEN</dd>
              </div>
              <div>
                <dt>Licenses granted</dt>
                <dd>{toNumber(work.licenses_granted)}</dd>
              </div>
              <div>
                <dt>Creator earnings</dt>
                <dd>{formatGen(work.earnings_wei)} GEN</dd>
              </div>
              <div>
                <dt>Attribution</dt>
                <dd>{work.attribution_required ? "Required" : "Not required"}</dd>
              </div>
            </dl>

            <div className="terms">
              <span className="mono-label">license terms</span>
              <p>{work.license_terms}</p>
              <span className="mono-label">allowed uses</span>
              <p>{work.allowed_uses}</p>
            </div>

            <a className="inline-link" href={work.media_url} target="_blank" rel="noreferrer">
              Open source material ↗
            </a>
          </div>
        </div>

        <div className="dialog-right">
          {license ? (
            <>
              <VerdictPanel
                license={license}
                config={config}
                account={account}
                workCreator={work.creator}
                busy={busy}
                onAdjudicate={onAdjudicate}
                onAppeal={onAppeal}
                onFinalize={onFinalize}
                onCancel={onCancel}
                onResolve={onResolve}
                onReclaim={onReclaim}
                onSubmitEvidence={onSubmitEvidence}
                onRefresh={onRefreshLicense}
              />
              {settled ? (
                <button className="text-btn new-request" onClick={onClearLicense}>
                  + start a new request for this work
                </button>
              ) : null}
            </>
          ) : (
            <div className="request-form">
              <span className="mono-label">request a license</span>
              <h3>State the use. Escrow the fee.</h3>
              <p className="panel-note">
                Your request joins a public record. If the use is refused, the fee returns minus a{" "}
                {formatBps(reviewBps)} review cost; if it is approved, the creator is paid after the appeal
                window.
              </p>

              {!account ? (
                <div className="connect-gate">
                  <p>Connect a wallet to escrow a fee and sign the request.</p>
                  <button className="btn btn-primary" onClick={onConnect}>
                    Connect wallet
                  </button>
                </div>
              ) : (
                <>
                  <Field label="Fee (GEN)" hint={"Floor " + formatGen(work.min_fee_wei) + " GEN"}>
                    <input
                      value={fee}
                      onChange={(event) => setFee(event.target.value)}
                      inputMode="decimal"
                      placeholder="0.05"
                    />
                  </Field>

                  <Field
                    label="Intended use"
                    counter={use.length + "/800"}
                    hint="Be concrete: medium, distribution, audience, and whether the output is commercial."
                  >
                    <textarea
                      rows={5}
                      maxLength={800}
                      value={use}
                      onChange={(event) => setUse(event.target.value)}
                      placeholder="A limited poster series for a three-city tour, credited on every print."
                    />
                  </Field>

                  <Field
                    label="Derivative evidence URL (optional)"
                    hint="A public image or page the validators can fetch. Stronger evidence, faster verdict."
                  >
                    <input
                      value={derivative}
                      onChange={(event) => setDerivative(event.target.value)}
                      placeholder="https://…"
                    />
                  </Field>

                  {formError ? <p className="form-error">{formError}</p> : null}

                  <button className="btn btn-primary wide" onClick={submit} disabled={!!busy || !work.active}>
                    {busy ? <Spinner size={14} /> : null}
                    {work.active ? "Escrow " + (fee || "0") + " GEN & request" : "Work is paused"}
                  </button>

                  <p className="fine-print">
                    {work.attribution_required
                      ? "Credit is required: include the creator's name and a link in the derivative."
                      : "The creator does not require attribution for this work."}{" "}
                    {work.derivatives_allowed
                      ? "Derivatives are allowed within these terms."
                      : "Derivatives are not licensed; substantial reuse will be refused."}
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function parseGenSafe(input: string): bigint {
  const clean = input.trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(clean) || clean === "" || clean === ".") {
    throw new Error("Enter a valid GEN amount");
  }
  const [whole, fraction = ""] = clean.split(".");
  const padded = (fraction + "0".repeat(18)).slice(0, 18);
  return BigInt(whole || "0") * 10n ** 18n + BigInt(padded || "0");
}
