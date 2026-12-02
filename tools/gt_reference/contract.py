"""Fail-closed evidence envelope validator for GT-IND-1-10MW.

This validates evidence metadata only. It does not validate physics, certify hardware,
or authorize manufacturing or testing.
"""
from re import fullmatch
from urllib.parse import urlparse

STATUSES = {"PASS", "FAIL", "UNVERIFIED"}
DISCIPLINES = {"requirements", "cycle", "cad", "cae", "cam", "materials", "safety", "test"}
HASH_PATTERN = r"[0-9a-f]{64}"


def validate_evidence(document):
    """Return a list of contract violations; an empty list means metadata is well-formed."""
    if not isinstance(document, dict):
        return ["evidence must be a JSON object"]

    errors = []
    required = {
        "schema_version", "artifact_id", "discipline", "status",
        "input_sha256", "output_sha256", "source_uri", "toolchain",
        "limitations", "independent_review",
    }
    if not required.issubset(document):
        errors.append("required fields are missing")

    if document.get("schema_version") != "1.0":
        errors.append("schema_version must be 1.0")

    artifact_id = document.get("artifact_id")
    if not isinstance(artifact_id, str) or not artifact_id.strip():
        errors.append("artifact_id must be a non-empty string")

    if document.get("discipline") not in DISCIPLINES:
        errors.append("discipline is not supported")

    status = document.get("status")
    if status not in STATUSES:
        errors.append("status must be PASS, FAIL, or UNVERIFIED")

    for field in ("input_sha256", "output_sha256"):
        value = document.get(field)
        if not isinstance(value, str) or fullmatch(HASH_PATTERN, value) is None:
            errors.append(field + " must be a lowercase SHA-256 hex digest")

    source_uri = document.get("source_uri")
    if not isinstance(source_uri, str):
        errors.append("source_uri must be a string")
    else:
        parsed = urlparse(source_uri)
        if parsed.scheme != "https" or not parsed.netloc:
            errors.append("source_uri must be an absolute HTTPS URI")

    toolchain = document.get("toolchain")
    if not isinstance(toolchain, dict):
        errors.append("toolchain must be an object")
    elif any(not isinstance(toolchain.get(key), str) or not toolchain.get(key).strip()
             for key in ("name", "version")):
        errors.append("toolchain name and version must be non-empty strings")

    limitations = document.get("limitations")
    if not isinstance(limitations, list):
        errors.append("limitations must be a list")
    elif any(not isinstance(item, str) or not item.strip() for item in limitations):
        errors.append("limitations entries must be non-empty strings")

    independent_review = document.get("independent_review")
    if not isinstance(independent_review, bool):
        errors.append("independent_review must be boolean")
    elif status == "PASS" and not independent_review:
        errors.append("PASS requires independent_review=true")

    return errors
