import csv
from datetime import datetime, time
from decimal import Decimal
from gzip import open as gzip_open
from io import TextIOWrapper
from itertools import chain, count, groupby, islice
from json import load, loads
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

from xlsxwriter import Workbook

from app.backtesting.automation import CENTS, EXPORT_ROOT, INR_PER_USD, by_clock
from app.core.exceptions import InsufficientHistory
from app.strategies.btc_atm_straddle import BTC_PER_LOT, IST

RUN_FIELDS = (
    "run_id",
    "period_label",
    "start_date",
    "end_date",
    "entry_ist",
    "exit_ist",
    "exit_next_day",
    "weekday_group",
    "stop_usd",
    "take_usd",
    "stop_value",
    "stop_unit",
    "take_value",
    "take_unit",
    "lot_size",
    "step",
    "exit_step",
    "initial_capital_usd",
    "requested",
    "trades",
    "skipped",
    "wins",
    "losses",
    "breakeven",
    "win_rate",
    "gross_usd",
    "gross_inr",
    "fees_usd",
    "net_usd",
    "net_inr",
    "gross_profit_usd",
    "gross_loss_usd",
    "best_trade_usd",
    "worst_trade_usd",
    "average_usd",
    "ending_equity_usd",
    "capital_return",
    "premium_return",
    "drawdown_usd",
    "drawdown_inr",
    "profit_factor",
    "stop_loss_exits",
    "take_profit_exits",
    "scheduled_exits",
)
TRADE_FIELDS = (
    "run_id",
    "date",
    "strike",
    "estimated_btc_usd",
    "holding_minutes",
    "exit_reason",
    "leg",
    "symbol",
    "entry_timestamp_ist",
    "exit_timestamp_ist",
    "entry_price_usd",
    "entry_price_inr",
    "exit_price_usd",
    "exit_price_inr",
    "observed_exit_price_usd",
    "gross_pnl_usd",
    "gross_pnl_inr",
    "return_pct",
    "cumulative_pnl_usd",
    "equity_usd",
)
LEG_NAMES = ("CE", "PE", "Combined")
PCT_FIELDS = {"win_rate", "capital_return", "premium_return", "return_pct"}
TEXT_FIELDS = {
    "period_label",
    "weekday_group",
    "leg",
    "symbol",
    "exit_reason",
    "entry_timestamp_ist",
    "exit_timestamp_ist",
}
EXCEL_ROWS = 1_048_575
WORKBOOK_ROWS = 200_000


def records(directory, selected=None):
    with gzip_open(directory / "runs.jsonl.gz", "rt") as source:
        for line in source:
            row = loads(line)
            if selected is None or row["result"]["run_id"] == selected:
                yield row


def summaries(directory, selected):
    for record in records(directory, selected):
        yield record["result"]


def ledger(directory, selected, progress):
    for variant, configurations in groupby(
        records(directory, selected), key=lambda run: run["variant"]
    ):
        runs = list(configurations)
        with gzip_open(directory / f"variant-{variant}.json.gz", "rt") as source:
            raw = load(source)
        clocks = by_clock(raw, sorted({run["offset"] for run in runs}))
        for run in runs:
            result = run["result"]
            progress({"phase": "Writing trade logs", "current": result})
            capital = Decimal(str(result["initial_capital_usd"]))
            quantity = BTC_PER_LOT * result["lot_size"]
            cumulative = Decimal(0)
            for row in clocks[run["offset"]]:
                day, _, _, spot, strike, call, put, trade = row
                entry = datetime.fromisoformat(day + "T" + result["entry_ist"]).replace(
                    tzinfo=IST
                )
                if entry.weekday() not in run["days"]:
                    continue
                exit = datetime.fromtimestamp(trade["exit_at"], IST)
                ce_entry, pe_entry, ce_exit, pe_exit = (
                    Decimal(trade[key])
                    for key in ("call_entry", "put_entry", "call_exit", "put_exit")
                )
                cumulative += (ce_entry + pe_entry - ce_exit - pe_exit) * quantity
                for leg, symbol, opening, closing, observed in zip(
                    LEG_NAMES,
                    (call, put, ""),
                    (ce_entry, pe_entry, ce_entry + pe_entry),
                    (ce_exit, pe_exit, ce_exit + pe_exit),
                    (trade["call_exit_mark"], trade["put_exit_mark"], None),
                    strict=True,
                ):
                    pnl = (opening - closing) * quantity
                    yield {
                        "run_id": result["run_id"],
                        "date": day,
                        "strike": strike,
                        "estimated_btc_usd": spot,
                        "holding_minutes": int((exit - entry).total_seconds() // 60),
                        "exit_reason": trade["reason"],
                        "leg": leg,
                        "symbol": symbol,
                        "entry_timestamp_ist": entry.isoformat(),
                        "exit_timestamp_ist": exit.isoformat(),
                        "entry_price_usd": opening,
                        "entry_price_inr": (opening * INR_PER_USD).quantize(CENTS),
                        "exit_price_usd": closing,
                        "exit_price_inr": (closing * INR_PER_USD).quantize(CENTS),
                        "observed_exit_price_usd": observed,
                        "gross_pnl_usd": pnl.quantize(CENTS),
                        "gross_pnl_inr": (pnl * INR_PER_USD).quantize(CENTS),
                        "return_pct": (opening - closing) / opening
                        if opening > 0
                        else None,
                        "cumulative_pnl_usd": cumulative.quantize(CENTS)
                        if leg == "Combined"
                        else None,
                        "equity_usd": (capital + cumulative).quantize(CENTS)
                        if leg == "Combined"
                        else None,
                    }


def zip_csv(path, sections):
    with ZipFile(path, "w", ZIP_DEFLATED, compresslevel=3, allowZip64=True) as archive:
        for name, fields, rows in sections:
            with (
                archive.open(f"{name}.csv", "w", force_zip64=True) as raw,
                TextIOWrapper(raw, encoding="utf-8-sig", newline="") as output,
            ):
                writer = csv.DictWriter(output, fieldnames=fields, extrasaction="ignore")
                writer.writeheader()
                writer.writerows(
                    {
                        key: f"{float(value):.4%}"
                        if key in PCT_FIELDS and value is not None
                        else value
                        for key, value in row.items()
                    }
                    for row in rows
                )


def header(key):
    titles = {
        "run_id": "Run ID",
        "exit_ist": "Scheduled exit (IST)",
        "entry_ist": "Entry (IST)",
        "exit_next_day": "Exit next day",
        "step": "Entry interval (minutes)",
        "exit_step": "Exit interval (minutes)",
        "return_pct": "Return",
        "gross_usd": "Gross P&L (USD)",
        "gross_inr": "Gross P&L (INR)",
        "gross_pnl_usd": "Gross P&L (USD)",
        "gross_pnl_inr": "Gross P&L (INR)",
        "cumulative_pnl_usd": "Cumulative P&L (USD)",
    }
    if key in titles:
        return titles[key]
    words = key.split("_")
    if words[-1] in ("inr", "usd", "ist"):
        return f"{' '.join(words[:-1]).capitalize()} ({words[-1].upper()})"
    return " ".join(words).capitalize()


def write_excel(path, sections):
    with Workbook(
        path,
        {
            "constant_memory": True,
            "use_zip64": True,
            "tmpdir": str(path.parent),
            "strings_to_formulas": False,
            "strings_to_urls": False,
        },
    ) as book:
        style = book.add_format(
            {"bold": True, "font_color": "white", "bg_color": "#18332B"}
        )
        money = book.add_format({"num_format": '#,##0.00;[Red](#,##0.00);"-"'})
        price = book.add_format({"num_format": "#,##0.00######"})
        percentage = book.add_format({"num_format": "0.00%"})
        date_style = book.add_format({"num_format": "dd-mmm-yyyy"})
        time_style = book.add_format({"num_format": "hh:mm"})
        for name, fields, rows in sections:
            sheet = None
            row_number = 0
            page = 0

            def start_sheet(name, fields):
                nonlocal sheet, row_number, page
                page += 1
                sheet = book.add_worksheet(name if page == 1 else f"{name} {page}")
                sheet.freeze_panes(1, 1)
                sheet.set_row(0, 23)
                for i, key in enumerate(fields):
                    label = header(key)
                    sheet.set_column(
                        i, i, max(len(label) + 3, 36 if key in TEXT_FIELDS else 14)
                    )
                    sheet.write(0, i, label, style)
                row_number = 1

            start_sheet(name, fields)
            for row in rows:
                if row_number > EXCEL_ROWS:
                    sheet.autofilter(0, 0, row_number - 1, len(fields) - 1)
                    start_sheet(name, fields)
                for column, key in enumerate(fields):
                    value = row.get(key)
                    if value is None:
                        continue
                    if key == "date" or key.endswith("_date"):
                        sheet.write_datetime(
                            row_number,
                            column,
                            datetime.fromisoformat(value),
                            date_style,
                        )
                    elif key in ("entry_ist", "exit_ist"):
                        sheet.write_datetime(
                            row_number, column, time.fromisoformat(value), time_style
                        )
                    elif key in PCT_FIELDS:
                        sheet.write_number(row_number, column, float(value), percentage)
                    elif key.endswith(("_usd", "_inr")) or key == "strike":
                        sheet.write_number(
                            row_number,
                            column,
                            float(value),
                            price if "price" in key else money,
                        )
                    else:
                        sheet.write(row_number, column, value)
                row_number += 1
            sheet.autofilter(0, 0, row_number - 1, len(fields) - 1)


def artifact(job_id, kind, selected=None):
    suffix = f"-run-{selected}" if selected is not None else ""
    return EXPORT_ROOT / str(job_id) / f"btc-straddle{suffix}.{kind}"


def finished_artifact(job_id, kind, selected):
    path = artifact(job_id, kind, selected)
    if kind == "xlsx" and not path.is_file():
        bundle = artifact(job_id, "xlsx.zip", selected)
        if bundle.is_file():
            return bundle
    return path


def write_workbook_bundle(path, directory, selected, progress):
    with ZipFile(path, "w", allowZip64=True) as archive:
        summary = path.parent / "Configurations.xlsx"
        write_excel(
            summary, [("Configurations", RUN_FIELDS, summaries(directory, selected))]
        )
        archive.write(summary, summary.name)
        summary.unlink()
        details = iter(ledger(directory, selected, progress))
        for part in count(1):
            first = next(details, None)
            if first is None:
                break
            book = path.parent / f"Trade Log {part:03d}.xlsx"
            write_excel(
                book,
                [
                    (
                        "Trade Log",
                        TRADE_FIELDS,
                        chain((first,), islice(details, WORKBOOK_ROWS - 1)),
                    )
                ],
            )
            archive.write(book, book.name)
            book.unlink()


def create_export(job_id, kind, selected, progress):
    path = finished_artifact(job_id, kind, selected)
    if path.is_file():
        return
    if not (path.parent / "result.json").exists():
        raise InsufficientHistory("The automation results are unavailable.")
    record = (
        next(records(path.parent, selected), None) if selected is not None else None
    )
    if selected is not None and record is None:
        raise InsufficientHistory("This configuration is unavailable.")
    count = (
        record["result"]["trades"] * 3
        if record is not None
        else loads((path.parent / "result.json").read_text())["trade_log_rows"]
    )
    if kind == "xlsx" and count > WORKBOOK_ROWS:
        path = artifact(job_id, "xlsx.zip", selected)
        with TemporaryDirectory(dir=path.parent) as work:
            staged = type(path)(work) / path.name
            write_workbook_bundle(staged, path.parent, selected, progress)
            staged.replace(path)
        return
    with TemporaryDirectory(dir=path.parent) as work:
        staged = type(path)(work) / path.name
        sections = [
            ("Configurations", RUN_FIELDS, summaries(path.parent, selected)),
            ("Trade Log", TRADE_FIELDS, ledger(path.parent, selected, progress)),
        ]
        (write_excel if kind == "xlsx" else zip_csv)(staged, sections)
        staged.replace(path)
