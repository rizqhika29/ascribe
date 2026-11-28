"""Shared helpers for Ascribe direct-mode tests."""

import json
import os
import sys

# genlayer-test's direct loader keeps fd 0 open on the injected message file.
# Windows refuses to unlink an open file, so tolerate that cleanup failure.
if sys.platform == "win32":
    _real_unlink = os.unlink

    def _tolerant_unlink(path, *args, **kwargs):
        try:
            return _real_unlink(path, *args, **kwargs)
        except PermissionError:
            return None

    os.unlink = _tolerant_unlink


def to_hex(addr):
    from genlayer.types import Address

    if hasattr(addr, "as_hex"):
        return addr.as_hex
    return Address(addr).as_hex


def llm_json(payload: dict) -> str:
    """Encode a structured LLM answer the way genlayer-test expects it.

    The direct runner JSON-decodes the mocked response once before handing it
    to the contract, so the text has to be wrapped one extra time.
    """
    return json.dumps(json.dumps(payload))


def work_args(**overrides):
    args = {
        "title": "Neon Garden",
        "media_url": "https://example.com/works/neon.png",
        "description": "A generative botanical study.",
        "license_terms": "Commercial use allowed with credit. Derivatives must be licensed.",
        "allowed_uses": "commercial, editorial",
        "min_fee": 1_000,
        "attribution_required": True,
        "derivatives_allowed": False,
    }
    args.update(overrides)
    return [
        args["title"],
        args["media_url"],
        args["description"],
        args["license_terms"],
        args["allowed_uses"],
        args["min_fee"],
        args["attribution_required"],
        args["derivatives_allowed"],
    ]


def mock_llm_verdict(vm, **overrides):
    payload = {
        "within_scope": True,
        "attribution_ok": True,
        "similarity_bps": 1200,
        "compliance_bps": 9200,
        "reasoning": "Use matches the licensed scope and credit is present.",
        "required_fixes": [],
    }
    payload.update(overrides)
    vm.mock_llm(r"(?s).*ASCRIBE LICENSE REVIEW.*", llm_json(payload))
    return payload
