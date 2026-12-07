"""Instrument registry: contract specs fetched from Delta's public product catalog, persisted with provenance.

Specs are effective-dated snapshots (retrieved_at). The catalog only exposes *current* terms, so any backtest
period before the first snapshot runs on assumed-unchanged terms; results record which snapshot they used.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import httpx

from app.core.config import settings

CATALOG_URL = "https://api.india.delta.exchange/v2/products/{symbol}"
GST_ON_FEES = Decimal("0.18")  # delta.exchange/fees: "18% GST is applicable on trading fees"
SPEC_MAX_AGE = timedelta(days=7)  # older specs block paper/live use until refreshed

# Instruments the Gold workspace knows about. Only verified perpetuals; options on XAUT exist but are not modelled.
GOLD_SYMBOLS = ("XAUTUSD", "XAUUSD", "PAXGUSD")


def _xauusd_spec() -> InstrumentSpec:
    """Built-in spot/CFD Gold spec for Dukascopy & XM MT5 XAUUSD historical archives."""
    now = datetime.now(UTC)
    return InstrumentSpec(
        symbol="XAUUSD",
        product_id=0,
        description="Spot Gold vs USD (Dukascopy / XM MT5 Historical Feed)",
        contract_type="perpetual_futures",
        notional_type="vanilla",
        is_quanto=False,
        underlying="XAU",
        quoting="USD",
        settling="USD",
        contract_value=Decimal("0.01"),
        tick_size=Decimal("0.01"),
        maker_fee_rate=Decimal("0.0002"),
        taker_fee_rate=Decimal("0.0004"),
        default_leverage=Decimal(50),
        initial_margin_pct=Decimal(2),
        maintenance_margin_pct=Decimal(1),
        position_size_limit=1_000_000,
        price_band_pct=Decimal(5),
        funding_method="none",
        spot_index="XAUUSD",
        launch_time=datetime(2020, 1, 1, tzinfo=UTC),
        state="live",
        trading_status="operational",
        retrieved_at=now,
        source="local://dukascopy-xauusd",
    )


@dataclass(frozen=True)
class InstrumentSpec:
    symbol: str
    product_id: int
    description: str
    contract_type: str
    notional_type: str  # "vanilla" = linear; anything else is rejected
    is_quanto: bool
    underlying: str
    quoting: str
    settling: str
    contract_value: Decimal  # underlying units per contract
    tick_size: Decimal
    maker_fee_rate: Decimal  # fraction of notional, before GST
    taker_fee_rate: Decimal
    default_leverage: Decimal
    initial_margin_pct: Decimal
    maintenance_margin_pct: Decimal
    position_size_limit: int
    price_band_pct: Decimal
    funding_method: str
    spot_index: str
    launch_time: datetime
    state: str
    trading_status: str
    retrieved_at: datetime
    source: str

    @property
    def is_linear(self) -> bool:
        return self.notional_type == "vanilla" and not self.is_quanto and self.quoting == self.settling == "USD"

    def fee_rate(self, taker: bool = True) -> Decimal:
        """Fee as a fraction of notional including GST."""
        return (self.taker_fee_rate if taker else self.maker_fee_rate) * (1 + GST_ON_FEES)

    def problems(self, now: datetime | None = None) -> list[str]:
        """Reasons this spec must not drive paper/live trading. Empty = usable."""
        now = now or datetime.now(UTC)
        out = []
        if not self.is_linear:
            out.append("not a linear USD-settled contract; accounting here is linear-only")
        if self.contract_type != "perpetual_futures":
            out.append(f"unsupported contract type {self.contract_type}")
        if self.state != "live" or self.trading_status != "operational":
            out.append(f"product state {self.state}/{self.trading_status}")
        if self.contract_value <= 0 or self.tick_size <= 0:
            out.append("invalid contract value or tick size")
        if now - self.retrieved_at > SPEC_MAX_AGE:
            out.append(f"spec is stale (retrieved {self.retrieved_at.isoformat()})")
        return out

    def to_json(self) -> dict:
        d = asdict(self)
        return {k: (str(v) if isinstance(v, Decimal) else v.isoformat() if isinstance(v, datetime) else v) for k, v in d.items()}

    @property
    def version(self) -> str:
        """Hash of the economic terms (not retrieval time), so results can cite the exact contract terms."""
        terms = {k: v for k, v in self.to_json().items() if k not in ("retrieved_at", "state", "trading_status")}
        return hashlib.sha256(json.dumps(terms, sort_keys=True).encode()).hexdigest()[:16]


def parse_product(p: dict, retrieved_at: datetime, source: str) -> InstrumentSpec:
    return InstrumentSpec(
        symbol=p["symbol"],
        product_id=int(p["id"]),
        description=p.get("description") or "",
        contract_type=p["contract_type"],
        notional_type=p.get("notional_type") or "",
        is_quanto=bool(p.get("is_quanto")),
        underlying=(p.get("underlying_asset") or {}).get("symbol") or "",
        quoting=(p.get("quoting_asset") or {}).get("symbol") or "",
        settling=(p.get("settling_asset") or {}).get("symbol") or "",
        contract_value=Decimal(str(p["contract_value"])),
        tick_size=Decimal(str(p["tick_size"])),
        maker_fee_rate=Decimal(str(p["maker_commission_rate"])),
        taker_fee_rate=Decimal(str(p["taker_commission_rate"])),
        default_leverage=Decimal(str(p.get("default_leverage") or 1)),
        initial_margin_pct=Decimal(str(p.get("initial_margin") or 100)),
        maintenance_margin_pct=Decimal(str(p.get("maintenance_margin") or 100)),
        position_size_limit=int(p.get("position_size_limit") or 0),
        price_band_pct=Decimal(str(p.get("price_band") or 0)),
        funding_method=p.get("funding_method") or "",
        spot_index=(p.get("spot_index") or {}).get("symbol") or "",
        launch_time=datetime.fromisoformat(str(p["launch_time"])),
        state=p.get("state") or "",
        trading_status=p.get("trading_status") or "",
        retrieved_at=retrieved_at,
        source=source,
    )


def _spec_dir() -> Path:
    return settings.gold_data_dir / "instruments"


def fetch_spec(symbol: str, *, client: httpx.Client | None = None) -> InstrumentSpec:
    """Fetch the live spec and append it to the effective-dated history (one JSON file per retrieval)."""
    if symbol == "XAUUSD":
        return _xauusd_spec()
    url = CATALOG_URL.format(symbol=symbol)
    own = client is None
    client = client or httpx.Client(timeout=30)
    try:
        resp = client.get(url)
        resp.raise_for_status()
        product = resp.json()["result"]
    finally:
        if own:
            client.close()
    now = datetime.now(UTC)
    spec = parse_product(product, now, url)
    d = _spec_dir() / symbol
    d.mkdir(parents=True, exist_ok=True)
    stamp = now.strftime("%Y%m%dT%H%M%SZ")
    tmp = d / f".{stamp}.json.tmp"
    tmp.write_text(json.dumps({"spec": spec.to_json(), "raw": product}, indent=1, default=str))
    tmp.replace(d / f"{stamp}.json")
    return spec


def load_spec(symbol: str, at: datetime | None = None) -> InstrumentSpec | None:
    """Latest stored spec retrieved at or before `at` (default: latest). None if never fetched."""
    if symbol == "XAUUSD":
        return _xauusd_spec()
    d = _spec_dir() / symbol
    if not d.is_dir():
        return None
    files = sorted(p for p in d.glob("*.json") if not p.name.startswith("."))
    chosen = None
    for f in files:
        data = json.loads(f.read_text())
        retrieved = datetime.fromisoformat(data["spec"]["retrieved_at"])
        if at is None or retrieved <= at:
            chosen = data
    if chosen is None and files:
        chosen = json.loads(files[0].read_text())  # earliest known terms, flagged by caller as assumed
    if chosen is None:
        return None
    return parse_product(chosen["raw"], datetime.fromisoformat(chosen["spec"]["retrieved_at"]), chosen["spec"]["source"])
