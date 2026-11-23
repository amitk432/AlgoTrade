from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Trade(Base):
    __tablename__ = "trades"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int]
    symbol: Mapped[str]
    quantity: Mapped[float]
    price: Mapped[float]
    side: Mapped[str]
