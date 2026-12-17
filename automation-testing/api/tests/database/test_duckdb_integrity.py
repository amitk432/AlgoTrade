import json
from pathlib import Path

import duckdb
import pytest

pytestmark = pytest.mark.requires_full_dataset

OPTIONS_DIR = Path(__file__).resolve().parents[4] / "options-data"


@pytest.mark.database
@pytest.mark.historical_fidelity
def test_duckdb_archives_read_only_and_valid():
    trades_db = OPTIONS_DIR / "trades.duckdb"
    if not trades_db.is_file():
        pytest.skip("Full options-data/trades.duckdb not mounted in this environment")
    conn = duckdb.connect(str(trades_db), read_only=True)
    try:
        null_prices = conn.execute("SELECT COUNT(*) FROM ticks WHERE price IS NULL OR price <= 0").fetchone()[0]
        assert null_prices == 0
    finally:
        conn.close()


@pytest.mark.database
def test_completeness_report_schema_present():
    report = OPTIONS_DIR / "completeness_report.json"
    if not report.is_file():
        pytest.skip("completeness_report.json not present")
    data = json.loads(report.read_text())
    assert data["total_real_option_ticks"] > 0
    assert data["total_1m_bars"] > 0
