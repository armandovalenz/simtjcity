"""Base class for the package's internal strict models (not contracts).

Internal models cross only between modules of this package. Wire names stay camelCase through
aliases, so Python naming never leaks into a persisted or transported shape.
"""

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class StrictModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        frozen=True,
        alias_generator=to_camel,
        populate_by_name=True,
        arbitrary_types_allowed=True,
    )
