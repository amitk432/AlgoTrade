from contextlib import closing
from gzip import open as gzip_open
from itertools import islice
from json import loads
from typing import Literal

import duckdb

AutomationSort = Literal[
    "run_id",
    "period_label",
    "time",
    "weekday_group",
    "thresholds",
    "trades",
    "win_rate",
    "gross_usd",
    "net_usd",
    "ending_equity_usd",
    "capital_return",
    "drawdown_usd",
    "profit_factor",
]
INTEGER_FIELDS = {"run_id", "trades", "requested"}
SORT_FIELDS = {
    "time": ("entry_ist", "exit_next_day", "exit_ist"),
    "thresholds": ("stop_value", "take_value"),
    "trades": ("trades", "requested"),
}


def run_page(
    path, offset, limit, sort: AutomationSort, direction: Literal["asc", "desc"]
):
    if sort == "run_id" and direction == "asc":
        with gzip_open(path, "rt") as source:
            return [
                loads(line)["result"] for line in islice(source, offset, offset + limit)
            ]

    order = []
    for field in SORT_FIELDS.get(sort, (sort,)):
        if field in ("entry_ist", "exit_ist", "weekday_group", "period_label"):
            value = f"(result ->> '{field}')"
        elif field in ("stop_value", "take_value"):
            legacy = field.replace("_value", "_usd")
            value = f"coalesce(result ->> '{field}', result ->> '{legacy}')::DOUBLE"
        elif field == "exit_next_day":
            value = "coalesce((result ->> 'exit_next_day')::BOOLEAN, false)"
        else:
            kind = "BIGINT" if field in INTEGER_FIELDS else "DOUBLE"
            value = f"(result ->> '{field}')::{kind}"
        order.append(f"{value} {direction} NULLS LAST")
    order.append("(result ->> 'run_id')::BIGINT ASC")
    with closing(
        duckdb.connect(":memory:", config={"threads": 2, "memory_limit": "256MB"})
    ) as db:
        page = db.execute(
            f"""SELECT result FROM read_ndjson(?, columns = {{result: 'JSON'}})
                ORDER BY {", ".join(order)} LIMIT ? OFFSET ?""",
            [str(path), limit, offset],
        ).fetchall()
    return [loads(result) for (result,) in page]
