<div align="center">

# Ascribe

**The licensing court for AI-native creativity.**

Creators publish a work, its terms, and a price floor. Buyers escrow a fee.
GenLayer validators read the evidence. The contract settles the money.

[![GenLayer](https://img.shields.io/badge/GenLayer-Intelligent%20Contract-6C5CE7?style=flat-square)](https://genlayer.com)
[![Studio](https://img.shields.io/badge/Studio-chain%2061999-111827?style=flat-square)](https://studio.genlayer.com)
[![Tests](https://img.shields.io/badge/tests-33%20direct-0EA5E9?style=flat-square)](docs/STEWARD_FIX.md)
[![License](https://img.shields.io/badge/license-MIT-16A34A?style=flat-square)](LICENSE)
[![CI](https://github.com/rizqhika29/ascribe/actions/workflows/ci.yml/badge.svg)](https://github.com/rizqhika29/ascribe/actions/workflows/ci.yml)

[GitHub](https://github.com/rizqhika29/ascribe) · [Live contract](https://explorer-studio.genlayer.com/address/0x638e2eB2d86878249c6935F6719Ca22a73B2B029) · [Architecture](docs/ARCHITECTURE.md) · [Test evidence](docs/STUDIO_TESTING.md) · [Steward fix](docs/STEWARD_FIX.md)

</div>

> **A license is a promise with money behind it.** Ascribe makes that promise public,
> adjudicated, and settleable without a platform queue or an invoice chase.

## Why Ascribe

AI collapsed the cost of making an image, a song, a font, a voice, or a dataset — and the
cost of reusing one. The bottleneck is no longer creation. It is **permission**.

Today a creator who wants to license work has three bad options: a stock platform that
takes a large cut and dictates terms, a lawyer who costs more than the deal, or a public
post with no enforcement.

Ascribe makes the license itself the product:

| Principle | What it means in practice |
| --- | --- |
| **Public terms** | The creator writes the license once, in plain language, on-chain. |
| **Money before review** | A request is a real offer: the fee is escrowed in the contract. |
| **Adjudication, not moderation** | Validators inspect the work and the requested use; a fixed policy maps facts to a verdict. |
| **Settlement follows judgment** | Approval pays the creator. Refusal refunds the buyer, minus the review cost. |
| **Bonded appeals** | Either party can challenge a verdict by posting a bond inside the window. |
| **Frozen at funding** | A request snapshots its terms, restrictions and fee settings; later edits apply only to new requests. |
| **Two-party record** | Both sides can add evidence while an appeal is open, and a late appeal still guarantees the responder a full response day. |

## The flow

```mermaid
flowchart LR
    A["Creator publishes work + terms"] --> B["Buyer escrows fee"]
    B --> C{"Validators read work, terms, evidence"}
    C -->|approve| D["Creator paid"]
    C -->|reject| E["Buyer refunded minus review fee"]
    D --> F["Appeal window"]
    E --> F
    F -->|bond + appeal| C
```

1. **Publish.** Register a public URL, a description, plain-language terms, allowed uses,
   an attribution rule, a derivative policy, and a minimum fee. Ascribe stores a reference,
   not a copy of the work.
2. **Request.** The buyer escrows at least the floor and states the intended use. They can
   link a derivative for inspection. The money sits in the contract, not in a wallet.
3. **Adjudicate.** Anyone can trigger review. The contract fetches the work, the request,
   and any derivative evidence, then asks validators for a structured verdict against the
   terms frozen at request time.
4. **Finalize.** Once the appeal window closes, the settlement moves: creator payout,
   treasury fee, or buyer refund — using the fee settings frozen at request time.
5. **Appeal.** Either party can post the exact bond inside the window; both parties can add
   evidence until resolution. Resolution waits until the window closes and at least 24 hours
   after the appeal is filed, so neither an early nor a last-minute appellant can lock out
   the responder.

### The rubric

Validators return four judgements plus a short reasoning:

| Signal | Meaning |
| --- | --- |
| `within_scope` | Is the declared use inside the allowed uses? |
| `attribution_ok` | If credit is required, does the use provide it? |
| `similarity_bps` | How close is the derivative to the original, in basis points? |
| `compliance_bps` | Overall compliance with the terms, in basis points. |

The contract **does not trust the model's approve/reject label**. It derives the outcome:

```text
out of scope                              -> reject
attribution required and missing         -> reject
derivatives not allowed and similarity >= 60% -> reject
compliance < 70%                         -> reject
otherwise                                -> approve
```

Validator nodes fetch the same committed URLs and compare `decision`, `within_scope`, and
`attribution_ok` exactly, plus the two scores within 1,500 bps. A disagreement goes through
GenLayer consensus instead of being decided by one model call. Free-text reasoning is stored
for audit, but it is deliberately excluded from the appeal prompt because it is not
consensus-bound.

## Live on GenLayer Studio

The address below is the **latest deployed build exercised by the live steward tests**. It is
deliberately not empty: the registry holds the test works and licenses cited below.

| | |
| --- | --- |
| **Network** | GenLayer Studio, chain id `61999` |
| **Contract (latest tested)** | [`0x638e2eB2d86878249c6935F6719Ca22a73B2B029`](https://explorer-studio.genlayer.com/address/0x638e2eB2d86878249c6935F6719Ca22a73B2B029) |
| **Deploy tx** | `0xc59edd65d36f82543fc6b7a85d87756fe0c3d089dd82173416b7cb2d3eecf5d3` |
| **Source SHA-256** | `e9ee0683d722f349162bad144d3db8e0afee0364bdda3ce2934fa3476f2aedf8` |
| **Economics** | 250 bps platform · 100 bps review · 2000 bps appeal bond · 3-day window |
| **Frontend default** | hardcoded fallback in `frontend/src/App.tsx`; also set in `frontend/.env.production` |
| **Registry** | live test data: `work_2`, `lic_3`, and the two-party evidence record |

The frontend uses this address even if a host forgets to inject
`VITE_ASCRIBE_ADDRESS`. A Vercel dashboard variable still takes precedence, so remove any
stale value there before redeploying.

<details>
<summary><strong>Live results on this contract</strong></summary>

| | |
| --- | --- |
| Result | 20/20 scenarios passed; 14/14 adversarial calls finalized on-chain with `FINISHED_WITH_ERROR` |
| Real adjudication | approved · similarity 10000 bps · compliance 10000 bps |
| Two-party evidence | creator and licensee both submitted live; both slots populated |
| Frozen snapshot | work edit bumped `work_1` to v2 and changed terms/floor; `lic_1` stayed on v1 terms, v1 floor and the same fingerprint |
| Real-wallet steward run | `work_2` → `lic_3`: v2 edit left snapshot at v1; 0.002 GEN appeal, both evidence slots, early resolve reverted |
| Evidence | [`docs/STUDIO_TESTING.md`](docs/STUDIO_TESTING.md) |

</details>

<details>
<summary><strong>Clean production deployment (not the frontend default)</strong></summary>

| | |
| --- | --- |
| Production contract | `0x2E9B9e9a15dC5e9D5a2849B9BE4a43CC9fd4da2E` |
| Production deploy tx | `0xa72403badc229a92d2086fbb6f9d95d8e6f63d5642ad6ffc7615058c38992d1f` |
| Registry | intentionally empty |

The clean production address shares the same source bytes as the tested deployment. It remains
available for a production launch without test fixtures; it is not the default while this build
points at the verified test instance.

</details>

> [!IMPORTANT]
> Both addresses run identical contract code. `0x638e…` carries the live test fixtures and is
> the current frontend default; `0x2E9B…` is the clean production deployment.

## Contract surface

<details>
<summary><strong>14 writes · 8 views</strong></summary>

### Writes

| Method | Purpose |
| --- | --- |
| `configure(...)` | Owner-only economics, capped on-chain. |
| `register_work(...)` | Publish a work and its license terms. |
| `update_work(...)` | Creator edits title, description, terms, uses, floor, and policies. |
| `set_work_active(work_id, active)` | Pause or resume new requests. |
| `request_license(work_id, use, derivative_url)` | Payable. Escrows the fee and opens a request. |
| `cancel_license(license_id)` | Licensee cancels before adjudication; escrow is credited back. |
| `adjudicate(license_id)` | Permissionless. Runs the validator-reviewed review. |
| `finalize(license_id)` | Permissionless after the appeal window. Moves the money. |
| `appeal(license_id, reason, evidence_url)` | Payable. Exact bond from the request snapshot, inside the window. |
| `submit_appeal_evidence(license_id, url, note)` | Either party adds or replaces its evidence while the appeal is open. |
| `resolve_appeal(license_id)` | Permissionless after the window and responder day. Re-adjudicates both evidence slots and settles the bond. |
| `reclaim_lapsed_appeal(license_id)` | Permissionless after the seven-day grace period. Refunds fee and bond when no verdict is reachable. |
| `withdraw()` | Pull-payment withdrawal of accrued credit. |
| `withdraw_treasury(amount)` | Owner withdraws protocol fees. |

### Views

`get_config`, `get_stats`, `get_work`, `get_works`, `get_license`, `get_licenses`,
`get_portfolio`, and `get_credit`.

Every record is public: work terms, license status, verdict reasoning, scores, required
fixes, appeal history, and fees.

</details>

## Economics

| Parameter | Default | Cap |
| --- | ---: | ---: |
| Platform fee on approved licenses | 2.5% | 15% |
| Review fee on refused licenses | 1% | 10% |
| Appeal bond | 20% of fee | 50% |
| Appeal window | 3 days | minimum 1 hour |

- **Approval:** creator receives `fee - platform_cut`; treasury receives `platform_cut`.
- **Refusal:** buyer receives `fee - review_cut`; treasury receives `review_cut`.
- **Appeal:** the bond goes to the winning side, and the original fee follows the final verdict.
- **Lapsed appeal:** after the grace period, fee and bond return without a new merits decision.

All payouts are internal credits, withdrawn with a pull payment. A failing recipient cannot
block settlement.

## Frontend

A light editorial interface — paper, ink, one vermilion accent — built around the record
rather than a dashboard.

- **Registry** — browse works, filter by title or creator, see live ledger totals.
- **Work dialog** — media, terms, facts, and a license request form that enforces the floor.
- **Verdict panel** — scores, checks, reasoning, appeal form, two-party evidence form,
  window-gated actions, and the lapsed-appeal recovery action.
- **Register** — two-column editor with a live preview of the registry entry.
- **Portfolio** — withdrawable credit, created works, party licenses, and lookup by id.
- **No demo data** — empty states are real empty states; every number comes from the contract.

The client reads through a public client and writes through the browser wallet. It estimates
fees, waits for finalization, checks the finalized receipt's execution result, and reloads the
license before reporting success. Consensus can take a minute; the transaction dock reports
each phase.

## Quickstart

Run these commands from the repository root.

### 1 · Contract and tests

```bash
python -m venv .venv
source .venv/bin/activate       # Windows: .venv\Scripts\activate
pip install -r requirements.txt
pytest
```

The direct suite is deterministic: local VM, mocked HTTP and LLM responses, no network.

### 2 · Frontend

```bash
cd frontend
npm install
npm run dev
```

Open the app, click the gear, and paste a deployed contract address. The address and chain
are stored in `localStorage`; they can also be set at build time:

```bash
# frontend/.env.local
VITE_ASCRIBE_ADDRESS=0x...
VITE_CHAIN=studionet
```

`VITE_CHAIN` accepts `studionet`, `testnetBradbury`, or `localnet`.

### 3 · Deploy

```bash
genlayer network set studionet
genlayer estimate-fees --json              # optional quote
genlayer deploy --contract contracts/ascribe.py --fees "<quote>"
```

Omitting `--fees` is valid; the CLI falls back to its own estimate. The helper scripts quote
fees, deploy, extract the address, and write `frontend/.env.local`:

```powershell
./scripts/deploy.ps1 -Network studionet
```

```bash
./scripts/deploy.sh studionet
```

### 4 · Networks

| Network | Chain ID | Use |
| --- | ---: | --- |
| Studio | 61999 | fastest iteration, resets possible |
| Bradbury testnet | 4221 | public testnet |
| Localnet | — | `genlayer up` plus local validators |

## Deploy on Vercel

The frontend is a self-contained Vite app with its own `vercel.json`.

1. Import the repository at [vercel.com/new](https://vercel.com/new).
2. Set **Root Directory** to `frontend`.
3. Keep the **Vite** framework preset. Install, build, and output paths come from
   `frontend/vercel.json`.
4. Clear any project-level **Install Command** or **Build Command** overrides.
5. Deploy.

Production defaults are committed in `frontend/.env.production`:

```bash
VITE_ASCRIBE_ADDRESS=0x638e2eB2d86878249c6935F6719Ca22a73B2B029
VITE_CHAIN=studionet
```

To point a preview or a different production deployment at another contract, set these in
**Project Settings → Environment Variables**; Vercel values override the committed defaults.
`frontend/.env.local` is for local development only and is never uploaded.

```bash
npm install -g vercel
vercel          # preview
vercel --prod   # production
```

## Testing

| Suite | What it proves | Result |
| --- | --- | ---: |
| Direct-mode | Escrow, payouts, policy overrides, request snapshots, two-party evidence, access control, time gates, lapsed refund | **33/33** |
| Hosted Studio | Real deployment, validator adjudication, appeal, cancellation, native withdrawal | **20/20** |
| Adversarial | Unauthorized calls, wrong bond, duplicate appeal, early finalize/resolve/reclaim | **14/14 on-chain reverts** |

The hosted run uses real Studio validators and a public image. Adversarial calls are broadcast
with an explicit gas limit, so they finalize as `FINISHED_WITH_ERROR` instead of being stopped
only by preflight simulation. Full matrix and transaction hashes live in
[`docs/STUDIO_TESTING.md`](docs/STUDIO_TESTING.md).

Hosted Studio cannot fast-forward time. The successful `finalize`, `resolve_appeal`, and
`reclaim_lapsed_appeal` branches are covered by direct-mode time travel; the hosted suite
proves their early-call guards on-chain.

The GenVM linter reports E014 on both `@gl.storage.allow` dataclasses. This is a known false
positive for the v0.4 storage decorator; schema validation and the direct suite pass.

## Design decisions

- **Reference, not custody.** Ascribe stores a URL and terms, never the work itself. The
  contract stays cheap and avoids becoming a piracy CDN.
- **Deterministic policy over model opinion.** The model produces facts and reasoning; the
  contract decides. This narrows prompt-injection blast radius and keeps outcomes auditable.
- **Escrow before review.** Adjudication has a cost, so the fee is committed first. Refusal
  still compensates the review.
- **Bonded appeals with a closing window.** Resolution waits for the window and a full day
  after filing, so neither an early nor a last-minute appellant can lock out the other party.
  A stalled appeal has a bounded, neutral refund.
- **Consensus-bound money, display-only prose.** Only validator-checked fields move funds;
  unvalidated reasoning never enters the appeal prompt.
- **Pull payments.** Credits are withdrawn, never pushed, so settlement cannot be griefed.
- **Capped governance.** The owner can tune economics but cannot exceed hard caps or touch escrow.

## Limitations

- **Authorship is asserted, not proven.** Registration is a claim; a future version can require
  a signed message or an on-chain provenance link.
- **Evidence is self-declared.** Validators inspect URLs the parties provide. Missing or private
  evidence weakens the verdict.
- **Images, text, and pages.** The contract fetches up to four images (work, derivative, and
  one per appeal party) plus text renderings. Video and audio need an external transcript or
  thumbnail step.
- **LLM variance.** The rubric and validator tolerance reduce it, not to zero; appeal is the
  backstop.
- **Asynchronous transfer delivery.** Credits are internal, but the final EOA transfer is an
  async GenLayer message. Delivery acknowledgement and bounce reversal are not modeled yet.
- **Single-owner treasury.** Suitable for a testnet; production should use a multisig or DAO.

## Roadmap

Signed provenance · collaborator revenue splits · CC-style license templates · a public
verdict explorer · an agent-facing API for autonomous licensing.

## License

MIT for the code. Work registered through a deployment remains the property of its creator;
the license terms stored on-chain govern its use.

---

## Ringkasan (Bahasa Indonesia)

**Ascribe** adalah pengadilan lisensi untuk karya kreatif di era AI. Kreator mendaftarkan
karya, syarat lisensi dalam bahasa manusia, dan batas harga minimum. Pemohon mengunci biaya
(escrow), lalu menjelaskan penggunaan yang diinginkan. Validator GenLayer membaca karya,
syarat, dan bukti turunan; menilai cakupan, atribusi, kemiripan, dan kepatuhan; lalu kontrak
memutuskan secara deterministik.

Keputusan tidak bergantung pada satu label LLM. Model hanya menghasilkan fakta dan alasan;
kebijakan kontrak yang menentukan hasil. Ini membuat hasil bisa diaudit dan mempersempit risiko
prompt injection. Pembayaran memakai pull-payment, dan banding memakai bond dengan jendela
waktu yang jelas serta jalur refund netral bila banding tidak bisa diputus.

Kontrak: `contracts/ascribe.py`. Tes: `pytest` dan `npm run test:studio` dari `frontend`.
Frontend: `cd frontend && npm run dev`. Deploy: `genlayer deploy --contract contracts/ascribe.py`,
lalu tempel alamat kontrak di dialog pengaturan aplikasi.
