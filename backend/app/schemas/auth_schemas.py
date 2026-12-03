from pydantic import BaseModel, Field, field_validator


def _clean_email(value: str) -> str:
    cleaned = value.strip().lower()
    if "@" not in cleaned or "." not in cleaned.split("@", 1)[-1]:
        raise ValueError("Enter a valid email address.")
    return cleaned


class SignupRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=320)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _clean_email(value)

    @field_validator("name")
    @classmethod
    def check_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Enter your name.")
        return cleaned


class VerifyEmailRequest(BaseModel):
    email: str = Field(min_length=5, max_length=320)
    otp: str = Field(pattern=r"^\d{6}$")

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _clean_email(value)


class EmailOnlyRequest(BaseModel):
    email: str = Field(min_length=5, max_length=320)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _clean_email(value)


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=320)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _clean_email(value)


class ResetPasswordRequest(BaseModel):
    email: str = Field(min_length=5, max_length=320)
    otp: str = Field(pattern=r"^\d{6}$")
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _clean_email(value)


class GoogleCallbackRequest(BaseModel):
    code: str = Field(min_length=4, max_length=2048)
    state: str = Field(min_length=4, max_length=512)
    redirect_uri: str | None = Field(default=None, max_length=512)


class SupabaseTokenRequest(BaseModel):
    access_token: str = Field(min_length=16, max_length=8192)


class SupabasePkceRequest(BaseModel):
    code: str = Field(min_length=4, max_length=2048)
    code_verifier: str = Field(min_length=16, max_length=512)
