from gzip import open as gzip_open
from json import dumps

from app.services.automation_results import run_page


def test_sort_orders_all_runs_before_paginating(tmp_path):
    path = tmp_path / "runs.jsonl.gz"
    with gzip_open(path, "wt") as output:
        for run_id, gross in enumerate([0, None, 10, -4, 10, 25], 1):
            output.write(
                dumps({"result": {"run_id": run_id, "gross_usd": gross}}) + "\n"
            )

    for direction, expected in (
        ("asc", [4, 1, 3, 5, 6, 2]),
        ("desc", [6, 3, 5, 1, 4, 2]),
    ):
        run_ids = [
            row["run_id"]
            for offset in (0, 2, 4)
            for row in run_page(path, offset, 2, "gross_usd", direction)
        ]
        assert run_ids == expected
