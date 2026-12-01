"""Deterministic external service mocks for Delta Exchange India & NVIDIA NIM."""

from __future__ import annotations


class MockDeltaExchangeClient:
    def __init__(self, *, fail_mode: str | None = None):
        self.fail_mode = fail_mode
        self.closed_calls: list[dict] = []

    async def wallet_balances(self):
        if self.fail_mode == "429":
            raise RuntimeError("HTTP 429 Too Many Requests")
        return [{"asset_symbol": "USD", "balance": "250.00", "available_balance": "180.00"}]

    async def margined_positions(self):
        return [
            {
                "product_id": 1001,
                "product_symbol": "C-BTC-95000-011226",
                "size": -100,
                "entry_price": "600.0",
                "mark_price": "550.0",
                "margin": "25.0",
                "unrealized_pnl": "5.0",
            },
            {
                "product_id": 1002,
                "product_symbol": "P-BTC-95000-011226",
                "size": -100,
                "entry_price": "400.0",
                "mark_price": "350.0",
                "margin": "25.0",
                "unrealized_pnl": "5.0",
            },
        ]

    async def tickers(self, contract_types: str = "call_options,put_options"):
        del contract_types
        return [
            {"symbol": "C-BTC-95000-011226", "mark_price": "550.0", "quotes": {"best_bid": "548", "best_ask": "552"}},
            {"symbol": "P-BTC-95000-011226", "mark_price": "350.0", "quotes": {"best_bid": "348", "best_ask": "352"}},
        ]
