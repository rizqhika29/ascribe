# v0.4.0
# { "Depends": "py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0" }

"""Ascribe — an adjudicated licensing court for AI-era creative work.

Creators register a work together with plain-language license terms and a fee
floor. Licensees (humans or autonomous agents) escrow a fee and describe the
intended use, optionally pointing at a derivative artifact. Validators fetch
the work and the evidence, judge scope / attribution / substantial similarity,
and the contract enforces the objective rules before settling the escrow.
"""

import json
from dataclasses import dataclass
from datetime import datetime, timezone

import genlayer as gl
from genlayer.storage import DynArray, TreeMap
from genlayer.types import Address, u256, u32

ERROR_EXPECTED = "[EXPECTED]"
ERROR_EXTERNAL = "[EXTERNAL]"
ERROR_TRANSIENT = "[TRANSIENT]"
ERROR_LLM = "[LLM_ERROR]"

STATUS_PENDING = "PENDING"
STATUS_CANCELLED = "CANCELLED"
STATUS_APPROVED = "APPROVED"
STATUS_REJECTED = "REJECTED"
STATUS_APPEALED = "APPEALED"
STATUS_APPEAL_LAPSED = "APPEAL_LAPSED"
STATUS_FINAL_APPROVED = "FINAL_APPROVED"
STATUS_FINAL_REJECTED = "FINAL_REJECTED"

DECISION_APPROVE = "approve"
DECISION_REJECT = "reject"

BPS = u256(10_000)
MAX_TEXT = 3_000
MAX_IMAGE_BYTES = 4_000_000
# A lapsed appeal can be unwound only after this extra grace period. The
# fallback returns the fee and bond to their owners instead of leaving funds
# permanently escrowed when both model reads keep failing.
APPEAL_FALLBACK_SECS = 604_800
# A last-minute appeal must still leave the other party a real chance to answer.
# Resolution cannot start until this much time has passed since the appeal was
# filed, even if the original appeal window closes sooner.
APPEAL_RESPONSE_SECS = 86_400

VERDICT_RUBRIC = """You are Ascribe, an independent licensing adjudicator for creative work.

You receive a registered WORK, its plain-language LICENSE TERMS, the USE a
licensee is paying for, and optionally a DERIVATIVE artifact (image, page text,
or appeal evidence).

Judge only what the evidence supports. Do not invent facts.

Return ONE JSON object, no markdown, with exactly these keys:
{
  "within_scope": true/false,
  "attribution_ok": true/false,
  "similarity_bps": integer 0-10000,
  "compliance_bps": integer 0-10000,
  "reasoning": "one short paragraph, max 300 characters",
  "required_fixes": ["short fix", "short fix"]
}

Rules:
- within_scope: true only if the stated use is permitted by the allowed uses
  and the license terms.
- attribution_ok: true if required credit is visibly present, or if the
  license does not require attribution.
- similarity_bps: how much protected expression the derivative reuses
  (0 = fully transformative, 10000 = near copy). Use 0 when there is no
  derivative artifact.
- compliance_bps: overall confidence that this use honors the license.
- Approve only when within_scope, attribution_ok, and compliance_bps >= 7000.
- If derivatives are not allowed, similarity_bps >= 6000 must be rejected.
"""


@gl.evm.contract_interface
class _Recipient:
    class View:
        pass

    class Write:
        pass


@gl.storage.allow
@dataclass
class Work:
    work_id: str
    creator: Address
    title: str
    media_url: str
    description: str
    license_terms: str
    allowed_uses: str
    min_fee: u256
    attribution_required: bool
    derivatives_allowed: bool
    active: bool
    created_at: u256
    licenses_granted: u32
    earnings: u256
    version: u32


@gl.storage.allow
@dataclass
class License:
    license_id: str
    work_id: str
    licensee: Address
    use_summary: str
    derivative_url: str
    fee: u256
    status: str
    decision: str
    similarity_bps: u32
    compliance_bps: u32
    within_scope: bool
    attribution_ok: bool
    reasoning: str
    required_fixes: str
    created_at: u256
    decided_at: u256
    appeal_deadline: u256
    appeal_by: Address
    appeal_by_creator: bool
    appeal_reason: str
    appeal_evidence_url: str
    appeal_bond: u256
    appeal_decision: str

    # Immutable request snapshot. These values are written once at request
    # time and are the only terms/config used by adjudication, appeal and
    # settlement. Later work edits or owner configuration cannot reach them.
    creator: Address
    work_title: str
    work_media_url: str
    work_description: str
    work_license_terms: str
    work_allowed_uses: str
    work_min_fee: u256
    work_attribution_required: bool
    work_derivatives_allowed: bool
    work_version: u32
    config_version: u32
    platform_fee_bps: u32
    review_fee_bps: u32
    appeal_bond_bps: u32
    appeal_window_secs: u256
    snapshot_fingerprint: str

    # One evidence slot per party. Either party may replace its own slot while
    # the appeal is open; the resolver reads both slots.
    creator_evidence_url: str
    creator_evidence_note: str
    creator_evidence_at: u256
    licensee_evidence_url: str
    licensee_evidence_note: str
    licensee_evidence_at: u256


def _fingerprint(parts: list[str]) -> str:
    """Deterministic FNV-1a digest used as the request snapshot commitment."""
    value = 0xCBF29CE484222325
    for part in parts:
        for char in part:
            value ^= ord(char)
            value = (value * 0x100000001B3) & 0xFFFFFFFFFFFFFFFF
        value ^= 0x1F
        value = (value * 0x100000001B3) & 0xFFFFFFFFFFFFFFFF
    return hex(value)


def _now() -> u256:
    return u256(int(datetime.now(timezone.utc).timestamp()))


def _trim(value: str, limit: int) -> str:
    text = value.strip()
    if len(text) > limit:
        return text[:limit]
    return text


def _require_url(url: str, field: str) -> str:
    clean = url.strip()
    if len(clean) == 0:
        return ""
    if not (clean.startswith("http://") or clean.startswith("https://")):
        raise gl.vm.UserError(f"{ERROR_EXPECTED} {field} must be an http(s) URL")
    if len(clean) > 800:
        raise gl.vm.UserError(f"{ERROR_EXPECTED} {field} is too long")
    return clean


def _looks_like_image(url: str) -> bool:
    path = url.split("?")[0].lower()
    return (
        path.endswith(".png")
        or path.endswith(".jpg")
        or path.endswith(".jpeg")
        or path.endswith(".webp")
        or path.endswith(".gif")
    )


def _error_text(err) -> str:
    if isinstance(err, gl.vm.UserError):
        if isinstance(err.data, str):
            return err.data
        return str(err.data)
    if isinstance(err, gl.vm.VMError):
        return err.message
    return ""


def _handle_leader_error(leaders_res, leader_fn) -> bool:
    leader_msg = _error_text(leaders_res)
    try:
        leader_fn()
        return False
    except gl.vm.UserError as exc:
        validator_msg = _error_text(exc)
        if validator_msg.startswith(ERROR_EXPECTED) or validator_msg.startswith(
            ERROR_EXTERNAL
        ):
            return validator_msg == leader_msg
        if validator_msg.startswith(ERROR_TRANSIENT) and leader_msg.startswith(
            ERROR_TRANSIENT
        ):
            return True
        return False
    except Exception:
        return False


def _as_int(value) -> int:
    if isinstance(value, bool):
        return 0
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    if isinstance(value, str):
        try:
            return int(float(value.strip()))
        except ValueError:
            return 0
    return 0


def _as_bool(value, default: bool) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in ("true", "yes", "1"):
            return True
        if lowered in ("false", "no", "0"):
            return False
    if isinstance(value, int):
        return value != 0
    return default


def _score_bps(value) -> int:
    if isinstance(value, float):
        if value <= 1.0:
            score = int(value * 10_000)
        elif value <= 100.0:
            score = int(value * 100)
        else:
            score = int(value)
    else:
        score = _as_int(value)
    if score < 0:
        score = 0
    if score <= 100 and not isinstance(value, float):
        score = score * 100
    if score > 10_000:
        score = 10_000
    return score


def _normalize_verdict(
    raw,
    attribution_required: bool,
    derivatives_allowed: bool,
    has_derivative: bool,
) -> dict:
    if not isinstance(raw, dict):
        raise gl.vm.UserError(f"{ERROR_LLM} verdict is not a JSON object")

    within_scope = _as_bool(
        raw.get("within_scope", raw.get("in_scope")), False
    )
    attribution_ok = _as_bool(
        raw.get("attribution_ok", raw.get("attribution")), not attribution_required
    )
    similarity_bps = _score_bps(raw.get("similarity_bps", raw.get("similarity", 0)))
    compliance_bps = _score_bps(raw.get("compliance_bps", raw.get("compliance", 0)))

    fixes = raw.get("required_fixes", [])
    if isinstance(fixes, list):
        fix_text = "; ".join(str(item) for item in fixes[:4])
    else:
        fix_text = str(fixes)

    reasoning = _trim(str(raw.get("reasoning", raw.get("reason", ""))), 500)

    decision = DECISION_APPROVE
    if not within_scope:
        decision = DECISION_REJECT
        reasoning = "Use falls outside the licensed scope. " + reasoning
    if attribution_required and not attribution_ok:
        decision = DECISION_REJECT
        reasoning = "Required attribution is missing. " + reasoning
    if not derivatives_allowed and has_derivative and similarity_bps >= 6_000:
        decision = DECISION_REJECT
        reasoning = (
            "Derivatives are not licensed and the work is substantially reused. "
            + reasoning
        )
    if compliance_bps < 6_500:
        decision = DECISION_REJECT
    if compliance_bps < 7_000:
        decision = DECISION_REJECT

    return {
        "decision": decision,
        "within_scope": within_scope,
        "attribution_ok": attribution_ok,
        "similarity_bps": similarity_bps,
        "compliance_bps": compliance_bps,
        "reasoning": _trim(reasoning, 500),
        "required_fixes": _trim(fix_text, 400),
    }


class Ascribe(gl.contract.Contract):
    owner: Address
    platform_fee_bps: u32
    review_fee_bps: u32
    appeal_bond_bps: u32
    appeal_window_secs: u256
    config_version: u32

    work_count: u256
    license_count: u256
    escrowed: u256
    treasury: u256

    works: TreeMap[str, Work]
    work_ids: DynArray[str]
    licenses: TreeMap[str, License]
    license_ids: DynArray[str]
    credits: TreeMap[Address, u256]

    def __init__(self) -> None:
        self.owner = gl.message.sender_address
        self.platform_fee_bps = u32(250)
        self.review_fee_bps = u32(100)
        self.appeal_bond_bps = u32(2_000)
        self.appeal_window_secs = u256(259_200)
        self.config_version = u32(0)
        self.work_count = u256(0)
        self.license_count = u256(0)
        self.escrowed = u256(0)
        self.treasury = u256(0)

    # ------------------------------------------------------------------ admin

    @gl.public.write
    def configure(
        self,
        platform_fee_bps: u32,
        review_fee_bps: u32,
        appeal_bond_bps: u32,
        appeal_window_secs: u256,
    ) -> None:
        if gl.message.sender_address != self.owner:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Only the owner can configure")
        if platform_fee_bps > u32(1_500):
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Platform fee max is 15%")
        if review_fee_bps > u32(1_000):
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Review fee max is 10%")
        if appeal_bond_bps > u32(5_000):
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Appeal bond max is 50%")
        if appeal_window_secs < u256(3_600):
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Appeal window min is 1 hour")
        self.platform_fee_bps = platform_fee_bps
        self.review_fee_bps = review_fee_bps
        self.appeal_bond_bps = appeal_bond_bps
        self.appeal_window_secs = appeal_window_secs
        self.config_version = self.config_version + u32(1)

    # ------------------------------------------------------------------ works

    @gl.public.write
    def register_work(
        self,
        title: str,
        media_url: str,
        description: str,
        license_terms: str,
        allowed_uses: str,
        min_fee: u256,
        attribution_required: bool,
        derivatives_allowed: bool,
    ) -> str:
        clean_title = _trim(title, 120)
        if len(clean_title) == 0:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Title is required")
        clean_url = _require_url(media_url, "media_url")
        if len(clean_url) == 0:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} media_url is required")
        clean_terms = _trim(license_terms, 1_200)
        if len(clean_terms) == 0:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} License terms are required")
        clean_uses = _trim(allowed_uses, 160)
        if len(clean_uses) == 0:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Allowed uses are required")
        if min_fee == u256(0):
            raise gl.vm.UserError(f"{ERROR_EXPECTED} min_fee must be positive")

        self.work_count = self.work_count + u256(1)
        work_id = "work_" + str(int(self.work_count))
        self.works[work_id] = Work(
            work_id=work_id,
            creator=gl.message.sender_address,
            title=clean_title,
            media_url=clean_url,
            description=_trim(description, 800),
            license_terms=clean_terms,
            allowed_uses=clean_uses,
            min_fee=min_fee,
            attribution_required=attribution_required,
            derivatives_allowed=derivatives_allowed,
            active=True,
            created_at=_now(),
            licenses_granted=u32(0),
            earnings=u256(0),
            version=u32(1),
        )
        self.work_ids.append(work_id)
        return work_id

    @gl.public.write
    def update_work(
        self,
        work_id: str,
        title: str,
        description: str,
        license_terms: str,
        allowed_uses: str,
        min_fee: u256,
        attribution_required: bool,
        derivatives_allowed: bool,
    ) -> None:
        work = self._work(work_id)
        if gl.message.sender_address != work.creator:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Only the creator can update")
        clean_title = _trim(title, 120)
        if len(clean_title) == 0:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Title is required")
        clean_terms = _trim(license_terms, 1_200)
        if len(clean_terms) == 0:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} License terms are required")
        if min_fee == u256(0):
            raise gl.vm.UserError(f"{ERROR_EXPECTED} min_fee must be positive")
        work.title = clean_title
        work.description = _trim(description, 800)
        work.license_terms = clean_terms
        work.allowed_uses = _trim(allowed_uses, 160)
        work.min_fee = min_fee
        work.attribution_required = attribution_required
        work.derivatives_allowed = derivatives_allowed
        work.version = u32(int(work.version) + 1)

    @gl.public.write
    def set_work_active(self, work_id: str, active: bool) -> None:
        work = self._work(work_id)
        if gl.message.sender_address != work.creator:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Only the creator can update")
        work.active = active

    # --------------------------------------------------------------- licenses

    @gl.public.write.payable
    def request_license(
        self, work_id: str, use_summary: str, derivative_url: str
    ) -> str:
        work = self._work(work_id)
        if not work.active:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Work is not accepting licenses")
        clean_use = _trim(use_summary, 800)
        if len(clean_use) == 0:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Describe the intended use")
        clean_derivative = _require_url(derivative_url, "derivative_url")
        fee = gl.message.value
        if fee < work.min_fee:
            raise gl.vm.UserError(
                f"{ERROR_EXPECTED} Fee below the creator's floor of {int(work.min_fee)} wei"
            )

        self.license_count = self.license_count + u256(1)
        license_id = "lic_" + str(int(self.license_count))
        snapshot = _fingerprint(
            [
                license_id,
                work_id,
                gl.message.sender_address.as_hex,
                clean_use,
                clean_derivative,
                str(int(fee)),
                work.creator.as_hex,
                str(int(work.version)),
                str(int(self.config_version)),
                work.title,
                work.media_url,
                work.description,
                work.license_terms,
                work.allowed_uses,
                str(int(work.min_fee)),
                "1" if work.attribution_required else "0",
                "1" if work.derivatives_allowed else "0",
                str(int(self.platform_fee_bps)),
                str(int(self.review_fee_bps)),
                str(int(self.appeal_bond_bps)),
                str(int(self.appeal_window_secs)),
            ]
        )
        self.licenses[license_id] = License(
            license_id=license_id,
            work_id=work_id,
            licensee=gl.message.sender_address,
            use_summary=clean_use,
            derivative_url=clean_derivative,
            fee=fee,
            status=STATUS_PENDING,
            decision="",
            similarity_bps=u32(0),
            compliance_bps=u32(0),
            within_scope=False,
            attribution_ok=False,
            reasoning="",
            required_fixes="",
            created_at=_now(),
            decided_at=u256(0),
            appeal_deadline=u256(0),
            appeal_by=Address.ZERO,
            appeal_by_creator=False,
            appeal_reason="",
            appeal_evidence_url="",
            appeal_bond=u256(0),
            appeal_decision="",
            creator=work.creator,
            work_title=work.title,
            work_media_url=work.media_url,
            work_description=work.description,
            work_license_terms=work.license_terms,
            work_allowed_uses=work.allowed_uses,
            work_min_fee=work.min_fee,
            work_attribution_required=work.attribution_required,
            work_derivatives_allowed=work.derivatives_allowed,
            work_version=work.version,
            config_version=self.config_version,
            platform_fee_bps=self.platform_fee_bps,
            review_fee_bps=self.review_fee_bps,
            appeal_bond_bps=self.appeal_bond_bps,
            appeal_window_secs=self.appeal_window_secs,
            snapshot_fingerprint=snapshot,
            creator_evidence_url="",
            creator_evidence_note="",
            creator_evidence_at=u256(0),
            licensee_evidence_url="",
            licensee_evidence_note="",
            licensee_evidence_at=u256(0),
        )
        self.license_ids.append(license_id)
        self.escrowed = self.escrowed + fee
        return license_id

    @gl.public.write
    def cancel_license(self, license_id: str) -> None:
        lic = self._license(license_id)
        if lic.status != STATUS_PENDING:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Only pending requests can be cancelled")
        if gl.message.sender_address != lic.licensee:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Only the licensee can cancel")
        lic.status = STATUS_CANCELLED
        self.escrowed = self.escrowed - lic.fee
        self._credit(lic.licensee, lic.fee)

    @gl.public.write
    def adjudicate(self, license_id: str) -> None:
        lic = self._license(license_id)
        if lic.status != STATUS_PENDING:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Request is not pending")

        verdict = self._judge(lic, False)
        now = _now()
        lic.decision = verdict["decision"]
        lic.within_scope = verdict["within_scope"]
        lic.attribution_ok = verdict["attribution_ok"]
        lic.similarity_bps = u32(verdict["similarity_bps"])
        lic.compliance_bps = u32(verdict["compliance_bps"])
        lic.reasoning = verdict["reasoning"]
        lic.required_fixes = verdict["required_fixes"]
        lic.decided_at = now
        lic.appeal_deadline = now + lic.appeal_window_secs
        if verdict["decision"] == DECISION_APPROVE:
            lic.status = STATUS_APPROVED
        else:
            lic.status = STATUS_REJECTED

    @gl.public.write
    def finalize(self, license_id: str) -> None:
        lic = self._license(license_id)
        if lic.status not in (STATUS_APPROVED, STATUS_REJECTED):
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Request is not awaiting finalization")
        if _now() < lic.appeal_deadline:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Appeal window is still open")
        self._settle(lic, lic.decision, False, False)

    @gl.public.write.payable
    def appeal(self, license_id: str, reason: str, evidence_url: str) -> None:
        lic = self._license(license_id)
        if lic.status not in (STATUS_APPROVED, STATUS_REJECTED):
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Request is not appealable")
        if _now() >= lic.appeal_deadline:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Appeal window has closed")
        sender = gl.message.sender_address
        if sender != lic.licensee and sender != lic.creator:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Only the parties can appeal")
        clean_reason = _trim(reason, 600)
        if len(clean_reason) == 0:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Appeal reason is required")
        clean_evidence = _require_url(evidence_url, "evidence_url")
        bond = (lic.fee * u256(lic.appeal_bond_bps)) // BPS
        if gl.message.value != bond:
            raise gl.vm.UserError(
                f"{ERROR_EXPECTED} Appeal bond must be exactly {int(bond)} wei"
            )
        now = _now()
        # The appeal may be filed near the end of the original window. Extend
        # only the resolution gate, so the responding party still has a full
        # response window after the appeal becomes visible.
        response_deadline = now + u256(APPEAL_RESPONSE_SECS)
        if response_deadline > lic.appeal_deadline:
            lic.appeal_deadline = response_deadline
        lic.status = STATUS_APPEALED
        lic.appeal_by = sender
        lic.appeal_by_creator = sender == lic.creator
        lic.appeal_reason = clean_reason
        lic.appeal_evidence_url = clean_evidence
        lic.appeal_bond = bond
        if lic.appeal_by_creator:
            lic.creator_evidence_url = clean_evidence
            lic.creator_evidence_note = ""
            lic.creator_evidence_at = now if len(clean_evidence) > 0 else u256(0)
        else:
            lic.licensee_evidence_url = clean_evidence
            lic.licensee_evidence_note = ""
            lic.licensee_evidence_at = now if len(clean_evidence) > 0 else u256(0)
        self.escrowed = self.escrowed + bond

    @gl.public.write
    def submit_appeal_evidence(
        self, license_id: str, evidence_url: str, note: str
    ) -> None:
        """Let either party add or replace its evidence while an appeal is open."""
        lic = self._license(license_id)
        if lic.status != STATUS_APPEALED:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Request has no open appeal")
        sender = gl.message.sender_address
        if sender != lic.licensee and sender != lic.creator:
            raise gl.vm.UserError(
                f"{ERROR_EXPECTED} Only the parties can submit appeal evidence"
            )
        clean_url = _require_url(evidence_url, "evidence_url")
        clean_note = _trim(note, 600)
        if len(clean_url) == 0 and len(clean_note) == 0:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Evidence URL or note is required")
        now = _now()
        if sender == lic.creator:
            lic.creator_evidence_url = clean_url
            lic.creator_evidence_note = clean_note
            lic.creator_evidence_at = now
        else:
            lic.licensee_evidence_url = clean_url
            lic.licensee_evidence_note = clean_note
            lic.licensee_evidence_at = now

    @gl.public.write
    def resolve_appeal(self, license_id: str) -> None:
        lic = self._license(license_id)
        if lic.status != STATUS_APPEALED:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Request has no appeal to resolve")
        if _now() < lic.appeal_deadline:
            raise gl.vm.UserError(
                f"{ERROR_EXPECTED} Appeal window must close before resolution"
            )
        verdict = self._judge(lic, True)
        overturned = verdict["decision"] != lic.decision
        lic.appeal_decision = verdict["decision"]
        lic.decision = verdict["decision"]
        lic.within_scope = verdict["within_scope"]
        lic.attribution_ok = verdict["attribution_ok"]
        lic.similarity_bps = u32(verdict["similarity_bps"])
        lic.compliance_bps = u32(verdict["compliance_bps"])
        lic.reasoning = verdict["reasoning"]
        lic.required_fixes = verdict["required_fixes"]
        self._settle(lic, verdict["decision"], True, overturned)

    @gl.public.write
    def reclaim_lapsed_appeal(self, license_id: str) -> None:
        """Unwind an appeal that validators could not resolve before the deadline.

        The fallback deliberately makes no new merits decision: the licensee's
        fee and the appellant's bond return to their owners, so a permanently
        unavailable evidence source cannot strand either side's GEN.
        """
        lic = self._license(license_id)
        if lic.status != STATUS_APPEALED:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Request has no unresolved appeal")
        if _now() < lic.appeal_deadline + u256(APPEAL_FALLBACK_SECS):
            raise gl.vm.UserError(
                f"{ERROR_EXPECTED} Appeal recovery window is still open"
            )

        fee = lic.fee
        bond = lic.appeal_bond
        self._credit(lic.licensee, fee)
        if bond > u256(0):
            self._credit(lic.appeal_by, bond)
        lic.status = STATUS_APPEAL_LAPSED
        lic.appeal_decision = "lapsed"
        lic.appeal_deadline = u256(0)
        self.escrowed = self.escrowed - fee - bond

    # --------------------------------------------------------------- withdraw

    @gl.public.write
    def withdraw(self) -> None:
        sender = gl.message.sender_address
        amount = self.credits.get(sender, u256(0))
        if amount == u256(0):
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Nothing to withdraw")
        self.credits[sender] = u256(0)
        _Recipient(sender).emit_transfer(value=amount)

    @gl.public.write
    def withdraw_treasury(self, amount: u256) -> None:
        if gl.message.sender_address != self.owner:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Only the owner can withdraw")
        if amount == u256(0) or amount > self.treasury:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Invalid treasury amount")
        self.treasury = self.treasury - amount
        _Recipient(self.owner).emit_transfer(value=amount)

    # ------------------------------------------------------------------ views

    @gl.public.view
    def get_config(self) -> dict:
        return {
            "owner": self.owner.as_hex,
            "platform_fee_bps": int(self.platform_fee_bps),
            "review_fee_bps": int(self.review_fee_bps),
            "appeal_bond_bps": int(self.appeal_bond_bps),
            "appeal_window_secs": int(self.appeal_window_secs),
            "appeal_fallback_secs": APPEAL_FALLBACK_SECS,
            "config_version": int(self.config_version),
        }

    @gl.public.view
    def get_stats(self) -> dict:
        return {
            "works": int(self.work_count),
            "licenses": int(self.license_count),
            "escrowed_wei": int(self.escrowed),
            "treasury_wei": int(self.treasury),
            "platform_fee_bps": int(self.platform_fee_bps),
            "appeal_window_secs": int(self.appeal_window_secs),
        }

    @gl.public.view
    def get_work(self, work_id: str) -> dict:
        if work_id not in self.works:
            return {}
        return self._work_dict(self.works[work_id])

    @gl.public.view
    def get_works(self, offset: u256, limit: u256) -> list[dict]:
        total = len(self.work_ids)
        start = int(offset)
        count = int(limit)
        if count > 50:
            count = 50
        result = []
        index = total - 1 - start
        while index >= 0 and len(result) < count:
            result.append(self._work_dict(self.works[self.work_ids[index]]))
            index = index - 1
        return result

    @gl.public.view
    def get_license(self, license_id: str) -> dict:
        if license_id not in self.licenses:
            return {}
        return self._license_dict(self.licenses[license_id])

    @gl.public.view
    def get_licenses(self, offset: u256, limit: u256) -> list[dict]:
        total = len(self.license_ids)
        start = int(offset)
        count = int(limit)
        if count > 50:
            count = 50
        result = []
        index = total - 1 - start
        while index >= 0 and len(result) < count:
            result.append(self._license_dict(self.licenses[self.license_ids[index]]))
            index = index - 1
        return result

    @gl.public.view
    def get_portfolio(self, account: str) -> dict:
        addr = Address(account)
        my_works = []
        index = len(self.work_ids) - 1
        while index >= 0 and len(my_works) < 50:
            work = self.works[self.work_ids[index]]
            if work.creator == addr:
                my_works.append(self._work_dict(work))
            index = index - 1

        my_licenses = []
        index = len(self.license_ids) - 1
        while index >= 0 and len(my_licenses) < 50:
            lic = self.licenses[self.license_ids[index]]
            if lic.licensee == addr or lic.creator == addr:
                my_licenses.append(self._license_dict(lic))
            index = index - 1

        return {
            "account": addr.as_hex,
            "works": my_works,
            "licenses": my_licenses,
            "credit_wei": int(self.credits.get(addr, u256(0))),
        }

    @gl.public.view
    def get_credit(self, account: str) -> u256:
        return self.credits.get(Address(account), u256(0))

    # --------------------------------------------------------------- internal

    def _work(self, work_id: str) -> Work:
        if work_id not in self.works:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Unknown work")
        return self.works[work_id]

    def _license(self, license_id: str) -> License:
        if license_id not in self.licenses:
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Unknown license")
        return self.licenses[license_id]

    def _credit(self, account: Address, amount: u256) -> None:
        if amount == u256(0):
            return
        self.credits[account] = self.credits.get(account, u256(0)) + amount

    def _settle(
        self,
        lic: License,
        decision: str,
        via_appeal: bool,
        overturned: bool,
    ) -> None:
        if lic.status not in (
            STATUS_APPROVED,
            STATUS_REJECTED,
            STATUS_APPEALED,
        ):
            raise gl.vm.UserError(f"{ERROR_EXPECTED} Request is already settled")
        fee = lic.fee
        work = self._work(lic.work_id)
        if decision == DECISION_APPROVE:
            platform_cut = (fee * u256(lic.platform_fee_bps)) // BPS
            creator_cut = fee - platform_cut
            self._credit(lic.creator, creator_cut)
            self.treasury = self.treasury + platform_cut
            work.earnings = work.earnings + creator_cut
            work.licenses_granted = u32(int(work.licenses_granted) + 1)
            lic.status = STATUS_FINAL_APPROVED
        else:
            review_cut = (fee * u256(lic.review_fee_bps)) // BPS
            refund = fee - review_cut
            self._credit(lic.licensee, refund)
            self.treasury = self.treasury + review_cut
            lic.status = STATUS_FINAL_REJECTED

        total = fee
        if via_appeal and lic.appeal_bond > u256(0):
            bond = lic.appeal_bond
            total = total + bond
            if overturned:
                self._credit(lic.appeal_by, bond)
            else:
                if lic.appeal_by_creator:
                    self._credit(lic.licensee, bond)
                else:
                    self._credit(lic.creator, bond)

        self.escrowed = self.escrowed - total
        lic.appeal_deadline = u256(0)

    def _judge(self, lic: License, is_appeal: bool) -> dict:
        # Every input below is the request's immutable snapshot, never the
        # current Work row or the current owner configuration.
        title = lic.work_title
        media_url = lic.work_media_url
        description = lic.work_description
        terms = lic.work_license_terms
        allowed = lic.work_allowed_uses
        min_fee = int(lic.work_min_fee)
        attribution_required = lic.work_attribution_required
        derivatives_allowed = lic.work_derivatives_allowed
        use_summary = lic.use_summary
        derivative_url = lic.derivative_url
        first_decision = lic.decision
        # Deliberately do not feed the first reasoning into the appeal prompt.
        # That text is leader-produced and only the decision fields are bound
        # by validator consensus; using it here would let an unvalidated claim
        # steer the appeal. It remains stored for display and audit only.
        appeal_reason = lic.appeal_reason if is_appeal else ""
        appeal_urls = []
        appeal_labels = []
        if is_appeal:
            if len(lic.creator_evidence_url) > 0:
                appeal_urls.append(lic.creator_evidence_url)
                appeal_labels.append("CREATOR")
            if len(lic.licensee_evidence_url) > 0:
                appeal_urls.append(lic.licensee_evidence_url)
                appeal_labels.append("LICENSEE")
            # Compatibility with an appeal stored before the per-party slots.
            if len(appeal_urls) == 0 and len(lic.appeal_evidence_url) > 0:
                appeal_urls.append(lic.appeal_evidence_url)
                appeal_labels.append("APPELLANT")

        work_is_image = _looks_like_image(media_url)
        derivative_is_image = _looks_like_image(derivative_url)
        has_derivative = len(derivative_url) > 0

        image_order = []
        if work_is_image:
            image_order.append("work")
        if has_derivative and derivative_is_image:
            image_order.append("derivative")
        for index in range(len(appeal_urls)):
            if _looks_like_image(appeal_urls[index]):
                image_order.append(appeal_labels[index].lower() + " appeal")

        prompt = (
            "ASCRIBE LICENSE REVIEW\n\n"
            + VERDICT_RUBRIC
            + "\n\n--- WORK ---\n"
            + "Title: " + title + "\n"
            + "Description: " + description + "\n"
            + "Allowed uses: " + allowed + "\n"
            + "License terms: " + terms + "\n"
            + "Minimum fee (wei): " + str(min_fee) + "\n"
            + "Attribution required: " + ("yes" if attribution_required else "no") + "\n"
            + "Derivatives allowed: " + ("yes" if derivatives_allowed else "no") + "\n"
            + "\n--- REQUESTED USE ---\n"
            + use_summary + "\n"
        )
        if is_appeal:
            prompt = (
                prompt
                + "\n--- APPEAL ---\n"
                + "First decision: " + first_decision + "\n"
                + "Appeal grounds: " + appeal_reason + "\n"
                + "Re-judge independently. Evidence from both parties may overturn "
                + "or confirm the first decision.\n"
            )
            if len(lic.creator_evidence_note) > 0:
                prompt = prompt + "Creator evidence note: " + lic.creator_evidence_note + "\n"
            if len(lic.licensee_evidence_note) > 0:
                prompt = prompt + "Licensee evidence note: " + lic.licensee_evidence_note + "\n"
            if len(image_order) > 0:
                prompt = prompt + "Image evidence order: " + ", ".join(image_order) + "\n"

        def leader_fn() -> dict:
            def fetch_image(url: str) -> bytes:
                response = gl.nondet.web.get(url)
                if response.status != 200:
                    if response.status >= 500:
                        raise gl.vm.UserError(
                            f"{ERROR_TRANSIENT} Media source returned {response.status}"
                        )
                    raise gl.vm.UserError(
                        f"{ERROR_EXTERNAL} Media source returned {response.status}"
                    )
                body = response.body
                if body is None or len(body) == 0:
                    raise gl.vm.UserError(f"{ERROR_EXTERNAL} Empty media response")
                if len(body) > MAX_IMAGE_BYTES:
                    raise gl.vm.UserError(f"{ERROR_EXTERNAL} Media is too large")
                return body

            def fetch_text(url: str) -> str:
                rendered = gl.nondet.web.render(url, mode="text")
                text = rendered if isinstance(rendered, str) else str(rendered)
                if len(text) > MAX_TEXT:
                    return text[:MAX_TEXT]
                return text

            images = []
            evidence = []
            if work_is_image:
                images.append(fetch_image(media_url))
            else:
                evidence.append("WORK CONTENT:\n" + fetch_text(media_url))
            if has_derivative:
                if derivative_is_image:
                    images.append(fetch_image(derivative_url))
                else:
                    evidence.append("DERIVATIVE CONTENT:\n" + fetch_text(derivative_url))
            for index in range(len(appeal_urls)):
                evidence_url = appeal_urls[index]
                label = appeal_labels[index]
                if _looks_like_image(evidence_url):
                    if len(images) < 4:
                        images.append(fetch_image(evidence_url))
                    else:
                        evidence.append(
                            label + " APPEAL EVIDENCE URL (image budget reached): "
                            + evidence_url
                        )
                else:
                    evidence.append(label + " APPEAL EVIDENCE:\n" + fetch_text(evidence_url))

            body = ""
            for part in evidence:
                body = body + "\n\n" + part
            if len(body) > MAX_TEXT * 4:
                body = body[: MAX_TEXT * 4]

            raw = gl.nondet.exec_prompt(
                prompt + "\n--- RETRIEVED EVIDENCE ---" + body,
                response_format="json",
                images=images,
            )
            return _normalize_verdict(
                raw,
                attribution_required,
                derivatives_allowed,
                has_derivative,
            )

        def validator_fn(leaders_res) -> bool:
            if not isinstance(leaders_res, gl.vm.Return):
                return _handle_leader_error(leaders_res, leader_fn)
            leader = leaders_res.calldata
            if not isinstance(leader, dict):
                return False
            mine = leader_fn()
            if leader.get("decision") != mine.get("decision"):
                return False
            if leader.get("within_scope") != mine.get("within_scope"):
                return False
            if leader.get("attribution_ok") != mine.get("attribution_ok"):
                return False
            leader_similarity = int(leader.get("similarity_bps", 0))
            my_similarity = int(mine.get("similarity_bps", 0))
            if abs(leader_similarity - my_similarity) > 1_500:
                return False
            leader_compliance = int(leader.get("compliance_bps", 0))
            my_compliance = int(mine.get("compliance_bps", 0))
            if abs(leader_compliance - my_compliance) > 1_500:
                return False
            return True

        return gl.vm.run_nondet(leader_fn, validator_fn)

    def _work_dict(self, work: Work) -> dict:
        return {
            "work_id": work.work_id,
            "creator": work.creator.as_hex,
            "title": work.title,
            "media_url": work.media_url,
            "description": work.description,
            "license_terms": work.license_terms,
            "allowed_uses": work.allowed_uses,
            "min_fee_wei": int(work.min_fee),
            "attribution_required": work.attribution_required,
            "derivatives_allowed": work.derivatives_allowed,
            "active": work.active,
            "created_at": int(work.created_at),
            "licenses_granted": int(work.licenses_granted),
            "earnings_wei": int(work.earnings),
            "version": int(work.version),
        }

    def _license_dict(self, lic: License) -> dict:
        return {
            "license_id": lic.license_id,
            "work_id": lic.work_id,
            "licensee": lic.licensee.as_hex,
            "use_summary": lic.use_summary,
            "derivative_url": lic.derivative_url,
            "fee_wei": int(lic.fee),
            "status": lic.status,
            "decision": lic.decision,
            "similarity_bps": int(lic.similarity_bps),
            "compliance_bps": int(lic.compliance_bps),
            "within_scope": lic.within_scope,
            "attribution_ok": lic.attribution_ok,
            "reasoning": lic.reasoning,
            "required_fixes": lic.required_fixes,
            "created_at": int(lic.created_at),
            "decided_at": int(lic.decided_at),
            "appeal_deadline": int(lic.appeal_deadline),
            "appeal_by": lic.appeal_by.as_hex,
            "appeal_by_creator": lic.appeal_by_creator,
            "appeal_reason": lic.appeal_reason,
            "appeal_evidence_url": lic.appeal_evidence_url,
            "appeal_bond_wei": int(lic.appeal_bond),
            "appeal_decision": lic.appeal_decision,
            "appeal_bond_bps": int(lic.appeal_bond_bps),
            "appeal_window_secs": int(lic.appeal_window_secs),
            "creator": lic.creator.as_hex,
            "terms_snapshot": {
                "title": lic.work_title,
                "media_url": lic.work_media_url,
                "description": lic.work_description,
                "license_terms": lic.work_license_terms,
                "allowed_uses": lic.work_allowed_uses,
                "min_fee_wei": int(lic.work_min_fee),
                "attribution_required": lic.work_attribution_required,
                "derivatives_allowed": lic.work_derivatives_allowed,
                "work_version": int(lic.work_version),
                "config_version": int(lic.config_version),
                "platform_fee_bps": int(lic.platform_fee_bps),
                "review_fee_bps": int(lic.review_fee_bps),
                "appeal_bond_bps": int(lic.appeal_bond_bps),
                "appeal_window_secs": int(lic.appeal_window_secs),
                "fingerprint": lic.snapshot_fingerprint,
            },
            "creator_evidence": {
                "url": lic.creator_evidence_url,
                "note": lic.creator_evidence_note,
                "submitted_at": int(lic.creator_evidence_at),
            },
            "licensee_evidence": {
                "url": lic.licensee_evidence_url,
                "note": lic.licensee_evidence_note,
                "submitted_at": int(lic.licensee_evidence_at),
            },
        }
