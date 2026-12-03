"""Limit constants for the evaluation product agent (design "Limits").

These are HYPOTHESES (assumption A-09) until the live test records measured values. None of them
is a measured number.
"""

from typing import Final

TOOL_MAX_RESPONSE_BYTES: Final = 32_768  # 8.7
MAX_TOOL_CALLS: Final = 6  # 10.1
MAX_TOTAL_TOKENS: Final = 300_000  # 10.2
AGENT_ATTEMPT_TIMEOUT_SECONDS: Final = 120  # 9.2, worker side
RUNTIME_ATTEMPT_DEADLINE_SECONDS: Final = 115  # the runtime stops itself first
EVALUATION_REQUEST_TIMEOUT_SECONDS: Final = 300  # 9.6
MAX_ATTEMPTS: Final = 2  # 9.2, 9.3, EA-14
MAX_DIFF_OPERATIONS_PER_CANDIDATE: Final = 200  # 8.5
EVALUATION_REQUEST_ITEM_MAX_BYTES: Final = 16_384  # 7.8
MAX_GUARD_REASONS_RECORDED: Final = 20  # keeps 7.8
POLL_INTERVAL_SECONDS: Final = 2  # Report_Panel guidance
