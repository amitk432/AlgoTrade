from pydantic import BaseModel, ConfigDict


class UserView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str


from typing import Annotated, Literal

from pydantic import StringConstraints


class UserCreate(BaseModel):
    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]


class UserCreated(UserView):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
