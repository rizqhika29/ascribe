# Ascribe

**The licensing court for AI-native creativity.**

Ascribe is an intelligent-contract registry where creators publish a work, plain-language license terms, and a fee floor — and anyone can request a license by escrowing a fee. GenLayer validators read the work, the terms, and the requested use, then the contract settles the money by a fixed policy. No platform queue, no takedown roulette, no invoice chase.

```
creator publishes terms ──▶ licensee escrows fee ──▶ validators read & judge ──▶ contract settles
                                                              │
                                                    approve: creator paid
                                                    refuse:  fee returned minus review cost
                                                              │
                                                    appeal window + bond
```

## Why this exists

AI has collapsed the cost of making an image, a song, a font, a voice, a dataset — and the cost of reusing one. The bottleneck is no longer creation; it is **permission**. Today a creator who wants to license work has three bad options: a stock platform that takes a large cut and dictates terms, a lawyer who costs more than the deal, or a public post with no enforcement.

Ascribe makes the license itself the product:

- **Terms are public and machine-readable.** The creator writes them once, in plain language.
- **The fee is escrowed before review.** A request is a real offer, not an email.
- **The decision is adjudicated, not moderated.** Validators fetch the referenced work and evidence, score scope, attribution, similarity, and compliance, and the contract maps those facts to a deterministic outcome.
- **The money moves on settlement.** Approval pays the creator; refusal returns the fee minus a small review cost. Appeals are bonded.

This is a GenLayer-native use case: the hard part is **judgment over unstructured content**, and the valuable part is **settlement that follows judgment**.

![Ascribe landing page](docs/landing.png)

## How a license is decided

1. **Publish.** The creator registers a work with a public URL, a description, plain-language terms, allowed uses, an attribution rule, a derivative policy, and a minimum fee. No file upload — Ascribe stores a reference, not a copy.
2. **Request.** A licensee escrows at least the floor and states the intended use, optionally linking a derivative for inspection. The escrow sits in the contract, not in a wallet.
3. **Adjudicate.** Anyone can trigger review. The contract fetches the work (image or page), the request, and any derivative evidence, then asks an LLM to return a structured verdict against a fixed rubric. Deterministic policy turns that verdict into `approve` or `reject`.
4. **Finalize.** After the appeal window, the settlement is finalized: creator payout, treasury fee, or licensee refund.
5. **Appeal.** Either party can bond an appeal inside the window. Resolution cannot start until that window closes, so an early appellant cannot lock out the other party. A fresh adjudication is compared with the first; the bond goes to the winning side. If the evidence stays unavailable and no new verdict can be reached, a neutral recovery path returns the fee and bond after a seven-day grace period.

### The rubric

The model returns four judgements plus a short reasoning:

| Signal | Meaning |
| --- | --- |
| `within_scope` | Is the declared use inside the allowed uses? |
| `attribution_ok` | If credit is required, does the use provide it? |
| `similarity_bps` | How close is the derivative to the original (0–10000)? |
| `compliance_bps` | Overall compliance with the terms (0–10000). |

The contract **does not trust the model's approve/reject label**. It derives the outcome:

- out of scope → reject
- attribution required and missing → reject
- derivatives not allowed and similarity ≥ 60% → reject
- compliance < 70% → reject
- otherwise → approve

Validator nodes independently fetch the same committed URLs and compare the decision, scope, and attribution exactly, plus similarity/compliance within 1,500 bps. A disagreement escalates through GenLayer's consensus rather than being decided by one model call. Only those consensus-bound fields are financially consequential. The leader's free-text reasoning is stored for audit and display, but it is deliberately **not** fed into the appeal prompt, because it is not consensus-bound.

## Live on Studionet

The contract is deployed and wired into `frontend/.env.local`:

- **Contract:** [`0x427e39e1F9027BaF3202dd9CF65883111d53AdB9`](https://explorer-studio.genlayer.com/address/0x427e39e1F9027BaF3202dd9CF65883111d53AdB9)
- **Deploy transaction:** `0xce6138a34c08f9af54466ce551f82116cb1d3fc063046dbc0371d92b4ab277c1`
- **Network:** GenLayer Studio (chain id 61999)

Reads confirm the deployed config: platform fee 250 bps, review fee 100 bps, appeal bond 2000 bps, appeal window 259200 seconds, and a 604800-second lapsed-appeal recovery grace period.

### Live end-to-end verification

The production registry was left untouched. The same source was deployed to an isolated QA
address and exercised against real Studio validators:

- **QA contract:** `0x7a1ad9111dFD23bBE4315829df34120ab8bd1589`
- **QA deploy tx:** `0x19428fa6563923a12bc71e30d7c13ebc7d09f8c1b950d82aa2150aa18ee01336`
- **Result:** 20/20 scenarios passed; 14/14 adversarial calls finalized on-chain with
  `FINISHED_WITH_ERROR` and unchanged state.
- **Real adjudication:** approved, similarity 10000 bps, compliance 10000 bps
  (`0x6b956ddf9775e980d7c0006b6a070e6f35fc230eca7f7ebaf92e90dccfc4be3d`).
- **Real payout:** `withdraw` emitted a 0.01 GEN external transfer to the buyer
  (`0x03c138412d0db2e36a47dab5bb384accb8a8f1d4dcd2c0fee781396d51debc71`).

Run it with `cd frontend && node scripts/studio-integration.mjs`. Full matrix, hashes, and
the hosted-clock limitation are in [docs/STUDIO_TESTING.md](docs/STUDIO_TESTING.md).

## Contract surface

`contracts/ascribe.py`, GenLayer Intelligent Contract API v0.4.

**Writes**

| Method | Purpose |
| --- | --- |
| `configure(...)` | Owner-only economics: platform fee, review fee, appeal bond, appeal window. Capped on-chain. |
| `register_work(...)` | Publish a work and its terms. |
| `update_work(...)` | Creator edits title, description, terms, uses, floor, policies. |
| `set_work_active(work_id, active)` | Pause or resume new requests. |
| `request_license(work_id, use, derivative_url)` | Payable. Escrows the fee and opens a request. |
| `cancel_license(license_id)` | Licensee cancels before adjudication; escrow credited back. |
| `adjudicate(license_id)` | Permissionless. Runs the validator-reviewed review. |
| `finalize(license_id)` | Permissionless after the appeal window. Moves the money. |
| `appeal(license_id, reason, evidence_url)` | Payable. Exact bond required, inside the window. |
| `resolve_appeal(license_id)` | Permissionless after the appeal window closes. Re-adjudicates and settles the bond. |
| `reclaim_lapsed_appeal(license_id)` | Permissionless after the seven-day grace period. Refunds the fee and bond when no new verdict is reachable. |
| `withdraw()` | Pull-payment withdrawal of accrued credit. |
| `withdraw_treasury(amount)` | Owner withdraws protocol fees. |

**Views**

`get_config`, `get_stats`, `get_work`, `get_works`, `get_license`, `get_licenses`, `get_portfolio`, `get_credit`.

Every record is public: work terms, license status, verdict reasoning, scores, required fixes, appeal history, and fees.

## Economics

Defaults (all configurable by the owner within caps):

| Parameter | Default | Cap |
| --- | --- | --- |
| Platform fee on approved licenses | 2.5% | 15% |
| Review fee on refused licenses | 1% | 10% |
| Appeal bond | 20% of fee | 50% |
| Appeal window | 3 days | min 1 hour |

On **approval**, the creator receives `fee - platform_cut`; the treasury receives `platform_cut`.
On **refusal**, the licensee receives `fee - review_cut`; the treasury receives `review_cut`.
On **appeal**, the bond is returned if the appellant wins, otherwise it goes to the counterparty. The original fee follows the final verdict. If the appeal cannot be resolved before its recovery deadline, the fee and bond are both returned without a new merits decision; the licence simply does not settle.

All payouts are credited to an internal balance and withdrawn with a pull payment, so a failing recipient cannot block settlement.

## Repository layout

```
Ascribe/
├── contracts/ascribe.py        # the intelligent contract
├── tests/direct/               # deterministic direct-mode tests
├── frontend/                   # Vite + React + TypeScript client
├── scripts/                    # deploy helpers
├── docs/ARCHITECTURE.md        # state machine, storage, threat model
├── gltest.config.yaml
└── requirements.txt
```

## Quickstart

### Prerequisites

- Python 3.12+
- Node.js 20+
- GenLayer CLI **0.40.0+** (Consensus v0.6) for deploys
- A funded GenLayer account for the network you deploy to

### Contract

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate
pip install -r requirements.txt
pytest
```

The suite runs in direct mode: deterministic VM, mocked HTTP and LLM responses, no network. It covers escrow, fee floors, cancellation, approval and refusal payouts, policy overrides, appeals, bond rules, access control, the portfolio view, fund-conservation totals, the appeal-window gate, and the lapsed-appeal refund path.

Lint the contract with the GenVM linter shipped with the GenLayer toolchain:

```bash
genvm-lint check contracts/ascribe.py --json
```

The current linter reports E014 for both `@gl.storage.allow` dataclasses. That is a known false positive for the v0.4 storage decorator; schema validation passes with 20 methods (8 view, 12 write, 0 constructor params).

### Deploy

```bash
genlayer network set studionet
genlayer account create --name ascribe     # or: genlayer account import
genlayer estimate-fees --json              # optional quote for the deploy
genlayer deploy --contract contracts/ascribe.py --fees "<quote>"
```

Omitting `--fees` is valid: the CLI falls back to its own estimate for the deploy.

Or use the helper, which quotes fees, deploys, extracts the address, and writes `frontend/.env.local`:

```powershell
# Windows
./scripts/deploy.ps1 -Network studionet
```

```bash
# macOS / Linux
./scripts/deploy.sh studionet
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Open the app, click the gear, and paste the deployed contract address. The address and network are stored in `localStorage`; you can also set them at build time:

```bash
# frontend/.env.local
VITE_ASCRIBE_ADDRESS=0x...
VITE_CHAIN=studionet
```

`VITE_CHAIN` accepts `studionet`, `testnetBradbury`, or `localnet`.

### Networks

| Network | Chain ID | Use |
| --- | --- | --- |
| Studio | 61999 | fastest iteration, resets possible |
| Bradbury testnet | 4221 | public testnet |
| Localnet | — | `genlayer up` + local validators |

Deploy fees are required on Studio. `scripts/deploy.ps1` passes the quoted fee object directly to `genlayer deploy`.

## Frontend

A light editorial interface — paper, ink, one vermilion accent — built around the record rather than a dashboard.

- **Registry** — browse works, filter by title or creator, see live ledger totals.
- **Work dialog** — media, terms, facts, and a license request form with the fee floor enforced client-side.
- **Verdict panel** — status, scores, checks, reasoning, required fixes, appeal form with the exact bond, window-gated finalize/resolve actions, and the lapsed-appeal recovery action.
- **Register** — two-column editor with a live preview of the registry entry.
- **Portfolio** — withdrawable credit, works you created, licenses you are party to, lookup by id.
- **No demo data.** Empty states are real empty states; every number comes from the contract.

![Ascribe license record](docs/license-record.png)

*The license record, shown with sample content to illustrate the design.*

The client reads with a public client and writes through the browser wallet, estimating fees and waiting for finalization. It checks the finalized receipt's execution result and reloads the license before reporting success, so a consensus-finalized revert is not shown as a completed action. Consensus can take a minute; the transaction dock reports each phase.

## Design decisions

- **Reference, not custody.** Ascribe never stores the work. It stores a URL and terms. That keeps the contract cheap and avoids turning the registry into a piracy CDN.
- **Deterministic policy over model opinion.** The LLM produces facts and reasoning; the contract decides. This narrows the blast radius of prompt injection and makes outcomes auditable.
- **Escrow before review.** Adjudication has a cost, so the fee is committed first. Refusal still compensates the review.
- **Bonded appeals with a closing window.** Resolution is blocked until the appeal window closes, so an early appellant cannot lock out the other party. A stalled appeal has a bounded, neutral refund path.
- **Consensus-bound money, display-only prose.** Only validator-checked decision fields can move funds; unvalidated model reasoning is never fed into the appeal.
- **Pull payments.** Credits are withdrawn, never pushed, so settlement cannot be griefed.
- **Capped governance.** The owner can tune economics but cannot exceed hard caps or touch escrow.

## Limitations and next steps

- **Authorship is asserted, not proven.** Registration is a claim; the contract does not verify ownership. A future version can require a signed message or an on-chain provenance link.
- **Evidence is self-declared.** Validators inspect URLs the parties provide. A missing or private URL weakens the verdict.
- **Images, text, and pages.** The contract fetches up to two images and a text rendering. Video and audio need an external transcript/thumbnail step.
- **LLM variance.** The rubric and validator tolerance reduce it, but not to zero; the appeal path is the backstop.
- **Async transfer delivery.** Credits are recorded internally, but the final EOA transfer is an asynchronous GenLayer message. The contract does not yet model a delivery acknowledgement or bounce reversal for a withdrawal, so this remains a platform-level reconciliation limit.
- **Single-owner treasury.** Fine for a testnet; production should move to a multisig or DAO-controlled treasury.
- **Roadmap.** Signed provenance, revenue splits with collaborators, license templates (CC-style presets), a public verdict explorer, and an agent-facing API so autonomous buyers can request licenses directly.

## License

MIT for the code. Work registered through a deployment remains the property of its creator; the license terms stored on-chain govern its use.

---

## Ringkasan (Bahasa Indonesia)

**Ascribe** adalah "pengadilan lisensi" untuk karya kreatif di era AI. Kreator mendaftarkan karya, syarat lisensi dalam bahasa manusia, dan batas harga minimum. Pemohon mengunci biaya (escrow) lalu menjelaskan penggunaan yang diinginkan. Validator GenLayer membaca karya, syarat, dan bukti turunan, menilai cakupan, atribusi, kemiripan, dan kepatuhan — lalu kontrak memutuskan secara deterministik: disetujui (kreator dibayar) atau ditolak (biaya dikembalikan dikurangi biaya review). Ada jendela banding dengan bond; resolusi banding baru dibuka setelah jendela itu tutup, dan ada jalur refund netral jika banding tak kunjung bisa diputus. Semua pembayaran memakai pull-payment.

Yang membedakan: keputusan tidak bergantung pada satu label LLM. Model hanya menghasilkan fakta dan alasan; kebijakan kontrak yang menentukan hasil. Itu membuat hasil bisa diaudit dan mempersempit risiko prompt injection.

Proyek ada di `E:\Project Genlayer\Ascribe`. Kontrak: `contracts/ascribe.py`. Tes: `pytest`. Frontend: `cd frontend && npm run dev`. Deploy: `genlayer deploy --contract contracts/ascribe.py --fees "<quote>"`, lalu tempel alamat kontrak di dialog pengaturan aplikasi.
