import os
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from dotenv import dotenv_values
from pydantic import BaseModel, Field, SecretStr, field_validator


class Limits(BaseModel):
    rpm: int = Field(default=6, gt=0)
    rpd: int = Field(default=80, gt=0)
    tpm: int = Field(default=7600, gt=0)
    tpd: int = Field(default=160000, gt=0)
    concurrency: int = Field(default=1, gt=0)
    output: int = Field(default=4600, ge=128, le=16384)


class Settings(BaseModel):
    secondary_provider: Literal["none", "groq", "gemini"] = "none"
    provider_fallback_enabled: bool = False
    groq_model: str = "openai/gpt-oss-120b"
    groq_api_key: SecretStr = SecretStr("")
    groq_base_url: Literal["https://api.groq.com/openai/v1"] = "https://api.groq.com/openai/v1"
    groq_limits: Limits = Limits()
    gemini_limits: Limits = Limits(rpd=15, tpm=20000, output=8192)
    provider: Literal["none", "openai-compatible", "groq", "gemini"] = "none"
    model: str = ""
    api_key: SecretStr = SecretStr("")
    gemini_model: str = "gemini-3.1-flash-lite"
    gemini_api_key: SecretStr = SecretStr("")
    base_url: str = "https://api.openai.com/v1"
    timeout_seconds: float = Field(default=12, ge=0.1, le=60)
    workflow_timeout_seconds: float = Field(default=45, ge=1, le=300)
    max_retries: int = Field(default=2, ge=0, le=3)
    max_corrections: int = Field(default=2, ge=0, le=3)
    service_token: SecretStr = SecretStr("")
    max_body_bytes: int = Field(default=1_048_576, ge=1024, le=8_388_608)
    max_concurrent_requests: int = Field(default=4, ge=1, le=32)
    docs: bool = False

    @field_validator("base_url")
    @classmethod
    def trusted_endpoint(cls, value: str) -> str:
        url = urlsplit(value)
        if (not url.hostname or url.username or url.password or url.query or url.fragment
                or (url.scheme != "https" and not (url.scheme == "http" and url.hostname in {"127.0.0.1", "::1", "localhost"}))):
            raise ValueError("Provider URL must use HTTPS or local loopback HTTP")
        return value.rstrip("/")

    @property
    def token_ready(self) -> bool:
        return len(self.service_token.get_secret_value().strip()) >= 32

    @property
    def provider_ready(self) -> bool:
        if self.provider == "groq":
            return bool(self.groq_model.strip() and self.groq_api_key.get_secret_value().strip())
        if self.provider == "gemini":
            return bool(self.gemini_model.strip() and self.gemini_api_key.get_secret_value().strip())
        return self.provider == "openai-compatible" and bool(self.model.strip() and self.api_key.get_secret_value().strip())

    @classmethod
    def load(cls, *, runtime=False):
        root_values = dotenv_values(Path(__file__).resolve().parents[2] / ".env", interpolate=False)
        values = {}

        def read(key):
            return os.environ.get(key, root_values.get(key))

        selected = os.environ.get("AI_PRIMARY_PROVIDER") or os.environ.get("AI_PROVIDER") or read("AI_PRIMARY_PROVIDER") or read("AI_PROVIDER")
        for field in cls.model_fields:
            if field == "provider":
                if selected and (not runtime or selected in {"gemini","groq","none"}):
                    values[field] = selected
                continue
            if field.endswith("_limits"):
                limits = cls.model_fields[field].default.model_dump()
                values[field] = {k: read(field.split("_")[0].upper()+"_"+k.upper()) or v for k,v in limits.items()}
                continue
            if runtime and selected not in {"groq", "gemini"} and field in {"provider","model","api_key","base_url","timeout_seconds","max_retries"}:
                continue
            key = field.upper() if field.startswith(("gemini_", "groq_")) else "AI_" + field.upper()
            value = os.environ.get(key, root_values.get(key))
            if value is not None:
                values[field] = value
        try:
            return cls.model_validate(values)
        except ValueError:
            raise RuntimeError("Invalid AI service configuration. Check the AI_ settings.") from None
