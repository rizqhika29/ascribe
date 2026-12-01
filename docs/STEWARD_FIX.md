# Steward review: request-bound licenses and two-party appeal evidence

## Steward request

> Please bind each funded request to immutable versions of its licensing terms, restrictions
> and fee/appeal settings, and use them for the original ruling, appeal and settlement. Also
> allow both parties to contribute evidence before an open appeal is resolved; link the
> corrected source and checks showing later work/configuration changes cannot alter an existing
> request or exclude the other party.

## Status

Accepted and implemented in the contract source. The previous deployment could read the
current `Work` row and the current owner configuration while judging an already-funded
request. That is the gap this change closes. The storage layout changed, so this fix requires
a fresh deployment; the old address cannot be upgraded in place.

## Audit: what was wrong

| Gap in the previous source | Consequence | Fix in this patch |
| --- | --- | --- |
| `adjudicate` and `resolve_appeal` called `_judge(work, ...)` and read the live `Work` row. | A creator could edit terms, allowed uses, attribution, derivative policy or the fee floor after a buyer had escrowed money, changing the ruling on that request. | Every request stores its own `work_*` terms and restriction snapshot at `request_license`. Judge and appeal read only those fields. |
| Settlement used the live `platform_fee_bps` and `review_fee_bps`. | An owner configuration change could change the money split of an existing request. | `License` stores `platform_fee_bps` and `review_fee_bps`; `_settle` reads only the stored values. |
| `adjudicate` set the appeal deadline from the live `appeal_window_secs`, and `appeal` calculated the bond from the live `appeal_bond_bps`. | A later config change could shorten an existing request's appeal window or change its bond. | `License` stores `appeal_window_secs` and `appeal_bond_bps`; both deadline and exact bond use the stored values. |
| Party checks and settlement used `work.creator` from the live work row. | Settlement or party membership depended on mutable work state rather than the request. | `License.creator` is snapshotted at request time and is the only creator used by appeal, settlement and portfolio queries. |
| Only the appellant could provide an appeal URL. The resolver had one `appeal_evidence_url`. | The other party had no on-chain path to answer the appeal before resolution. | Each party has its own evidence slot and `submit_appeal_evidence` accepts a URL and/or note while the appeal is `APPEALED`. The resolver includes both slots. |
| There was no immutable version marker. | Auditors could see fields but had no compact commitment covering the request terms and config. | `work.version` increments on every terms edit, `config_version` increments on every `configure`, and each request stores a deterministic `snapshot_fingerprint` over the request inputs, terms, restrictions and config. |
| An appeal filed at the last moment could be resolved as soon as the original window closed. | The responding party had little or no practical time to answer before a new ruling. | `appeal` raises the resolution gate to at least 24 hours after filing; the filing window itself still closes at the original deadline. |

## Corrected source

- Contract: [`contracts/ascribe.py`](../contracts/ascribe.py)
- Direct regression suite: [`tests/direct/test_ascribe.py`](../tests/direct/test_ascribe.py)
- Frontend types: [`frontend/src/lib/types.ts`](../frontend/src/lib/types.ts)
- Appeal UI: [`frontend/src/components/VerdictPanel.tsx`](../frontend/src/components/VerdictPanel.tsx)

### Contract mechanics

1. **Request snapshot.** `request_license` writes the title, media URL, description,
   license terms, allowed uses, floor, attribution rule, derivative policy, creator,
   `work_version`, `config_version`, platform fee, review fee, appeal bond and appeal window
   into the `License`. It also writes a deterministic FNV-1a `snapshot_fingerprint` over the
   funded request (licensee, use, derivative, fee), work terms and configuration.
2. **Original ruling.** `adjudicate` calls `_judge(lic, False)`. The prompt is built from
   `lic.work_*` fields, never from `works[lic.work_id]`.
3. **Appeal window and bond.** `adjudicate` sets `appeal_deadline = decided_at +
   lic.appeal_window_secs`. `appeal` requires exactly `lic.fee * lic.appeal_bond_bps / 10000`.
   Filing an appeal also raises the resolution gate to at least `appeal_time + 86_400`, so a
   last-minute filing still leaves a full day to answer.
4. **Two-party evidence.** `appeal` seeds the appellant's slot with the initial URL.
   `submit_appeal_evidence(license_id, url, note)` lets the creator or licensee add or replace
   its own slot while `status == APPEALED`, including after the original window until
   resolution. A URL must be HTTP(S); a note alone is allowed. The resolver reads both slots
   and adds the notes and retrieved content to the appeal prompt.
5. **Appeal ruling.** `resolve_appeal` calls `_judge(lic, True)`; the original decision,
   reason, work terms and both evidence slots come from the request.
6. **Settlement.** `_settle(lic, ...)` credits `lic.creator`, uses the stored platform/review
   fee, and pays the bond to the correct counterparty using `lic.creator` and `lic.licensee`.
   A lapsed appeal still returns the exact fee and bond held by that request.

## Checks requested by the steward

The direct suite is deterministic and uses mocked web/LLM responses. It now has 33 tests
(22 pre-existing + 11 regressions).

| Check | Test |
| --- | --- |
| Work edits after funding do not mutate the request snapshot | `test_request_snapshot_is_immutable` |
| The original ruling uses the frozen terms and restrictions, not edited work data | `test_original_ruling_uses_frozen_terms_and_restrictions` |
| A later config change cannot change the appeal bond or deadline | `test_appeal_uses_frozen_bond_and_window` |
| A last-minute appeal still leaves the responder a day and cannot resolve early | `test_late_appeal_keeps_a_response_window_for_the_other_party` |
| A later config change cannot change the original approved settlement | `test_original_finalize_uses_frozen_platform_fee` |
| A later config change cannot change the original refused settlement | `test_original_finalize_uses_frozen_review_fee` |
| A later config change cannot change the approved appeal settlement split | `test_appeal_settlement_uses_frozen_platform_fee` |
| A later config change cannot change the refused settlement refund | `test_appeal_settlement_uses_frozen_review_fee` |
| Creator appeal + licensee evidence both reach the appeal prompt | `test_creator_appeal_and_licensee_evidence_reach_appeal_prompt` |
| Licensee appeal + creator evidence both reach the record | `test_licensee_appeal_accepts_creator_evidence` |
| Evidence is rejected before an appeal, from non-parties, or when empty | `test_appeal_evidence_requires_an_open_appeal_and_a_party` |

The work-edit test also deactivates the work and changes its terms, floor, attribution and
derivative policy after the request. The ruling test then asserts that the prompt still
contains the original terms and restriction flags and does not contain the replacement
sentinels. The settlement tests change the owner configuration to much larger fees and a
different bond, then assert the old split and old bond are used. The late-appeal test files
with ten seconds left, proves the other party can still submit evidence after the original
deadline, and proves resolution is still blocked until the response day ends.

Run them with:

```bash
pytest -q
pytest -q tests/direct/test_ascribe.py -k "(snapshot or frozen or late_appeal or evidence) and not validator"
```

Current result:

```text
33 passed
11 passed (steward-focused subset)
```

Frontend verification:

```bash
cd frontend
npm run build
```

Result: TypeScript check and Vite production build pass (497 modules).

## What remains unchanged

- Request escrow, cancellation, pull-payment credits and the lapsed-appeal fallback still
  conserve the exact fee and bond.
- The appeal still cannot resolve before the original appeal window closes and a full day
  after it was filed, so neither an early nor a last-minute appellant can lock out the other
  party.
- Evidence URLs are still fetched by validators; the contract does not copy media.
- The seven-day lapsed-appeal grace period is unchanged.
- Existing frontend defaults remain compatible: new fields are optional in the TypeScript
  types so a browser pointed at an older deployment can still read its records.

## Deployment and live check

This is a storage-layout change, so it cannot be patched into the previous address. The
hardened source (SHA-256 `e9ee0683d722f349162bad144d3db8e0afee0364bdda3ce2934fa3476f2aedf8`)
was deployed twice on StudioNet:

| Role | Address | Deploy tx |
| --- | --- | --- |
| Production (clean registry) | `0x2E9B9e9a15dC5e9D5a2849B9BE4a43CC9fd4da2E` | `0xa72403badc229a92d2086fbb6f9d95d8e6f63d5642ad6ffc7615058c38992d1f` |
| QA (test data only) | `0x638e2eB2d86878249c6935F6719Ca22a73B2B029` | `0xc59edd65d36f82543fc6b7a85d87756fe0c3d089dd82173416b7cb2d3eecf5d3` |

The QA run passed 20/20 integration scenarios and 14/14 adversarial on-chain reverts. A
live follow-up on the QA license submitted evidence from both parties:

- creator: `0x18246efc233440b48b747738420be971552ee0a393adf7df525653005c533867`
- licensee: `0xee3a1655471c7c2bd553837630f2a61bf78035871ef9e059f022e7987fcde7b4`

Both transactions returned `FINISHED_WITH_RETURN`, and the license exposed the two notes in
`creator_evidence` and `licensee_evidence`. A final live probe edited `work_1` to version `2`
with new terms and a `0.02` GEN floor; `lic_1` stayed on snapshot version `1`, the old terms,
the old floor and fingerprint `0x52c9469de2b2a734` (tx
`0xb2b04d4c0244520c50f4ff78e8257f83da7a09aca79d1dffedabff7025dcf138`). The production
deploy returned `works: 0`, `licenses: 0` and `escrowed_wei: 0`. The source read back from
both QA and production hashes to the tested source after stripping two CLI newlines. See
[STUDIO_TESTING.md](STUDIO_TESTING.md) for the receipt. The frontend production default now
points at the clean production address.
