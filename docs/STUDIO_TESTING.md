# Live StudioNet verification

## Hardened deployment (current)

This is the receipt for the request-snapshot and two-party-evidence build. The same source
bytes were deployed to an isolated QA address and to a fresh production address; the production
registry is still empty.

| Item | Value |
| --- | --- |
| QA contract | `0x638e2eB2d86878249c6935F6719Ca22a73B2B029` |
| QA deploy tx | `0xc59edd65d36f82543fc6b7a85d87756fe0c3d089dd82173416b7cb2d3eecf5d3` |
| Production contract | `0x2E9B9e9a15dC5e9D5a2849B9BE4a43CC9fd4da2E` |
| Production deploy tx | `0xa72403badc229a92d2086fbb6f9d95d8e6f63d5642ad6ffc7615058c38992d1f` |
| Network | GenLayer Studio, chain id 61999 |
| Contract source SHA-256 | `E9EE0683D722F349162BAD144D3DB8E0AFEE0364BDDA3CE2934FA3476F2AEDF8` |
| Runner | `frontend/scripts/studio-integration.mjs` |
| Report | `.testnet/studio-report.json` (gitignored; contains tx evidence) |

### Focused real-wallet steward run (latest)

This run used three funded EOA wallets on StudioNet, not direct-mode mocks. Every write below
was signed by the named wallet and finalized on-chain; the contract is the deployed QA address
above. The browser UI was not involved, so no wallet extension was needed.

| Call | Wallet | Result | Tx |
| --- | --- | --- | --- |
| `register_work` (`work_2`) | creator | `FINISHED_WITH_RETURN` | `0x8f44b89ae776b61b2856d36cef4fbc0453edbf84825466fc3f4888dfdbfb82a6` |
| `request_license` (`lic_3`, 0.01 GEN) | buyer | `FINISHED_WITH_RETURN`; status `PENDING` | `0x4af6395c76e6973afdd0fa17ab0475607165d8fe61a31a61eb78dddf862278d2` |
| `update_work` after funding (v1 → v2) | creator | `FINISHED_WITH_RETURN` | `0x0ec81eaac809b92cab7da2591ed7d3f0c9e606569d12a3cf5d31d9a019f15e00` |
| `adjudicate` | outsider | `FINISHED_WITH_RETURN`; `APPROVED` | `0x6c65161e92bff21aa7576c762124b86a690c2c8154b6f768744c93287f18c50f` |
| `appeal` (0.002 GEN bond) | creator | `FINISHED_WITH_RETURN`; `APPEALED` | `0xf4bf819ccaa15cf1dc2e34cf8fd0a12ded770f17586a774f44217f46717c0add` |
| `submit_appeal_evidence` | creator | `FINISHED_WITH_RETURN`; creator slot populated | `0xac33dbb34e39b00001d983a94e213935246d20a90f85c5dca756dfeac2845689` |
| `submit_appeal_evidence` | buyer | `FINISHED_WITH_RETURN`; licensee slot populated | `0xac944f601a033679a535740d8db097470cffe382187df45ec79ace5347628e60` |
| `resolve_appeal` before the window | outsider | `FINISHED_WITH_ERROR`; appeal stayed open | `0x09dd987b3f3c92bf08b4166757139833d65be69295fee6b26191f75e9082d205` |

After the creator changed `work_2` to version `2`, terms pointing at resale/training and a
`0.02` GEN floor, `lic_3` still held its original snapshot: version `1`, the original
editorial terms, the original `0.01` GEN floor and fingerprint `0x3673cf72687e35c5`.
The two evidence slots remained populated and the early resolver was rejected.

Result: **20/20 integration scenarios and 14/14 adversarial calls passed**, plus a live
two-party evidence check on the QA license after the suite:

| Check | Result | Tx |
| --- | --- | --- |
| Creator submits appeal evidence | `FINISHED_WITH_RETURN`; creator slot populated | `0x18246efc233440b48b747738420be971552ee0a393adf7df525653005c533867` |
| Licensee submits appeal evidence | `FINISHED_WITH_RETURN`; licensee slot populated | `0xee3a1655471c7c2bd553837630f2a61bf78035871ef9e059f022e7987fcde7b4` |

The QA license remained `APPEALED` with both notes visible; the resolver was not forced,
because the original three-day appeal window had not elapsed. Direct-mode tests cover the
post-window ruling and settlement paths, including time travel.

A live snapshot probe followed. The creator updated `work_1` after the request: version `1`
to `2`, terms replaced, floor `0.01` to `0.02` GEN. The same `lic_1` still reports snapshot
`work_version: 1`, the original terms, the original `0.01` GEN floor and the unchanged
fingerprint `0x52c9469de2b2a734` (tx
`0xb2b04d4c0244520c50f4ff78e8257f83da7a09aca79d1dffedabff7025dcf138`).

Deployed source was read back from both QA and production with `genlayer code`; after stripping
the CLI's two trailing newlines, both match the tested local source SHA-256
`E9EE0683D722F349162BAD144D3DB8E0AFEE0364BDDA3CE2934FA3476F2AEDF8`.

The QA deploy's `get_config` returned the expected economics and `config_version: 0`; a
request on the QA instance returned `terms_snapshot` with `work_version: 1`,
`config_version: 0`, bond 2000 bps and window 259200 seconds. The production deploy's
`get_stats` returned `works: 0`, `licenses: 0`, `escrowed_wei: 0`.

## Historical receipt (pre-hardening)

> **Scope note.** This section covers the deployment made before the request-snapshot and
two-party-evidence hardening. It proves the live transport, escrow, validator and appeal paths
for that older bytecode. The current hardened deployment is documented above; its regression
coverage is the 33-test direct suite documented in [STEWARD_FIX.md](STEWARD_FIX.md).
Do not treat the old QA address below as evidence for the new snapshot fields.

<details>
<summary><strong>Old deployment details and transaction table</strong></summary>

### Deployment under test

| Item | Value |
| --- | --- |
| QA contract | `0x7a1ad9111dFD23bBE4315829df34120ab8bd1589` |
| QA deploy tx | `0x19428fa6563923a12bc71e30d7c13ebc7d09f8c1b950d82aa2150aa18ee01336` |
| Production contract | `0x427e39e1F9027BaF3202dd9CF65883111d53AdB9` |
| Network | GenLayer Studio, chain id 61999 |
| Contract source SHA-256 | `D84FD71172EC181CB713A58FE2D7AC62BEF44CC72BB75C6011F77C1AEA869D93` |
| Runner | `frontend/scripts/studio-integration.mjs` |
| Report | `.testnet/studio-report.json` (gitignored; contains tx evidence) |

The QA deploy reached `ACCEPTED` and then `FINALIZED`. Its `get_config` returned the
owner and the expected economics: platform fee 250 bps, review fee 100 bps, appeal bond
2000 bps, appeal window 259200 seconds, and lapsed-appeal fallback 604800 seconds.

## Command

```powershell
cd frontend
node scripts/studio-integration.mjs
```

The runner signs with three throwaway Studio accounts (creator, buyer, outsider).
Their private keys live only in `.testnet/accounts.json`, which is gitignored. Public
addresses are:

- creator: `0xeD9c3C0bAB316a32a735f6010434b729428728FD`
- buyer: `0x00B6C30B75A37CdA1836665C8a02fAc598CF3838`
- outsider: `0x228c19967d0D3e46a2E7d1b6aE39A79e646f5D3B`

## Result

**20/20 scenarios passed. 14/14 adversarial calls finalized on-chain with
`FINISHED_WITH_ERROR` and no state change.** The exercise used a real 0.01 GEN fee
and a 0.002 GEN appeal bond; validators fetched the public Python logo over HTTP.

### Happy-path and integration coverage

| Check | Observed | Evidence |
| --- | --- | --- |
| Deployed code contains the lapsed-appeal fallback | `reclaim_lapsed_appeal` and `APPEAL_FALLBACK_SECS` present | QA code read |
| Register work | `work_1`, creator and floor correct | `0x0197d3126b233559e8870c9263900f1f63480e7b3b59dd34f49bfa350f957f8c` |
| Request below fee floor | forced on-chain revert; license count unchanged | `0x6c5d6935ce468338ac16787ac5ff729df10bc10ae22072d3d3b2079d96abe9a5` |
| Request at floor | `lic_1`, 0.01 GEN escrowed | `0xc33d5d515d7c63ae34f9e34362270a64d89e510c9af2716a89b1c19beb06d2a4` |
| Adjudicate with real validators | `APPROVED`, similarity 10000 bps, compliance 10000 bps | `0x6b956ddf9775e980d7c0006b6a070e6f35fc230eca7f7ebaf92e90dccfc4be3d` |
| Creator appeal with exact bond | `APPEALED`, `appeal_by_creator` true, bond 0.002 GEN | `0xa2f6cc42a48120eb82192b3eec5582743c5be5159124396445eb70792598846f` |
| Second request and licensee cancel | `CANCELLED`, 0.01 GEN credited | `0x060262737291dbb1be82ee440bc168a6095e2529f86c80a2ad5458db84cb7667` |
| Withdraw credit | credit goes to zero; external message pays 0.01 GEN to buyer | `0x03c138412d0db2e36a47dab5bb384accb8a8f1d4dcd2c0fee781396d51debc71` |
| Read models | work, both licenses, portfolio, and stats agree | final read step |

The withdrawal receipt contains this external message, which is the actual native-value
payout rather than a state-only credit reset:

```json
{"messageType":"0","recipient":"0x00B6C30B75A37CdA1836665C8a02fAc598CF3838","value":"10000000000000000"}
```

### Adversarial coverage

Each item below was broadcast with an explicit gas limit and a valid fee envelope after
the node's preflight simulation rejected it. The transaction was still finalized, the
contract reverted, and state stayed unchanged.

| Adversarial action | Result | Tx |
| --- | --- | --- |
| Outsider edits creator's work | `FINISHED_WITH_ERROR`; title unchanged | `0x4916cdff9f2aa92bc0496d69bd66ae91362d51446eaa4cdb7624e227b4320a92` |
| Request with 1 wei below floor | `FINISHED_WITH_ERROR`; no license minted | `0x6c5d6935ce468338ac16787ac5ff729df10bc10ae22072d3d3b2079d96abe9a5` |
| Outsider cancels pending license | `FINISHED_WITH_ERROR`; still `PENDING` | `0x684df96ea701cbdbc9970dcbe03fca374d959eb692910a06efde32584185b0b8` |
| Finalize before appeal window | `FINISHED_WITH_ERROR`; still `APPROVED` | `0xb1a227972a07bf5b65831400c6eae1cf13e1c1694696fb08e3b51a8ae772f1d8` |
| Outsider appeals | `FINISHED_WITH_ERROR`; not `APPEALED` | `0x99e2cab1b83f27814b37daff5b466d4411433891a7e2cb5d5756c2c368027f65` |
| Appeal with short bond | `FINISHED_WITH_ERROR`; no appeal recorded | `0xea6c490945963f918543409ba6a0fc7ccf2bd97f65dc57060a3068900177f419` |
| Second appeal on same license | `FINISHED_WITH_ERROR`; remains `APPEALED` | `0x594af71620e635fe71a395fdb30abdbaf3d3dfbc56febb054ab100fe20f7fe89` |
| Resolve appeal before window | `FINISHED_WITH_ERROR`; decision unchanged | `0x5a29083698ec555e5f7e1dfbfb4afbd793544296d6ec399b621cd0c1ca5b9a8c` |
| Reclaim lapsed appeal before grace | `FINISHED_WITH_ERROR`; remains `APPEALED` | `0xa2298ed3a57e96bb59a56cafde2baee3df92da2d6c043ca433bd68f00238a2dc` |
| Creator cancels buyer's pending license | `FINISHED_WITH_ERROR`; still pending | `0xe31f09b4940b76f3f7d5b8ae254183f27828b5bee848db5e880204bdc3f49903` |
| Double cancel | `FINISHED_WITH_ERROR`; remains `CANCELLED` | `0x0dd18f67a6ec42e6605dabf9e4798f0d765b0510fe04c9f32a9eedd47199ebfb` |
| Withdraw with zero credit | `FINISHED_WITH_ERROR`; credit still zero | `0x061fc79bfb4e2a7e4ef95b16194e966bb4b62b929f16b1352b6b65576855e55d` |
| Outsider calls `configure` | `FINISHED_WITH_ERROR`; config unchanged | `0xc7dfd0128fd19c51b0fc6dd39a84b58c83a449f6fd8b8e7e10e18c6a34eb8b8c` |
| Outsider calls `withdraw_treasury` | `FINISHED_WITH_ERROR`; treasury unchanged | `0xd1617109e51f17afb99bd8174e7eaebc03979e8430d5434fbcf73d0a0a18c94e` |

## What this does and does not prove

It proves that the deployed bytecode, payable escrow, validator adjudication, appeal-bond
accounting, cancellation credit, native withdrawal message, and authorization gates all
execute on hosted Studio. It does **not** fast-forward Studio's wall clock. Successful
`finalize`, `resolve_appeal`, and `reclaim_lapsed_appeal` require 3, 3, and 10 days
respectively; those paths are covered deterministically by the direct-mode suite using
`direct_vm.warp`. The live suite proves their early-call guards are real on-chain.

## Withdrawal fee quirk found by this run

Studio's `estimateTransactionFeesForWrite` simulation fails for methods that emit a native
transfer (`withdraw`, `withdraw_treasury`), reporting `sim_call: execution failed` even
when the call is valid. The SDK's plain `estimateTransactionFees` plus an explicit
`gas` limit works, and the on-chain payout above confirms it. The frontend now uses that
limited fallback only for those two transfer methods in `frontend/src/lib/genlayer.ts`.

## Reproduce safely

1. Fund the three test addresses with a small amount of Studio GEN.
2. Put their keys in `.testnet/accounts.json` (never commit this file).
3. Put the QA contract address in `.testnet/qa-address.txt`.
4. Run `node scripts/studio-integration.mjs` from `frontend`.

The runner writes structured evidence to `.testnet/studio-report.json` and exits non-zero
on the first failed assertion. Do not point it at the production registry.

</details>
