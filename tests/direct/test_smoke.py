from conftest import to_hex, work_args


def test_deploys_and_registers_work(direct_vm, direct_deploy, direct_alice):
    contract = direct_deploy("contracts/ascribe.py")
    direct_vm.sender = direct_alice

    work_id = contract.register_work(*work_args())
    assert work_id == "work_1"

    work = contract.get_work(work_id)
    assert work["title"] == "Neon Garden"
    assert work["creator"] == to_hex(direct_alice)
    assert work["min_fee_wei"] == 1_000
    assert work["licenses_granted"] == 0

    stats = contract.get_stats()
    assert stats["works"] == 1
