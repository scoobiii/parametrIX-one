from tools.gt_reference.contract import validate_evidence


def valid_evidence():
    return {
        "schema_version": "1.0",
        "artifact_id": "GT-CAE-001",
        "discipline": "cae",
        "status": "UNVERIFIED",
        "input_sha256": "a" * 64,
        "output_sha256": "b" * 64,
        "source_uri": "https://example.org/source",
        "toolchain": {"name": "gmsh", "version": "4.13.1"},
        "limitations": ["uncorrelated model"],
        "independent_review": False,
    }


def test_valid_unverified_evidence_is_accepted():
    assert validate_evidence(valid_evidence()) == []


def test_non_object_is_rejected():
    assert validate_evidence([]) == ["evidence must be a JSON object"]


def test_missing_fields_and_wrong_schema_are_reported():
    result = validate_evidence({"schema_version": "2.0"})
    assert "required fields are missing" in result
    assert "schema_version must be 1.0" in result


def test_artifact_id_must_be_nonempty_string():
    item = valid_evidence()
    item["artifact_id"] = "  "
    assert "artifact_id must be a non-empty string" in validate_evidence(item)
    item["artifact_id"] = 17
    assert "artifact_id must be a non-empty string" in validate_evidence(item)


def test_discipline_and_status_enums_are_enforced():
    item = valid_evidence()
    item["discipline"] = "unknown"
    item["status"] = "MAYBE"
    result = validate_evidence(item)
    assert "discipline is not supported" in result
    assert "status must be PASS, FAIL, or UNVERIFIED" in result


def test_hashes_must_be_lowercase_sha256():
    item = valid_evidence()
    item["input_sha256"] = 123
    item["output_sha256"] = "G" * 64
    result = validate_evidence(item)
    assert "input_sha256 must be a lowercase SHA-256 hex digest" in result
    assert "output_sha256 must be a lowercase SHA-256 hex digest" in result


def test_source_uri_must_be_absolute_https():
    item = valid_evidence()
    item["source_uri"] = 42
    assert "source_uri must be a string" in validate_evidence(item)
    item["source_uri"] = "http://example.org/source"
    assert "source_uri must be an absolute HTTPS URI" in validate_evidence(item)
    item["source_uri"] = "https:///missing-host"
    assert "source_uri must be an absolute HTTPS URI" in validate_evidence(item)


def test_toolchain_must_have_name_and_version():
    item = valid_evidence()
    item["toolchain"] = []
    assert "toolchain must be an object" in validate_evidence(item)
    item["toolchain"] = {"name": " ", "version": 3}
    assert "toolchain name and version must be non-empty strings" in validate_evidence(item)


def test_limitations_must_be_nonempty_strings():
    item = valid_evidence()
    item["limitations"] = "none"
    assert "limitations must be a list" in validate_evidence(item)
    item["limitations"] = ["ok", ""]
    assert "limitations entries must be non-empty strings" in validate_evidence(item)
    item["limitations"] = [9]
    assert "limitations entries must be non-empty strings" in validate_evidence(item)


def test_pass_requires_independent_review():
    item = valid_evidence()
    item["status"] = "PASS"
    item["independent_review"] = False
    assert "PASS requires independent_review=true" in validate_evidence(item)
    item["independent_review"] = "yes"
    assert "independent_review must be boolean" in validate_evidence(item)
    item["independent_review"] = True
    assert validate_evidence(item) == []


def test_fail_and_unverified_can_be_pending_independent_review():
    item = valid_evidence()
    item["status"] = "FAIL"
    assert validate_evidence(item) == []
    item["status"] = "UNVERIFIED"
    assert validate_evidence(item) == []
