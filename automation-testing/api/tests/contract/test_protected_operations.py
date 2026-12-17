"""Check the documented bearer guard for every protected operation."""
import re

import pytest
from app.main import app

METHODS = {"get", "post", "put", "patch", "delete", "head", "options"}
OPERATIONS = [
    (method, path)
    for path, methods in sorted(app.openapi()["paths"].items())
    for method, operation in sorted(methods.items())
    if method in METHODS and operation.get("security")
]


@pytest.mark.contract
@pytest.mark.security
@pytest.mark.negative
@pytest.mark.case("TC-CONTRACT-AUTH-001", "NFR-4", "P0")
@pytest.mark.parametrize(("method", "template"), OPERATIONS, ids=[f"{m.upper()} {p}" for m, p in OPERATIONS])
def test_protected_operations_reject_missing_bearer(raw_client, method, template):
    # Path values are only routing inputs. No authority is granted.
    path = re.sub(r"{[^}]+}", "1", template)
    result = raw_client.request(method, path, follow_redirects=False)
    assert result.status_code in {401, 403}
    assert isinstance(result.json()["detail"], str)
