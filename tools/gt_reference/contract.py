"""GT evidence contract aligned with the independent VUC gas-turbine schema."""
from re import fullmatch

REQUIRED = {
    "schema_version", "artifact_id", "discipline", "source", "toolchain",
    "inputs_sha256", "result_sha256", "status", "limitations",
}
STATUSES = {"PASS", "FAIL", "UNVERIFIED"}
DISCIPLINES = {"CAD", "CAE", "CAM", "TEST", "MATERIALS", "INSTRUMENTATION", "CYCLE", "SAFETY", "REQUIREMENTS"}


def validate_evidence(record):
    """Return contract errors. Empty errors mean metadata-valid, never certified."""
    if not isinstance(record, dict):
        return ["record must be an object"]

    missing = sorted(REQUIRED - record.keys())
    if missing:
        return ["missing:" + key for key in missing]

    errors = []
    if record["schema_version"] != "1.0":
        errors.append("schema_version must be 1.0")
    if not isinstance(record["artifact_id"], str) or not record["artifact_id"].strip():
        errors.append("artifact_id must be a non-empty string")
    if record["discipline"] not in DISCIPLINES:
        errors.append("discipline is not supported")
    if record["status"] not in STATUSES:
        errors.append("status must be PASS, FAIL, or UNVERIFIED")

    for key in ("inputs_sha256", "result_sha256"):
        value = record[key]
        if not isinstance(value, str) or fullmatch(r"[0-9a-f]{64}", value) is None:
            errors.append(key + " must be a lowercase SHA-256 hex digest")

    source = record["source"]
    if not isinstance(source, dict) or not isinstance(source.get("uri"), str) or not source.get("uri").strip():
        errors.append("source.uri is required")

    toolchain = record["toolchain"]
    if (not isinstance(toolchain, dict)
            or not isinstance(toolchain.get("name"), str) or not toolchain.get("name").strip()
            or not isinstance(toolchain.get("version"), str) or not toolchain.get("version").strip()):
        errors.append("toolchain.name and toolchain.version are required")

    limitations = record["limitations"]
    if not isinstance(limitations, list) or not limitations:
        errors.append("limitations must be a non-empty list")

    if record["status"] == "PASS" and record.get("independent_review") is not True:
        errors.append("PASS requires independent_review=true")

    return errors
