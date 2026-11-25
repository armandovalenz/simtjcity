"""AI Helper runtime configuration (everything comes from the environment).

The model is never named in code (planning 8.4): the default model id lives in
``defaults.json`` and is overridden by ``HELPER_MODEL_ID``. ``HELPER_INFERENCE_PROFILE_ARN``
(an application inference profile) wins over the model id when set. The region is read from
``AWS_REGION``; there is no region default here.

Environment variables
---------------------
``AWS_REGION``                    required, the Bedrock and AgentCore region (target us-west-2)
``HELPER_MEMORY_ID``              required, the AgentCore Memory resource id
``SIMTJ_ENV_NAME``                required, selects the ``/simtj/<env>/planning/apiBaseUrl`` key
``HELPER_MODEL_ID``               optional, default from ``defaults.json`` (geo inference profile)
``HELPER_INFERENCE_PROFILE_ARN``  optional, overrides the model id when set
``HELPER_MAX_OUTPUT_TOKENS``      optional, default 1500, at most 4096
``HELPER_GUARDRAIL_ID``           required (fail closed), the Bedrock Guardrail id or ARN
``HELPER_GUARDRAIL_VERSION``      required (fail closed), a guardrail version number or ``DRAFT``

The guardrail pair is mandatory outside tests: without both variables ``from_env`` raises
``GuardrailConfigError`` (stable code ``CONFIG``) and the Helper never builds a model. Only a
test passes ``allow_missing_guardrail=True``; no environment variable can switch the check off.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

from simtj_contracts import load_json

MODEL_ID_ENV: Final = "HELPER_MODEL_ID"
INFERENCE_PROFILE_ENV: Final = "HELPER_INFERENCE_PROFILE_ARN"
MEMORY_ID_ENV: Final = "HELPER_MEMORY_ID"
REGION_ENV: Final = "AWS_REGION"
ENV_NAME_ENV: Final = "SIMTJ_ENV_NAME"
MAX_OUTPUT_TOKENS_ENV: Final = "HELPER_MAX_OUTPUT_TOKENS"
GUARDRAIL_ID_ENV: Final = "HELPER_GUARDRAIL_ID"
GUARDRAIL_VERSION_ENV: Final = "HELPER_GUARDRAIL_VERSION"
CONFIG_ERROR_CODE: Final = "CONFIG"
_GUARDRAIL_ID: Final = re.compile(
    r"[a-z0-9]{1,64}|arn:aws(?:-[^:]+)?:bedrock:[a-z0-9-]{1,20}:[0-9]{12}:guardrail/[a-z0-9]+"
)
_GUARDRAIL_VERSION: Final = re.compile(r"[1-9][0-9]{0,7}|DRAFT")
DEFAULTS_PATH: Final = Path(__file__).with_name("defaults.json")
DEFAULT_MAX_OUTPUT_TOKENS: Final = 1500
MAX_OUTPUT_TOKENS_CEILING: Final = 4096


class HelperConfigError(RuntimeError):
    """A required variable is missing or malformed. Names the variable, never a value."""


class GuardrailConfigError(HelperConfigError):
    """The Bedrock Guardrail is missing or malformed. The Helper fails closed.

    ``code`` is the stable category (``CONFIG``) used in logs and by the caller; the message
    names variables only, never a value.
    """

    code = CONFIG_ERROR_CODE


def default_model_id() -> str:
    value = load_json(DEFAULTS_PATH.read_text(encoding="utf-8")).get("modelId")
    if not isinstance(value, str) or not value:
        raise HelperConfigError("defaults.json has no modelId")
    return value


@dataclass(frozen=True, slots=True)
class HelperConfig:
    region: str
    memory_id: str
    env_name: str
    model_id: str
    max_output_tokens: int
    guardrail_id: str | None = None
    guardrail_version: str | None = None

    @classmethod
    def from_env(
        cls, env: Mapping[str, str], *, allow_missing_guardrail: bool = False
    ) -> "HelperConfig":
        def required(name: str) -> str:
            value = env.get(name, "").strip()
            if not value:
                raise HelperConfigError(f"{name} is not set")
            return value

        profile = env.get(INFERENCE_PROFILE_ENV, "").strip()
        model_id = profile or env.get(MODEL_ID_ENV, "").strip() or default_model_id()
        raw_tokens = env.get(MAX_OUTPUT_TOKENS_ENV, "").strip()
        tokens = DEFAULT_MAX_OUTPUT_TOKENS
        if raw_tokens:
            if not raw_tokens.isdigit() or not 1 <= int(raw_tokens) <= MAX_OUTPUT_TOKENS_CEILING:
                raise HelperConfigError(
                    f"{MAX_OUTPUT_TOKENS_ENV} must be 1..{MAX_OUTPUT_TOKENS_CEILING}"
                )
            tokens = int(raw_tokens)
        guardrail_id = env.get(GUARDRAIL_ID_ENV, "").strip() or None
        guardrail_version = env.get(GUARDRAIL_VERSION_ENV, "").strip() or None
        if guardrail_id is None and guardrail_version is None:
            if not allow_missing_guardrail:
                raise GuardrailConfigError(
                    f"{GUARDRAIL_ID_ENV} and {GUARDRAIL_VERSION_ENV} are not set"
                )
        elif guardrail_id is None or guardrail_version is None:
            raise GuardrailConfigError(
                f"{GUARDRAIL_ID_ENV} and {GUARDRAIL_VERSION_ENV} must be set together"
            )
        elif (
            _GUARDRAIL_ID.fullmatch(guardrail_id) is None
            or _GUARDRAIL_VERSION.fullmatch(guardrail_version) is None
        ):
            raise GuardrailConfigError(
                f"{GUARDRAIL_ID_ENV} or {GUARDRAIL_VERSION_ENV} is malformed"
            )
        return cls(
            region=required(REGION_ENV),
            memory_id=required(MEMORY_ID_ENV),
            env_name=required(ENV_NAME_ENV),
            model_id=model_id,
            max_output_tokens=tokens,
            guardrail_id=guardrail_id,
            guardrail_version=guardrail_version,
        )

    def bedrock_model_kwargs(self) -> dict[str, Any]:
        """Arguments of the Strands ``BedrockModel``, guardrail and trace included."""
        kwargs: dict[str, Any] = {
            "model_id": self.model_id,
            "region_name": self.region,
            "temperature": 0.2,
            "max_tokens": self.max_output_tokens,
        }
        if self.guardrail_id is not None and self.guardrail_version is not None:
            kwargs["guardrail_id"] = self.guardrail_id
            kwargs["guardrail_version"] = self.guardrail_version
            kwargs["guardrail_trace"] = "enabled"
        return kwargs
