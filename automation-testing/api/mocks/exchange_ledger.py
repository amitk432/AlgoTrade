"""Stateful HTTP transport for trading safety scenarios."""
import json
from collections import deque
from dataclasses import dataclass

import httpx


@dataclass(frozen=True)
class Fill:
    order_id: str
    product_id: int
    side: str
    size: int
    filled: int
    reduce_only: bool = False
    response_lost: bool = False


class ExchangeLedger:
    def __init__(self, positions: dict[int, int], expected: list[Fill]):
        self.positions = positions.copy()
        self.expected = deque(expected)
        self.orders: dict[str, dict] = {}
        self.requests: list[tuple[str, str]] = []
        self.unexpected: list[tuple[str, str]] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        key = request.method, request.url.path
        self.requests.append(key)
        if key == ("GET", "/v2/positions/margined"):
            return self._reply([{"product_id": pid, "size": size} for pid, size in self.positions.items() if size])
        if key[0] == "GET" and key[1].startswith("/v2/orders/client_order_id/"):
            order = self.orders.get(key[1].rsplit("/", 1)[1])
            return self._reply(order) if order else httpx.Response(404, json={"success": False})
        if key == ("POST", "/v2/orders") and self.expected:
            payload = json.loads(request.content)
            fill = self.expected[0]
            expected = {
                "product_id": fill.product_id, "side": fill.side, "size": fill.size,
                "reduce_only": fill.reduce_only, "client_order_id": fill.order_id,
            }
            if all(payload.get(field) == value for field, value in expected.items()) and fill.order_id not in self.orders:
                self.expected.popleft()
                before = self.positions.get(fill.product_id, 0)
                after = before + (fill.filled if fill.side == "buy" else -fill.filled)
                if not fill.reduce_only or (abs(after) <= abs(before) and after * before >= 0):
                    self.positions[fill.product_id] = after
                    order = {
                        "id": len(self.orders) + 1, "client_order_id": fill.order_id,
                        "size": fill.size, "unfilled_size": fill.size - fill.filled, "state": "closed",
                    }
                    self.orders[fill.order_id] = order
                    if fill.response_lost:
                        raise httpx.ReadTimeout("Synthetic response lost after fill", request=request)
                    return self._reply(order)
        self.unexpected.append(key)
        raise AssertionError("Unexpected fake exchange operation")

    def verify(self):
        assert not self.unexpected, self.unexpected
        assert not self.expected, self.expected

    @staticmethod
    def _reply(result):
        return httpx.Response(200, json={"success": True, "result": result})
