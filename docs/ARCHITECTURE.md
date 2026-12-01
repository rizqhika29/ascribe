# Ascribe — architecture

This document describes how the contract is put together, where determinism ends, how money moves, and what the current design deliberately does not do.

## 1. Design goals

1. **License without a platform.** A creator publishes terms and a floor; a licensee escrows a fee; the outcome is adjudicated by GenLayer consensus.
2. **Judgment over evidence, settlement by code.** An LLM reads the work and the request. A deterministic policy maps its findings to money.
3. **No custody of the work.** Only a public reference, the terms, and the request are stored.
4. **Recoverable failures.** Network and LLM failures abort the transaction without corrupting state, leaving a permissionless retry path. A stalled appeal has a bounded, neutral refund fallback.
5. **Auditability.** Every verdict keeps its reasoning, scores, required fixes, and appeal history on-chain.

Non-goals: proving authorship, hosting media, handling video/audio directly, or acting as a general-purpose dispute court.

## 2. Actors

| Actor | Capabilities |
| --- | --- |
| **Creator** | Register/update a work, pause it, request licenses, appeal, add appeal evidence, withdraw credit. |
| **Licensee** | Request a license with escrow, cancel before adjudication, appeal, add appeal evidence, withdraw credit. |
| **Anyone** | Trigger `adjudicate`, `finalize`, `resolve_appeal` after its window, and `reclaim_lapsed_appeal` after the grace period; read every record. |
| **Owner** | Tune economics within hard caps, withdraw protocol fees. Cannot move escrow or edit works. |

## 3. State machine

```
request_license (fee escrowed)
  └─> PENDING
        ├─ cancel_license (licensee) ─> CANCELLED
        └─ adjudicate ─> APPROVED / REJECTED
                            ├─ finalize (after window) ─> FINAL_APPROVED / FINAL_REJECTED
                            └─ appeal (bond, inside window) ─> APPEALED
                                                                  ├─ resolve_appeal (after window) ─> FINAL_APPROVED / FINAL_REJECTED
                                                                  └─ reclaim_lapsed_appeal (after grace) ─> APPEAL_LAPSED
```

- `PENDING` — fee held in escrow; no decision yet.
- `APPROVED` / `REJECTED` — decision recorded, appeal window open, money still in escrow.
- `APPEALED` — a party posted the exact bond from the request snapshot. Both parties may add or replace their own evidence. `resolve_appeal` is blocked until the original appeal window closes **and** at least 24 hours after the appeal was filed, so neither an early nor a last-minute appeal can foreclose the responder's chance to answer.
- `FINAL_*` — settled; credit is withdrawable.
- `APPEAL_LAPSED` — no new verdict was reachable before the recovery deadline; fee and bond were returned without a merits decision.
- `CANCELLED` — licensee withdrew before adjudication; full fee credited back.

Only one decision path is possible from each state, and every transition is guarded. A failed consensus call reverts the transaction, so the record stays in its pre-call state and can be retried. If retrying an appeal is no longer productive, the lapsed-appeal path prevents permanent escrow.

## 4. Data model

`Work`
: `work_id`, `creator`, `title`, `media_url`, `description`, `license_terms`, `allowed_uses`, `min_fee`, `attribution_required`, `derivatives_allowed`, `active`, `created_at`, `licenses_granted`, `earnings`, and `version` (incremented on every terms edit).

`License`
: `license_id`, `work_id`, `licensee`, request inputs (`use_summary`, `derivative_url`, `fee`), status, verdict fields, timestamps, and the full appeal record. It also stores the immutable request snapshot: `creator`, `work_*` terms/restrictions, `work_version`, `config_version`, `platform_fee_bps`, `review_fee_bps`, `appeal_bond_bps`, `appeal_window_secs`, `snapshot_fingerprint`, plus `creator_evidence_*` and `licensee_evidence_*` slots.

Storage uses `@gl.storage.allow` dataclasses, `TreeMap` for id lookups, and `DynArray` for insertion order. Global counters drive ids (`work_N`, `lic_N`). Escrow is tracked in a single `escrowed` accumulator that must always cover outstanding fees and bonds.

## 5. Adjudication boundary

The nondeterministic block is confined to `_judge`'s nested `leader_fn`, which keeps the linter's reachability rule (E010) satisfied:

```
adjudicate / resolve_appeal
        │
        ▼
   _judge(license, is_appeal)
        │
        ├── deterministic: build prompt from the request snapshot
        │
        └── gl.vm.run_nondet(leader_fn, validator_fn)
                │
                ├── leader_fn
                │     ├── gl.nondet.web.get(image) or gl.nondet.web.render(page)
                │     ├── gl.nondet.exec_prompt(prompt, json, images)
                │     └── _normalize_verdict(...)   ← deterministic policy
                │
                └── validator_fn
                      ├── re-run leader_fn
                      └── compare decision / scope / attribution
                          and scores within 1,500 bps
```

**Why fetch inside `leader_fn`:** GenLayer's linter rejects nondeterministic calls that are not lexically reachable from the `run_nondet` closure. Both `fetch_image` and `fetch_text` are nested there.

**Why normalize twice:** the leader applies the policy before returning; the validator re-runs the same policy and compares the normalized result. The model's raw `decision` field is ignored entirely.

The validator binds the decision, scope, and attribution exactly, and the scores within 1,500 bps. The free-text `reasoning` and `required_fixes` are audit/display fields, not consensus-bound. For that reason the appeal prompt includes the first **decision** (which is bound) but never the first reasoning: unvalidated text must not steer a later, financially consequential read. Each validator independently fetches the committed URLs; URLs are not handed to the model as unverified claims. On appeal, the prompt includes both parties' URLs and notes; a note-only submission is valid. The image budget is four: work, derivative, creator evidence, licensee evidence. Filing an appeal extends only the resolution gate to `max(original deadline, appeal time + 24 hours)`; the filing window itself still closes at the original deadline.

## 6. Deterministic policy

`_normalize_verdict` clamps scores to 0–10,000, coerces booleans, and then applies:

| Condition | Outcome |
| --- | --- |
| `not within_scope` | reject |
| attribution required and `not attribution_ok` | reject |
| derivatives disallowed and a derivative exists and similarity ≥ 6,000 | reject |
| compliance < 7,000 | reject |
| compliance < 6,500 | reject (redundant guard for malformed scores) |
| otherwise | approve |

The approve/reject label from the model is **not** consulted. That keeps a prompt-injected page from directly flipping the payout; it can only move the facts, which validators cross-check and which the appeal path can revisit.

## 7. Money flow

Escrow enters only through `request_license` (fee) and `appeal` (bond). It leaves only through `_settle`.

| Event | Creator | Licensee | Treasury | Escrow |
| --- | --- | --- | --- | --- |
| Request | — | −fee | — | +fee |
| Cancel | — | +fee | — | −fee |
| Approve | +fee − platform cut | — | +platform cut | −fee |
| Refuse | — | +fee − review cut | +review cut | −fee |
| Appeal won by appellant | — | — | — | bond returned to appellant |
| Appeal lost | — | — | — | bond to counterparty |
| Appeal lapsed | — | +fee | — | bond to appellant; fee + bond removed |
| Final settlement | as verdict | as verdict | fee cut | fee + bond removed |

Cuts use basis points over `BPS = 10_000`. `platform_fee_bps`, `review_fee_bps`, `appeal_bond_bps`, and `appeal_window_secs` are owner-configurable within caps enforced in `configure`: platform ≤ 1,500, review ≤ 1,000, bond ≤ 5,000, window ≥ 3,600 seconds. A request snapshots all four at funding time; `configure` therefore changes only future requests, never the ruling, bond, window, or settlement of an existing one. The 24-hour response period is a code constant, not an owner setting.

Payouts are **pull payments**: `_credit` increments `credits[address]`; `withdraw` zeroes the balance before emitting the transfer. This avoids reentrancy and lets a hostile recipient fail without blocking settlement.

## 8. Access control

- `register_work` / `update_work` / `set_work_active` — creator only.
- `cancel_license` — licensee only, `PENDING` only.
- `appeal` — licensee or the request's snapshotted creator only, inside the window, exact snapshot bond.
- `submit_appeal_evidence` — either party only, `APPEALED` only, URL and/or note required.
- `configure` / `withdraw_treasury` — owner only.
- `adjudicate`, `finalize`, `resolve_appeal` after the appeal window plus the response day, `reclaim_lapsed_appeal` after the grace period, and `withdraw` — permissionless (with state guards).

The owner cannot edit works, cancel licenses, move escrow, or force a verdict.

## 9. Failure handling

| Failure | Behaviour |
| --- | --- |
| Work URL 5xx | `[TRANSIENT]` user error; retry later. |
| Work URL 4xx / empty / oversized | `[EXTERNAL]` user error; settlement does not proceed. |
| LLM error | `[LLM_ERROR]`; the leader error is propagated through consensus. |
| Validator disagreement | GenLayer consensus escalates; the transaction only writes on agreement. |
| Reverted transaction | State is unchanged; the same permissionless call can be retried. |
| Appeal stays inconclusive | After the appeal window plus a seven-day grace period, `reclaim_lapsed_appeal` returns the fee and bond without a new verdict. |
| Frontend receipt finalized with an error | The client checks `txExecutionResultName`, throws, and does not report the action as successful. |
| EOA transfer delivery | Withdrawal emits an asynchronous transfer. A live Studio run confirmed the receipt carries the expected external message and amount; the contract still does not receive a delivery acknowledgement, so reconciliation remains a platform-level limit. |

## 10. Testing strategy

Direct-mode tests (`genlayer-test`) run the contract in a deterministic VM with mocked HTTP and LLM responses:

- deploy + register smoke path;
- fee floor and escrow accounting;
- cancel refund;
- approval payout split;
- refusal refund split;
- policy override of a model's approve label;
- attribution rejection;
- early finalize;
- appeal overturn, failed appeal, exact bond, party restriction;
- immutable request snapshot against later work/config edits;
- snapshot bond, window and platform/review settlement;
- two-party evidence submission and both slots in the appeal prompt;
- a last-minute appeal still leaves a 24-hour responder window and blocks early resolution;
- appeal resolution gate and lapsed-appeal refund;
- appeal prompt excludes leader-produced reasoning;
- validator disagreement;
- owner-only configuration and caps;
- portfolio and credit views;
- fund-conservation totals for approval, refusal, and appeal settlement;
- input validation and withdrawal.

Mocks are matched in order, so tests clear them between adjudication and appeal phases.

The hosted suite (`frontend/scripts/studio-integration.mjs`) additionally runs a real
deployment through register, request, validator adjudication, exact-bond appeal,
cancellation, native withdrawal, and fourteen adversarial calls. The adversarial calls
are broadcast with an explicit gas limit so they finalize as `FINISHED_WITH_ERROR`
instead of being stopped only by preflight simulation. See
[STUDIO_TESTING.md](STUDIO_TESTING.md) for the matrix and transaction hashes. Hosted
Studio cannot fast-forward time, so the successful post-window finalize/resolve/reclaim
branches remain covered by direct-mode time travel rather than the live run.

## 11. Extension points

- **Provenance:** require a signed message from the creator or an on-chain asset reference before registration.
- **Collaborators:** split creator proceeds by basis points at registration.
- **Templates:** preset license families (personal, editorial, commercial, exclusive) that expand into the existing terms fields.
- **Agent API:** a thin client so autonomous buyers can request, poll, and withdraw without a browser.
- **Appeal panels:** optional multi-round review with escalating bonds for high-value licenses.
