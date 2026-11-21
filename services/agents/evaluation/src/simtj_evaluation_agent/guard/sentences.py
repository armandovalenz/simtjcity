"""The Fixed_Sentence_Catalog, loaded from the packaged ``sentences.json`` (task 6.4).

The values are exactly the requirements glossary texts. The Demand_Kind_Sentence is the
scenario-comparison ``demandBanner`` text. Fixed sentences are taken only from the
Report_Locale entry (18.4).
"""

from collections.abc import Mapping
from dataclasses import dataclass
from importlib import resources
from typing import Final

from simtj_evaluation_agent.contracts import SUPPORTED_LOCALES, load_json


@dataclass(frozen=True)
class FixedSentences:
    not_comparable: str
    synthetic: str
    recommendation_prefix: str
    demand_kind: str
    trade_off_term: str


def _load() -> Mapping[str, FixedSentences]:
    raw = resources.files("simtj_evaluation_agent.guard").joinpath("sentences.json").read_bytes()
    document = load_json(raw)
    return {
        locale: FixedSentences(
            not_comparable=document[locale]["not_comparable"],
            synthetic=document[locale]["synthetic"],
            recommendation_prefix=document[locale]["recommendation_prefix"],
            demand_kind=document[locale]["demand_kind"],
            trade_off_term=document[locale]["trade_off_term"],
        )
        for locale in SUPPORTED_LOCALES
    }


FIXED_SENTENCES: Final[Mapping[str, FixedSentences]] = _load()
