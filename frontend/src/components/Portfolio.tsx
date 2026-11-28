import { useState } from "react";
import type { License, Portfolio as PortfolioData } from "../lib/types";
import { formatDate, formatGen, shortAddress, toNumber, toWei } from "../lib/format";
import { EmptyState, Spinner, StatusChip } from "./ui";

export function Portfolio({
  portfolio,
  account,
  busy,
  onConnect,
  onRegister,
  onWithdraw,
  onOpenLicense,
  onToggleWork,
  onLookup,
  onDisconnect,
}: {
  portfolio: PortfolioData | null;
  account: string | null;
  busy: string | null;
  onConnect: () => void;
  onRegister: () => void;
  onWithdraw: () => void;
  onOpenLicense: (license: License) => void;
  onToggleWork: (workId: string, active: boolean) => void;
  onLookup: (licenseId: string) => void;
  onDisconnect: () => void;
}) {
  const [lookup, setLookup] = useState("");

  if (!account) {
    return (
      <section className="wrap portfolio-page">
        <div className="page-head">
          <p className="eyebrow">Portfolio</p>
          <h1>Your side of the record.</h1>
        </div>
        <EmptyState
          title="Connect to see your licenses"
          body="Ascribe reads the registry for your address: works you created, licenses you requested, and credit waiting to be withdrawn."
          action={
            <button className="btn btn-primary" onClick={onConnect}>
              Connect wallet
            </button>
          }
        />
      </section>
    );
  }

  const credit = toWei(portfolio?.credit_wei);
  const works = portfolio?.works ?? [];
  const licenses = portfolio?.licenses ?? [];

  return (
    <section className="wrap portfolio-page">
      <div className="page-head split">
        <div>
          <p className="eyebrow">Portfolio · {shortAddress(account, 6)}</p>
          <h1>Your side of the record.</h1>
        </div>
        <button className="btn btn-outline" onClick={onRegister}>
          + Register a work
        </button>
      </div>

      <div className="balance-card">
        <div>
          <span className="mono-label">withdrawable credit</span>
          <strong className="balance">{formatGen(credit)} GEN</strong>
          <p>Earned royalties and refunds collect here. Withdraw sends GEN to your wallet.</p>
          <button className="text-btn balance-disconnect" onClick={onDisconnect}>
            Disconnect wallet
          </button>
        </div>
        <button className="btn btn-primary" onClick={onWithdraw} disabled={!!busy || credit === 0n}>
          {busy ? <Spinner size={14} /> : null} Withdraw
        </button>
      </div>

      <div className="portfolio-block">
        <div className="block-head">
          <h2>Works you created</h2>
          <span className="count">{works.length}</span>
        </div>
        {works.length === 0 ? (
          <p className="muted-line">No works yet. Publish a work and its terms to start licensing.</p>
        ) : (
          <div className="rows">
            {works.map((work) => (
              <div className="row work-row" key={work.work_id}>
                <div className="row-main">
                  <span className="mono-label">{work.work_id}</span>
                  <strong>{work.title}</strong>
                  <span className="muted-line">
                    {formatGen(work.min_fee_wei)} GEN floor · {toNumber(work.licenses_granted)} licensed ·{" "}
                    {formatGen(work.earnings_wei)} GEN earned
                  </span>
                </div>
                <div className="row-actions">
                  <button
                    className={"btn btn-small " + (work.active ? "btn-ghost" : "btn-outline")}
                    onClick={() => onToggleWork(work.work_id, !work.active)}
                    disabled={!!busy}
                  >
                    {work.active ? "Pause" : "Resume"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="portfolio-block">
        <div className="block-head">
          <h2>Licenses</h2>
          <span className="count">{licenses.length}</span>
        </div>
        {licenses.length === 0 ? (
          <p className="muted-line">
            No licenses yet. Open a work in the registry and request one; it will appear here with its verdict.
          </p>
        ) : (
          <div className="rows">
            {licenses.map((license) => (
              <button className="row license-row" key={license.license_id} onClick={() => onOpenLicense(license)}>
                <div className="row-main">
                  <span className="mono-label">
                    {license.license_id} · {license.work_id}
                  </span>
                  <strong>{license.use_summary}</strong>
                  <span className="muted-line">
                    {formatGen(license.fee_wei)} GEN · {formatDate(license.created_at)} ·{" "}
                    {license.licensee.toLowerCase() === account.toLowerCase() ? "you are licensee" : "you are creator"}
                  </span>
                </div>
                <StatusChip status={license.status} />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="portfolio-block lookup-block">
        <div className="block-head">
          <h2>Open a license by id</h2>
        </div>
        <p className="muted-line">Have a license id from a counterparty? Pull the record directly.</p>
        <div className="lookup">
          <input
            value={lookup}
            onChange={(event) => setLookup(event.target.value)}
            placeholder="lic_12"
            aria-label="License id"
          />
          <button
            className="btn btn-outline"
            onClick={() => onLookup(lookup.trim())}
            disabled={!!busy || lookup.trim().length === 0}
          >
            Open record
          </button>
        </div>
      </div>
    </section>
  );
}
