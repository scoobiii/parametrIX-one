from tools.gt_reference.contract import validate_evidence


def record():
    return {
        "schema_version": "1.0",
        "artifact_id": "GT-DEMO-001",
        "discipline": "CAE",
        "source": {"uri": "https://example.org/model"},
        "toolchain": {"name": "reference-solver", "version": "0.0-test"},
        "inputs_sha256": "a" * 64,
        "result_sha256": "b" * 64,
        "status": "UNVERIFIED",
        "limitations": ["synthetic fixture; not a physical test"],
    }


def test_valid_record():
    assert validate_evidence(record()) == []


def test_non_object():
    assert validate_evidence([]) == ["record must be an object"]


def test_missing_fields_are_reported():
    errors = validate_evidence({})
    assert errors
    assert all(error.startswith("missing:") for error in errors)


def test_schema_and_enum_validation():
    item = record()
    item.update(schema_version="2", discipline="MAGIC", status="MAYBE")
    errors = validate_evidence(item)
    assert "schema_version must be 1.0" in errors
    assert "discipline is not supported" in errors
    assert "status must be PASS, FAIL, or UNVERIFIED" in errors


def test_artifact_id_type_and_empty_value():
    item = record()
    item["artifact_id"] = 7
    assert "artifact_id must be a non-empty string" in validate_evidence(item)
    item["artifact_id"] = "  "
    assert "artifact_id must be a non-empty string" in validate_evidence(item)


def test_hashes_are_lowercase_sha256():
    item = record()
    item["inputs_sha256"] = None
    item["result_sha256"] = "Z" * 64
    errors = validate_evidence(item)
    assert "inputs_sha256 must be a lowercase SHA-256 hex digest" in errors
    assert "result_sha256 must be a lowercase SHA-256 hex digest" in errors


def test_source_uri_is_required_and_typed():
    item = record()
    item["source"] = "not-an-object"
    assert "source.uri is required" in validate_evidence(item)
    item["source"] = {}
    assert "source.uri is required" in validate_evidence(item)
    item["source"] = {"uri": 3}
    assert "source.uri is required" in validate_evidence(item)
    item["source"] = {"uri": "  "}
    assert "source.uri is required" in validate_evidence(item)


def test_toolchain_fields_are_required_and_typed():
    item = record()
    item["toolchain"] = "not-an-object"
    assert "toolchain.name and toolchain.version are required" in validate_evidence(item)
    item["toolchain"] = {"name": "solver"}
    assert "toolchain.name and toolchain.version are required" in validate_evidence(item)
    item["toolchain"] = {"name": 3, "version": "1"}
    assert "toolchain.name and toolchain.version are required" in validate_evidence(item)
    item["toolchain"] = {"name": "solver", "version": " "}
    assert "toolchain.name and toolchain.version are required" in validate_evidence(item)


def test_limitations_must_be_nonempty_list():
    item = record()
    item["limitations"] = "none"
    assert "limitations must be a non-empty list" in validate_evidence(item)
    item["limitations"] = []
    assert "limitations must be a non-empty list" in validate_evidence(item)


def test_pass_requires_independent_review():
    item = record()
    item["status"] = "PASS"
    assert "PASS requires independent_review=true" in validate_evidence(item)
    item["independent_review"] = True
    assert validate_evidence(item) == []


def test_fail_and_unverified_do_not_claim_review():
    item = record()
    item["status"] = "FAIL"
    assert validate_evidence(item) == []
    item["status"] = "UNVERIFIED"
    assert validate_evidence(item) == []
