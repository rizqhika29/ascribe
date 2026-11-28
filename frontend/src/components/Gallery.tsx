import { useMemo, useState } from "react";
import type { Stats, Work } from "../lib/types";
import { formatGen, initials, isImageUrl, shortAddress, toNumber } from "../lib/format";
import { Badge, CopyButton, EmptyState, Spinner } from "./ui";

function WorkCard({ work, onSelect }: { work: Work; onSelect: (work: Work) => void }) {
  const [broken, setBroken] = useState(false);
  const showImage = isImageUrl(work.media_url) && !broken;

  return (
    <button className="work-card" onClick={() => onSelect(work)}>
      <div className="work-media">
        {showImage ? (
          <img
            src={work.media_url}
            alt={work.title}
            loading="lazy"
            onError={() => setBroken(true)}
          />
        ) : (
          <div className="work-fallback">
            <span>{initials(work.title)}</span>
          </div>
        )}
        <div className="work-media-top">
          {work.attribution_required ? <Badge tone="accent">credit required</Badge> : <Badge tone="muted">no credit</Badge>}
          {!work.active ? <Badge tone="muted">paused</Badge> : null}
        </div>
      </div>
      <div className="work-body">
        <div className="work-kicker">
          <span>{work.work_id}</span>
          <span>{formatDateShort(work.created_at)}</span>
        </div>
        <h3>{work.title}</h3>
        <p className="work-creator">by {shortAddress(work.creator, 5)}</p>
        <p className="work-desc">{work.description || "No description supplied."}</p>
        <div className="work-foot">
          <div>
            <span className="mini-label">floor</span>
            <strong>{formatGen(work.min_fee_wei)} GEN</strong>
          </div>
          <div>
            <span className="mini-label">licensed</span>
            <strong>{toNumber(work.licenses_granted)}×</strong>
          </div>
          <span className="card-arrow">→</span>
        </div>
      </div>
    </button>
  );
}

function formatDateShort(value: Work["created_at"]): string {
  const seconds = toNumber(value);
  if (!seconds) return "";
  return new Date(seconds * 1000).toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

export function Gallery({
  works,
  stats,
  loading,
  address,
  account,
  onSelect,
  onRegister,
  onRefresh,
}: {
  works: Work[];
  stats: Stats | null;
  loading: boolean;
  address: string | null;
  account: string | null;
  onSelect: (work: Work) => void;
  onRegister: () => void;
  onRefresh: () => void;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return works;
    return works.filter((work) =>
      [work.title, work.description, work.allowed_uses, work.creator, work.work_id]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  }, [works, query]);

  return (
    <div className="gallery">
      <section className="hero">
        <div className="wrap hero-grid">
          <div className="hero-copy">
            <p className="eyebrow">GenLayer · adjudicated licensing</p>
            <h1>
              License the idea.
              <br />
              <em>Not the lawsuit.</em>
            </h1>
            <p className="hero-lede">
              Ascribe is a licensing court for AI-native creativity. Creators publish terms and a fee floor;
              licensees escrow a fee and state their use. Validators read the work and the evidence, then the
              contract settles — no platform gatekeeper, no takedown roulette.
            </p>
            <div className="hero-actions">
              <button className="btn btn-primary" onClick={onRegister}>
                Register a work
              </button>
              <a className="btn btn-ghost" href="#works">
                Browse the registry
              </a>
            </div>
            {address ? (
              <p className="contract-line">
                <span className="mono-label">contract</span>
                <code>{shortAddress(address, 8)}</code>
                <CopyButton value={address} />
              </p>
            ) : (
              <p className="contract-line warn">No contract configured. Open settings to add one.</p>
            )}
          </div>

          <aside className="ledger">
            <div className="ledger-head">
              <span>Live ledger</span>
              <button className="text-btn" onClick={onRefresh} disabled={loading}>
                {loading ? <Spinner size={12} /> : "refresh"}
              </button>
            </div>
            <div className="ledger-row">
              <span>Works registered</span>
              <strong>{toNumber(stats?.works)}</strong>
            </div>
            <div className="ledger-row">
              <span>Licenses requested</span>
              <strong>{toNumber(stats?.licenses)}</strong>
            </div>
            <div className="ledger-row">
              <span>In escrow</span>
              <strong>{formatGen(stats?.escrowed_wei)} GEN</strong>
            </div>
            <div className="ledger-row">
              <span>Platform fee</span>
              <strong>{stats ? (toNumber(stats.platform_fee_bps) / 100).toFixed(2) + "%" : "—"}</strong>
            </div>
            <div className="ledger-foot">
              <p>
                Fees only move when a verdict is finalized. Refusals return the fee minus the review cost;
                appeals are bonded.
              </p>
            </div>
          </aside>
        </div>
      </section>

      <section className="wrap registry" id="works">
        <div className="registry-head">
          <div>
            <p className="eyebrow">The registry</p>
            <h2>Works with terms attached</h2>
          </div>
          <div className="registry-tools">
            <input
              className="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search title, creator, use…"
              aria-label="Search works"
            />
            <button className="btn btn-outline" onClick={onRegister}>
              + New work
            </button>
          </div>
        </div>

        {loading && works.length === 0 ? (
          <div className="loading-block">
            <Spinner size={22} />
            <span>Reading the registry…</span>
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title={works.length === 0 ? "The registry is empty" : "No works match that search"}
            body={
              works.length === 0
                ? account
                  ? "Register the first work: publish its terms, set a fee floor, and let licensees come to you."
                  : "Register a work to publish its terms. You can connect a wallet when you are ready to sign."
                : "Try a different title, creator address, or allowed use."
            }
            action={
              <button className="btn btn-primary" onClick={onRegister}>
                Register a work
              </button>
            }
          />
        ) : (
          <div className="work-grid">
            {filtered.map((work) => (
              <WorkCard key={work.work_id} work={work} onSelect={onSelect} />
            ))}
          </div>
        )}
      </section>

      <section className="wrap how">
        <div className="how-head">
          <p className="eyebrow">How a license is decided</p>
          <h2>Four steps, one record.</h2>
        </div>
        <div className="how-grid">
          <article>
            <span className="step">01</span>
            <h3>Publish</h3>
            <p>
              A creator stores the work URL, plain-language terms, allowed uses, attribution rule, derivative
              policy, and a minimum fee.
            </p>
          </article>
          <article>
            <span className="step">02</span>
            <h3>Request</h3>
            <p>
              A licensee escrows at least the floor and describes the intended use, optionally linking the
              derivative for inspection.
            </p>
          </article>
          <article>
            <span className="step">03</span>
            <h3>Adjudicate</h3>
            <p>
              Validators independently fetch the work and evidence, score scope, attribution, similarity and
              compliance, then compare verdicts.
            </p>
          </article>
          <article>
            <span className="step">04</span>
            <h3>Settle</h3>
            <p>
              The contract applies the policy, splits the fee, and holds an appeal window before credits become
              withdrawable.
            </p>
          </article>
        </div>
      </section>
    </div>
  );
}
