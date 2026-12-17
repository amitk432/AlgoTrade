import sqlite3

import pytest
from app.db.database import engine


@pytest.mark.database
@pytest.mark.case("TC-DB-001", "BR-DB-01", "P1")
def test_current_model_schema_keeps_email_preferences_and_drops_retired_credentials():
    with sqlite3.connect(engine.url.database) as connection:
        columns = {row[1] for row in connection.execute("PRAGMA table_info(users)")}
        assert {"email", "smtp_enabled", "digest_time_ist", "delta_key_encrypted"} <= columns
        assert not columns & {"smtp_host", "smtp_password_encrypted", "smtp_user"}
        assert connection.execute("PRAGMA integrity_check").fetchone() == ("ok",)
