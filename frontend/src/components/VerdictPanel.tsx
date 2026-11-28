import { useState } from "react";
import type { Config, License } from "../lib/types";
import {
  countdown,
  formatBps,
  formatGen,
  secondsUntil,
  shortAddress,
  toNumber,
  toWei,
} from "../lib/format";
import { CopyButton, Spinner, StatusChip } from "./ui";

function Bar({ label, value }: { label: string; value: number }) {
  const pct = Math.max(0, Math.min(100, value / 100));
  return (
    <div className="bar">
      <div className="bar-head">
        <span>{label}</span>
        <strong>{formatBps(value)}</strong>
      </div>
      <div className="bar-track">
        <div className="bar-fill" style={{ width: pct + "%" }} />
      </div>
    </div>
  );
}

export function VerdictPanel({
  license,
  config,
  account,
  workCreator,
  busy,
  onAdjudicate,
  onAppeal,
  onFinalize,
  onCancel,
  onResolve,
  onReclaim,
  onRefresh,
}: {
  license: License;
  config: Config | null;
  account: string | null;
  workCreator: string;
  busy: string | null;
  onAdjudicate: (license: License) => void;
  onAppeal: (license: License, reason: string, evidence: string) => void;
  onFinalize: (license: License) => void;
  onCancel: (license: License) => void;
  onResolve: (license: License) => void;
  onReclaim: (license: License) => void;
  onRefresh: (id: string) => void;
}) {
  const [appealOpen, setAppealOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState("");

  const fee = toWei(license.fee_wei);
  const bondBps = config ? toNumber(config.appeal_bond_bps) : 2000;
  const bond = (fee * BigInt(bondBps)) / 10000n;
  const decided = license.status === "APPROVED" || license.status === "REJECTED";
  const remaining = secondsUntil(license.appeal_deadline);
  const canFinalize = decided && remaining <= 0;
  const isLicensee = !!account && account.toLowerCase() === license.licensee.toLowerCase();
  const isCreator = !!account && account.toLowerCase() === workCreator.toLowerCase();
  const canAppeal = isLicensee || isCreator;
  const appealed = license.status === "APPEALED";
  const lapsed = license.status === "APPEAL_LAPSED";
  const approved = license.decision === "approve";
  const bannerTone = lapsed ? "is-lapsed" : approved ? "is-approve" : "is-reject";
  const bannerSeal = lapsed ? "!" : approved ? "✓" : "×";
  const bannerTitle = lapsed ? "Appeal lapsed" : approved ? "Use approved" : "Use refused";
  const bannerBody = lapsed
    ? "No license was settled. The first decision is shown for the record only."
    : approved
      ? "The declared use fits the published terms."
      : "The declared use does not fit the published terms.";
  const fallbackSecs = config ? toNumber(config.appeal_fallback_secs) : 604_800;
  const fallbackRemaining = secondsUntil(toNumber(license.appeal_deadline) + fallbackSecs);

  const adjudicate = () => onAdjudicate(license);
  const finalize = () => onFinalize(license);
  const cancel = () => onCancel(license);
  const resolveAppeal = () => onResolve(license);
  const reclaimAppeal = () => onReclaim(license);

  return (
    <div className="license-panel">
      <div className="license-head">
        <div>
          <span className="mono-label">license record</span>
          <h3>{license.license_id}</h3>
        </div>
        <button className="text-btn" onClick={() => onRefresh(license.license_id)} disabled={!!busy}>
          refresh
        </button>
      </div>

      <StatusChip status={license.status} />

      <dl className="facts">
        <div>
          <dt>Licensee</dt>
          <dd>{shortAddress(license.licensee, 5)}</dd>
        </div>
        <div>
          <dt>Fee escrowed</dt>
          <dd>{formatGen(license.fee_wei)} GEN</dd>
        </div>
        <div>
          <dt>Requested</dt>
          <dd>{new Date(toNumber(license.created_at) * 1000).toLocaleDateString()}</dd>
        </div>
        {license.decided_at ? (
          <div>
            <dt>Decided</dt>
            <dd>{new Date(toNumber(license.decided_at) * 1000).toLocaleDateString()}</dd>
          </div>
        ) : null}
      </dl>

      <div className="use-block">
        <span className="mono-label">declared use</span>
        <p>{license.use_summary}</p>
        {license.derivative_url ? (
          <a className="inline-link" href={license.derivative_url} target="_blank" rel="noreferrer">
            derivative evidence ↗
          </a>
        ) : null}
      </div>

      {license.status === "PENDING" ? (
        <div className="panel-actions">
          <p className="panel-note">
            Anyone may ask the validator set to read the work and the evidence. This changes the record, not the
            escrow — settlement waits for the appeal window.
          </p>
          <div className="action-row">
            <button className="btn btn-primary" onClick={adjudicate} disabled={!!busy}>
              {busy ? <Spinner size={14} /> : null} Request adjudication
            </button>
            {isLicensee ? (
              <button className="btn btn-ghost" onClick={cancel} disabled={!!busy}>
                Cancel & refund
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {license.status === "CANCELLED" ? (
        <p className="panel-note">Cancelled by the licensee. The escrow was credited back for withdrawal.</p>
      ) : null}

      {decided || appealed || lapsed || license.status.startsWith("FINAL_") ? (
        <div className="verdict">
          {lapsed ? (
            <p className="panel-note">
              The appeal lapsed because validators could not reach a new verdict before the recovery deadline.
              No new merits decision was made; the license fee and appeal bond were credited back to their owners.
            </p>
          ) : null}
          <div className={"verdict-banner " + bannerTone}>
            <span className="verdict-seal">{bannerSeal}</span>
            <div>
              <strong>{bannerTitle}</strong>
              <span>{bannerBody}</span>
            </div>
          </div>

          <div className="bars">
            <Bar label="Expression reused" value={toNumber(license.similarity_bps)} />
            <Bar label="License compliance" value={toNumber(license.compliance_bps)} />
          </div>

          <div className="verdict-facts">
            <div className={license.within_scope ? "ok" : "bad"}>
              <span>{license.within_scope ? "✓" : "×"}</span> Within licensed scope
            </div>
            <div className={license.attribution_ok ? "ok" : "bad"}>
              <span>{license.attribution_ok ? "✓" : "×"}</span> Attribution satisfied
            </div>
          </div>

          <blockquote className="reasoning">{license.reasoning || "No reasoning recorded."}</blockquote>

          {license.required_fixes ? (
            <div className="fixes">
              <span className="mono-label">required fixes</span>
              <p>{license.required_fixes}</p>
            </div>
          ) : null}

          {license.appeal_reason ? (
            <div className="appeal-record">
              <span className="mono-label">appeal by {shortAddress(license.appeal_by, 4)}</span>
              <p>{license.appeal_reason}</p>
              {license.appeal_evidence_url ? (
                <a className="inline-link" href={license.appeal_evidence_url} target="_blank" rel="noreferrer">
                  appeal evidence ↗
                </a>
              ) : null}
              <span className="muted-line">
                Bond {formatGen(license.appeal_bond_wei)} GEN · final {license.appeal_decision || "pending"}
              </span>
            </div>
          ) : null}

          {appealed ? (
            <div className="panel-actions">
              <p className="panel-note">
                The appeal is bonded. A fresh validator read can overturn or confirm the first decision; the bond
                goes to the winning side. Resolution cannot start until the appeal window closes
                {remaining > 0 ? ` (in ${countdown(remaining)})` : ""}.
              </p>
              <button className="btn btn-primary" onClick={resolveAppeal} disabled={!!busy || remaining > 0}>
                {busy ? <Spinner size={14} /> : null} Resolve appeal
              </button>
              {remaining <= 0 && fallbackRemaining > 0 ? (
                <p className="panel-note">
                  If the evidence source stays unavailable, a neutral refund opens in{" "}
                  <strong>{countdown(fallbackRemaining)}</strong>.
                </p>
              ) : null}
              {remaining <= 0 && fallbackRemaining <= 0 ? (
                <div className="action-row">
                  <button className="btn btn-outline" onClick={reclaimAppeal} disabled={!!busy}>
                    {busy ? <Spinner size={14} /> : null} Recover lapsed appeal
                  </button>
                  <p className="panel-note">
                    This returns the fee and bond without a new merits decision. Use it only after resolution keeps
                    failing.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {decided ? (
            <div className="panel-actions">
              <div className="window-note">
                {canFinalize ? (
                  <span>Settlement window closed. Finalize to move the credits.</span>
                ) : (
                  <span>
                    Settlement opens in <strong>{countdown(remaining)}</strong>. An appeal can still be filed.
                  </span>
                )}
              </div>
              <div className="action-row">
                <button className="btn btn-primary" onClick={finalize} disabled={!!busy || !canFinalize}>
                  Finalize settlement
                </button>
                <button
                  className="btn btn-outline"
                  onClick={() => setAppealOpen((open) => !open)}
                  disabled={!!busy || remaining <= 0 || !canAppeal}
                >
                  {appealOpen ? "Close appeal form" : canAppeal ? "Appeal the verdict" : "Only parties may appeal"}
                </button>
              </div>

              {appealOpen ? (
                <div className="appeal-form">
                  <p className="panel-note">
                    Appeals are open to the licensee and the creator until the window closes. Post a bond of{" "}
                    <strong>{formatGen(bond)} GEN</strong>; it returns if the decision is overturned, otherwise it
                    pays the other side.
                  </p>
                  <label className="field">
                    <span className="field-label">Grounds</span>
                    <textarea
                      rows={3}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="Name the error or the new evidence."
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">New evidence URL (optional)</span>
                    <input
                      value={evidence}
                      onChange={(event) => setEvidence(event.target.value)}
                      placeholder="https://…"
                    />
                  </label>
                  <button
                    className="btn btn-primary"
                    disabled={!!busy || reason.trim().length < 8}
                    onClick={() => {
                      onAppeal(license, reason.trim(), evidence.trim());
                      setAppealOpen(false);
                      setReason("");
                      setEvidence("");
                    }}
                  >
                    Post {formatGen(bond)} GEN bond & appeal
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {license.status.startsWith("FINAL_") ? (
            <p className="settled">
              Settled on-chain.{" "}
              {license.status === "FINAL_APPROVED"
                ? "Creator credit and platform fee were booked."
                : "The licensee was credited the fee minus the review cost."}{" "}
              Withdraw from the portfolio.
            </p>
          ) : null}
        </div>
      ) : null}

      {license.status === "APPEALED" && license.decision ? (
        <p className="panel-note">
          First decision: <strong>{license.decision}</strong>. A new read is required to close the appeal.
        </p>
      ) : null}

      <div className="license-foot">
        <CopyButton value={license.license_id} label="Copy license id" />
        <span className="muted-line">escrow {formatGen(license.fee_wei)} GEN</span>
      </div>
    </div>
  );
}
