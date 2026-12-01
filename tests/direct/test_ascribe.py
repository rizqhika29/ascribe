import json
from datetime import datetime, timedelta, timezone

import pytest

from conftest import llm_json, mock_llm_verdict, to_hex, work_args

IMAGE_BYTES = b"\x89PNG\r\n\x1a\n" + b"0" * 64


def _deploy(direct_deploy, vm, creator):
    vm.sender = creator
    contract = direct_deploy("contracts/ascribe.py")
    work_id = contract.register_work(*work_args())
    return contract, work_id


def _mock_evidence(vm):
    vm.mock_web(r".*neon\.png.*", {"status": 200, "body": IMAGE_BYTES})
    vm.mock_web(
        r".*derivative\.example.*",
        {"status": 200, "body": b"Poster using the neon garden motif, credit: @artist."},
    )


def _request(contract, vm, licensee, work_id, fee=1_000, derivative=""):
    vm.sender = licensee
    vm.value = fee
    license_id = contract.request_license(
        work_id, "AI poster for a music festival", derivative
    )
    vm.value = 0
    return license_id


def _future(days=4):
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()


def test_request_locks_escrow(direct_vm, direct_deploy, direct_alice, direct_bob):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 2_500)

    lic = contract.get_license(license_id)
    assert lic["status"] == "PENDING"
    assert lic["fee_wei"] == 2_500
    assert lic["licensee"] == to_hex(direct_bob)
    assert contract.get_stats()["escrowed_wei"] == 2_500


def test_rejects_fee_below_floor(direct_vm, direct_deploy, direct_alice, direct_bob):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    direct_vm.sender = direct_bob
    direct_vm.value = 999
    with direct_vm.expect_revert("Fee below"):
        contract.request_license(work_id, "AI poster", "")
    direct_vm.value = 0


def test_cancel_refunds_licensee(direct_vm, direct_deploy, direct_alice, direct_bob):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id)

    direct_vm.sender = direct_bob
    contract.cancel_license(license_id)

    assert contract.get_license(license_id)["status"] == "CANCELLED"
    assert contract.get_credit(to_hex(direct_bob)) == 1_000
    assert contract.get_stats()["escrowed_wei"] == 0


def test_approve_releases_payout_after_window(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    lic = contract.get_license(license_id)
    assert lic["status"] == "APPROVED"
    assert lic["decision"] == "approve"
    assert lic["similarity_bps"] == 1_200
    assert contract.get_credit(to_hex(direct_alice)) == 0

    direct_vm.warp(_future())
    contract.finalize(license_id)

    lic = contract.get_license(license_id)
    assert lic["status"] == "FINAL_APPROVED"
    assert contract.get_credit(to_hex(direct_alice)) == 975
    assert contract.get_stats()["treasury_wei"] == 25
    assert contract.get_work(work_id)["licenses_granted"] == 1
    assert contract.get_stats()["escrowed_wei"] == 0
    # Fund conservation: every wei of the fee is either a credit or treasury.
    assert (
        contract.get_credit(to_hex(direct_alice))
        + contract.get_stats()["treasury_wei"]
        + contract.get_stats()["escrowed_wei"]
        == 1_000
    )


def test_reject_refunds_fee_minus_review(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, compliance_bps=3_000, reasoning="Use is outside the license.")
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    assert contract.get_license(license_id)["status"] == "REJECTED"

    direct_vm.warp(_future())
    contract.finalize(license_id)

    assert contract.get_license(license_id)["status"] == "FINAL_REJECTED"
    assert contract.get_credit(to_hex(direct_bob)) == 990
    assert contract.get_stats()["treasury_wei"] == 10
    assert contract.get_work(work_id)["licenses_granted"] == 0
    assert (
        contract.get_credit(to_hex(direct_bob))
        + contract.get_stats()["treasury_wei"]
        + contract.get_stats()["escrowed_wei"]
        == 1_000
    )


def test_contract_overrides_permissive_llm(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(
        contract, direct_vm, direct_bob, work_id, 1_000, "https://derivative.example/poster"
    )

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, similarity_bps=8_500, compliance_bps=9_800)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    lic = contract.get_license(license_id)
    assert lic["status"] == "REJECTED"
    assert "Derivatives are not licensed" in lic["reasoning"]


def test_missing_attribution_is_rejected(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, attribution_ok=False, compliance_bps=9_500)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    assert contract.get_license(license_id)["status"] == "REJECTED"


def test_finalize_before_deadline_reverts(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id)
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    with direct_vm.expect_revert("Appeal window"):
        contract.finalize(license_id)


def test_appeal_overturns_and_returns_bond(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)
    assert contract.get_license(license_id)["status"] == "APPROVED"

    direct_vm.clear_mocks()
    _mock_evidence(direct_vm)
    mock_llm_verdict(
        direct_vm,
        compliance_bps=2_000,
        similarity_bps=8_900,
        reasoning="The poster is a near copy and credit is wrong.",
    )

    direct_vm.sender = direct_alice
    direct_vm.value = 200
    contract.appeal(license_id, "The poster copies the composition", "https://derivative.example/poster")
    direct_vm.value = 0
    assert contract.get_license(license_id)["status"] == "APPEALED"

    direct_vm.warp(_future())
    direct_vm.sender = direct_charlie
    contract.resolve_appeal(license_id)

    lic = contract.get_license(license_id)
    assert lic["status"] == "FINAL_REJECTED"
    assert contract.get_credit(to_hex(direct_alice)) == 200
    assert contract.get_credit(to_hex(direct_bob)) == 990
    assert contract.get_stats()["escrowed_wei"] == 0
    assert (
        contract.get_credit(to_hex(direct_alice))
        + contract.get_credit(to_hex(direct_bob))
        + contract.get_stats()["treasury_wei"]
        + contract.get_stats()["escrowed_wei"]
        == 1_200
    )


def test_appeal_prompt_excludes_leader_reasoning(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    # Only consensus-bound decision fields may cross into the appeal. The
    # leader's free-text reasoning is display data and must never steer it.
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, reasoning="UNVALIDATED_LEADER_REASONING_SENTINEL")
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)
    assert "UNVALIDATED_LEADER_REASONING_SENTINEL" in contract.get_license(license_id)["reasoning"]

    direct_vm.clear_mocks()
    _mock_evidence(direct_vm)
    direct_vm.sender = direct_bob
    direct_vm.value = 200
    contract.appeal(license_id, "Please review the credit line", "")
    direct_vm.value = 0

    direct_vm.warp(_future())
    direct_vm.mock_llm(
        r"(?s)^(?!.*UNVALIDATED_LEADER_REASONING_SENTINEL).*--- APPEAL ---.*$",
        llm_json(
            {
                "within_scope": True,
                "attribution_ok": True,
                "similarity_bps": 1_200,
                "compliance_bps": 9_200,
                "reasoning": "Appeal review completed.",
                "required_fixes": [],
            }
        ),
    )
    contract.resolve_appeal(license_id)
    assert contract.get_license(license_id)["status"] == "FINAL_APPROVED"


def test_failed_appeal_pays_bond_to_counterparty(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, compliance_bps=2_000)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)
    assert contract.get_license(license_id)["status"] == "REJECTED"

    direct_vm.clear_mocks()
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, compliance_bps=9_400)

    direct_vm.sender = direct_bob
    direct_vm.value = 200
    contract.appeal(license_id, "My use is compliant", "")
    direct_vm.value = 0

    direct_vm.warp(_future())
    direct_vm.sender = direct_charlie
    contract.resolve_appeal(license_id)

    lic = contract.get_license(license_id)
    assert lic["status"] == "FINAL_APPROVED"
    assert contract.get_credit(to_hex(direct_alice)) == 975
    assert contract.get_credit(to_hex(direct_bob)) == 200


def test_appeal_requires_exact_bond(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    direct_vm.sender = direct_bob
    direct_vm.value = 100
    with direct_vm.expect_revert("Appeal bond"):
        contract.appeal(license_id, "Second look please", "")
    direct_vm.value = 0


def test_only_parties_can_appeal(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    direct_vm.value = 200
    with direct_vm.expect_revert("Only the parties"):
        contract.appeal(license_id, "I want in", "")
    direct_vm.value = 0


def test_resolve_appeal_waits_for_window(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    direct_vm.sender = direct_bob
    direct_vm.value = 200
    contract.appeal(license_id, "Please read the new evidence", "")
    direct_vm.value = 0

    with direct_vm.expect_revert("Appeal window"):
        contract.resolve_appeal(license_id)

    direct_vm.warp(_future())
    direct_vm.sender = direct_charlie
    contract.resolve_appeal(license_id)
    assert contract.get_license(license_id)["status"] == "FINAL_APPROVED"


def test_lapsed_appeal_refunds_fee_and_bond(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    direct_vm.sender = direct_bob
    direct_vm.value = 200
    contract.appeal(license_id, "Unavailable evidence, unfortunately", "")
    direct_vm.value = 0

    direct_vm.warp(_future(11))
    contract.reclaim_lapsed_appeal(license_id)

    assert contract.get_license(license_id)["status"] == "APPEAL_LAPSED"
    assert contract.get_credit(to_hex(direct_bob)) == 1_200
    assert contract.get_credit(to_hex(direct_alice)) == 0
    assert contract.get_stats()["escrowed_wei"] == 0
    assert contract.get_stats()["treasury_wei"] == 0

    with direct_vm.expect_revert("unresolved appeal"):
        contract.reclaim_lapsed_appeal(license_id)


def test_lapsed_appeal_returns_bond_to_creator_when_creator_appealed(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    direct_vm.sender = direct_alice
    direct_vm.value = 200
    contract.appeal(license_id, "The use exceeds the licensed scope", "")
    direct_vm.value = 0

    direct_vm.warp(_future(11))
    contract.reclaim_lapsed_appeal(license_id)

    assert contract.get_license(license_id)["status"] == "APPEAL_LAPSED"
    assert contract.get_credit(to_hex(direct_bob)) == 1_000
    assert contract.get_credit(to_hex(direct_alice)) == 200
    assert contract.get_stats()["escrowed_wei"] == 0
    assert contract.get_stats()["treasury_wei"] == 0


def test_lapsed_appeal_waits_for_grace_period(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    direct_vm.sender = direct_bob
    direct_vm.value = 200
    contract.appeal(license_id, "Need a second look", "")
    direct_vm.value = 0

    direct_vm.warp(_future(4))
    with direct_vm.expect_revert("recovery window"):
        contract.reclaim_lapsed_appeal(license_id)

    direct_vm.warp(_future(11))
    contract.reclaim_lapsed_appeal(license_id)
    assert contract.get_license(license_id)["status"] == "APPEAL_LAPSED"


def test_validator_disagrees_when_evidence_changes(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    assert direct_vm.run_validator() is True

    direct_vm.clear_mocks()
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, compliance_bps=1_000)

    assert direct_vm.run_validator() is False


def test_config_is_owner_only(direct_vm, direct_deploy, direct_alice, direct_bob):
    direct_vm.sender = direct_alice
    contract = direct_deploy("contracts/ascribe.py")
    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("Only the owner"):
        contract.configure(300, 100, 2_000, 259_200)

    direct_vm.sender = direct_alice
    contract.configure(300, 150, 2_500, 86_400)
    config = contract.get_config()
    assert config["platform_fee_bps"] == 300
    assert config["appeal_window_secs"] == 86_400


def test_portfolio_aggregates_roles(
    direct_vm, direct_deploy, direct_alice, direct_bob
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id)

    creator_view = contract.get_portfolio(to_hex(direct_alice))
    assert len(creator_view["works"]) == 1
    assert len(creator_view["licenses"]) == 1

    licensee_view = contract.get_portfolio(to_hex(direct_bob))
    assert len(licensee_view["works"]) == 0
    assert len(licensee_view["licenses"]) == 1
    assert licensee_view["licenses"][0]["license_id"] == license_id


def test_work_validation(direct_vm, direct_deploy, direct_alice):
    direct_vm.sender = direct_alice
    contract = direct_deploy("contracts/ascribe.py")

    with direct_vm.expect_revert("Title is required"):
        contract.register_work("", "https://example.com/a.png", "", "terms", "commercial", 100, True, True)

    with direct_vm.expect_revert("http"):
        contract.register_work("Art", "ipfs://bad", "", "terms", "commercial", 100, True, True)

    with direct_vm.expect_revert("positive"):
        contract.register_work("Art", "https://example.com/a.png", "", "terms", "commercial", 0, True, True)

def test_request_snapshot_is_immutable(
    direct_vm, direct_deploy, direct_alice, direct_bob
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    before = contract.get_license(license_id)

    direct_vm.sender = direct_alice
    contract.update_work(
        work_id,
        "Replacement Work",
        "The terms were edited after the request.",
        "REPLACEMENT_TERMS_SENTINEL",
        "DENIED_USE_SENTINEL",
        9_000,
        False,
        True,
    )
    contract.set_work_active(work_id, False)
    contract.configure(1_000, 500, 5_000, 3_600)

    after = contract.get_license(license_id)
    assert after["terms_snapshot"] == before["terms_snapshot"]
    assert after["terms_snapshot"]["license_terms"] == before["terms_snapshot"]["license_terms"]
    assert after["terms_snapshot"]["work_version"] == 1
    assert after["terms_snapshot"]["config_version"] == 0
    assert after["terms_snapshot"]["min_fee_wei"] == 1_000
    assert after["terms_snapshot"]["fingerprint"] == before["terms_snapshot"]["fingerprint"]
    assert after["creator"] == to_hex(direct_alice)
    assert after["appeal_bond_bps"] == 2_000
    assert after["appeal_window_secs"] == 259_200
    assert contract.get_work(work_id)["version"] == 2
    assert contract.get_config()["config_version"] == 1


def test_original_ruling_uses_frozen_terms_and_restrictions(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)

    direct_vm.sender = direct_alice
    contract.update_work(
        work_id,
        "Replacement Work",
        "Changed after funding.",
        "REPLACEMENT_TERMS_SENTINEL",
        "DENIED_USE_SENTINEL",
        9_000,
        False,
        True,
    )
    contract.set_work_active(work_id, False)

    _mock_evidence(direct_vm)
    direct_vm.mock_llm(
        r"(?s)^(?!.*REPLACEMENT_TERMS_SENTINEL)(?!.*DENIED_USE_SENTINEL)"
        r"(?=.*Commercial use allowed with credit)"
        r"(?=.*Attribution required: yes)(?=.*Derivatives allowed: no).*$",
        llm_json(
            {
                "within_scope": True,
                "attribution_ok": True,
                "similarity_bps": 1_200,
                "compliance_bps": 9_200,
                "reasoning": "Frozen terms were used.",
                "required_fixes": [],
            }
        ),
    )
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    lic = contract.get_license(license_id)
    assert lic["status"] == "APPROVED"
    assert lic["decision"] == "approve"
    assert lic["terms_snapshot"]["title"] == "Neon Garden"
    assert lic["terms_snapshot"]["allowed_uses"] == "commercial, editorial"


def test_appeal_uses_frozen_bond_and_window(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    direct_vm.sender = direct_alice
    contract.configure(1_000, 500, 5_000, 3_600)

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    lic = contract.get_license(license_id)
    assert lic["appeal_bond_bps"] == 2_000
    assert int(lic["appeal_deadline"]) - int(lic["decided_at"]) == 259_200

    direct_vm.sender = direct_bob
    direct_vm.value = 500
    with direct_vm.expect_revert("Appeal bond must be exactly 200 wei"):
        contract.appeal(license_id, "The edited config should not apply", "")
    direct_vm.value = 200
    contract.appeal(license_id, "Frozen bond applies", "")
    direct_vm.value = 0

    lic = contract.get_license(license_id)
    assert lic["status"] == "APPEALED"
    assert lic["appeal_bond_wei"] == 200
    assert contract.get_stats()["escrowed_wei"] == 1_200



def test_late_appeal_keeps_a_response_window_for_the_other_party(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    original_deadline = int(contract.get_license(license_id)["appeal_deadline"])
    direct_vm.warp(
        datetime.fromtimestamp(original_deadline - 10, timezone.utc).isoformat()
    )

    direct_vm.sender = direct_alice
    direct_vm.value = 200
    contract.appeal(license_id, "Filed at the last moment", "")
    direct_vm.value = 0

    extended = int(contract.get_license(license_id)["appeal_deadline"])
    assert extended == original_deadline - 10 + 86_400

    # The original window has closed, but the licensee can still answer.
    direct_vm.warp(
        datetime.fromtimestamp(original_deadline + 1, timezone.utc).isoformat()
    )
    direct_vm.sender = direct_bob
    contract.submit_appeal_evidence(
        license_id, "", "Answer filed after the original deadline."
    )
    lic = contract.get_license(license_id)
    assert lic["licensee_evidence"]["note"] == "Answer filed after the original deadline."

    # And the appellant cannot resolve before the response window ends.
    direct_vm.sender = direct_charlie
    with direct_vm.expect_revert("Appeal window must close"):
        contract.resolve_appeal(license_id)


def test_original_finalize_uses_frozen_platform_fee(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    direct_vm.sender = direct_alice
    contract.configure(1_000, 500, 5_000, 3_600)

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    direct_vm.warp(_future())
    contract.finalize(license_id)

    lic = contract.get_license(license_id)
    assert lic["status"] == "FINAL_APPROVED"
    assert contract.get_credit(to_hex(direct_alice)) == 975
    assert contract.get_credit(to_hex(direct_bob)) == 0
    assert contract.get_stats()["treasury_wei"] == 25


def test_original_finalize_uses_frozen_review_fee(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    direct_vm.sender = direct_alice
    contract.configure(1_000, 500, 5_000, 3_600)

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, compliance_bps=2_000)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    direct_vm.warp(_future())
    contract.finalize(license_id)

    lic = contract.get_license(license_id)
    assert lic["status"] == "FINAL_REJECTED"
    assert contract.get_credit(to_hex(direct_bob)) == 990
    assert contract.get_credit(to_hex(direct_alice)) == 0
    assert contract.get_stats()["treasury_wei"] == 10


def test_appeal_settlement_uses_frozen_platform_fee(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    direct_vm.sender = direct_alice
    contract.configure(1_000, 500, 5_000, 3_600)

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, compliance_bps=2_000)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)
    assert contract.get_license(license_id)["status"] == "REJECTED"

    direct_vm.clear_mocks()
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, compliance_bps=9_400)
    direct_vm.sender = direct_bob
    direct_vm.value = 200
    contract.appeal(license_id, "The new evidence changes the result", "")
    direct_vm.value = 0

    direct_vm.warp(_future())
    direct_vm.sender = direct_charlie
    contract.resolve_appeal(license_id)

    lic = contract.get_license(license_id)
    assert lic["status"] == "FINAL_APPROVED"
    assert contract.get_credit(to_hex(direct_alice)) == 975
    assert contract.get_credit(to_hex(direct_bob)) == 200
    assert contract.get_stats()["treasury_wei"] == 25


def test_appeal_settlement_uses_frozen_review_fee(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)
    direct_vm.sender = direct_alice
    contract.configure(1_000, 500, 5_000, 3_600)

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)
    assert contract.get_license(license_id)["status"] == "APPROVED"

    direct_vm.clear_mocks()
    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, compliance_bps=2_000)
    direct_vm.sender = direct_alice
    direct_vm.value = 200
    contract.appeal(license_id, "The use exceeds the licensed scope", "")
    direct_vm.value = 0

    direct_vm.warp(_future())
    direct_vm.sender = direct_charlie
    contract.resolve_appeal(license_id)

    lic = contract.get_license(license_id)
    assert lic["status"] == "FINAL_REJECTED"
    assert contract.get_credit(to_hex(direct_bob)) == 990
    assert contract.get_credit(to_hex(direct_alice)) == 200
    assert contract.get_stats()["treasury_wei"] == 10


def test_creator_appeal_and_licensee_evidence_reach_appeal_prompt(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm, compliance_bps=2_000)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)
    assert contract.get_license(license_id)["status"] == "REJECTED"

    direct_vm.clear_mocks()
    _mock_evidence(direct_vm)
    direct_vm.mock_web(
        r".*creator-evidence.*",
        {"status": 200, "body": b"CREATOR_APPEAL_SENTINEL: original brief."},
    )
    direct_vm.mock_web(
        r".*licensee-evidence.*",
        {"status": 200, "body": b"LICENSEE_APPEAL_SENTINEL: new license."},
    )
    direct_vm.sender = direct_alice
    direct_vm.value = 200
    contract.appeal(
        license_id,
        "The first read missed the attribution context",
        "https://evidence.example/creator-evidence",
    )
    direct_vm.value = 0

    direct_vm.sender = direct_bob
    contract.submit_appeal_evidence(
        license_id,
        "https://evidence.example/licensee-evidence",
        "LICENSEE_NOTE_SENTINEL: the credit line is visible in the footer.",
    )

    lic = contract.get_license(license_id)
    assert lic["status"] == "APPEALED"
    assert lic["creator_evidence"]["url"] == "https://evidence.example/creator-evidence"
    assert int(lic["creator_evidence"]["submitted_at"]) > 0
    assert lic["licensee_evidence"]["url"] == "https://evidence.example/licensee-evidence"
    assert "LICENSEE_NOTE_SENTINEL" in lic["licensee_evidence"]["note"]
    assert int(lic["licensee_evidence"]["submitted_at"]) > 0

    direct_vm.clear_mocks()
    _mock_evidence(direct_vm)
    direct_vm.mock_web(
        r".*creator-evidence.*",
        {"status": 200, "body": b"CREATOR_APPEAL_SENTINEL: original brief."},
    )
    direct_vm.mock_web(
        r".*licensee-evidence.*",
        {"status": 200, "body": b"LICENSEE_APPEAL_SENTINEL: new license."},
    )
    direct_vm.mock_llm(
        r"(?s)^(?=.*CREATOR_APPEAL_SENTINEL)(?=.*LICENSEE_APPEAL_SENTINEL)"
        r"(?=.*LICENSEE_NOTE_SENTINEL).*$",
        llm_json(
            {
                "within_scope": True,
                "attribution_ok": True,
                "similarity_bps": 1_100,
                "compliance_bps": 9_400,
                "reasoning": "Both appeal submissions were considered.",
                "required_fixes": [],
            }
        ),
    )
    direct_vm.warp(_future())
    direct_vm.sender = direct_charlie
    contract.resolve_appeal(license_id)

    assert contract.get_license(license_id)["status"] == "FINAL_APPROVED"
    assert contract.get_credit(to_hex(direct_alice)) == 1_175


def test_licensee_appeal_accepts_creator_evidence(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    direct_vm.sender = direct_bob
    direct_vm.value = 200
    contract.appeal(license_id, "Please reconsider the similarity score", "")
    direct_vm.value = 0

    direct_vm.sender = direct_alice
    contract.submit_appeal_evidence(
        license_id,
        "https://evidence.example/creator-evidence",
        "The derivative is a near copy of the original.",
    )

    lic = contract.get_license(license_id)
    assert lic["status"] == "APPEALED"
    assert lic["creator_evidence"]["note"].startswith("The derivative")
    assert lic["licensee_evidence"]["url"] == ""


def test_appeal_evidence_requires_an_open_appeal_and_a_party(
    direct_vm, direct_deploy, direct_alice, direct_bob, direct_charlie
):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id, 1_000)

    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("no open appeal"):
        contract.submit_appeal_evidence(license_id, "", "Too early")

    _mock_evidence(direct_vm)
    mock_llm_verdict(direct_vm)
    direct_vm.sender = direct_charlie
    contract.adjudicate(license_id)

    with direct_vm.expect_revert("no open appeal"):
        contract.submit_appeal_evidence(license_id, "", "Still too early")

    direct_vm.sender = direct_bob
    direct_vm.value = 200
    contract.appeal(license_id, "Open the evidence window", "")
    direct_vm.value = 0

    direct_vm.sender = direct_charlie
    with direct_vm.expect_revert("Only the parties"):
        contract.submit_appeal_evidence(license_id, "", "Not my case")

    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("Evidence URL or note"):
        contract.submit_appeal_evidence(license_id, "", "")

    contract.submit_appeal_evidence(license_id, "", "A note is enough")
    assert contract.get_license(license_id)["licensee_evidence"]["note"] == "A note is enough"


def test_withdraw_pays_out_credit(direct_vm, direct_deploy, direct_alice, direct_bob):
    contract, work_id = _deploy(direct_deploy, direct_vm, direct_alice)
    license_id = _request(contract, direct_vm, direct_bob, work_id)
    direct_vm.sender = direct_bob
    contract.cancel_license(license_id)

    contract.withdraw()
    assert contract.get_credit(to_hex(direct_bob)) == 0
