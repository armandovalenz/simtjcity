"""Planning limit constants (design "Shared limits", assumption A-10).

Every value here is a HYPOTHESIS until the live test records measured values (testing.md:
performance targets are not claims). The requirement each one serves is noted beside it.
"""

TOOL_MAX_RESPONSE_BYTES = 32_768  # 2.9
MAX_TOOL_CALLS = 8  # 8.1
MAX_TOTAL_TOKENS = 60_000  # 8.2
AGENT_ATTEMPT_TIMEOUT_SECONDS = 120  # 6.2 (worker side)
RUNTIME_ATTEMPT_DEADLINE_SECONDS = 115  # the runtime stops itself first
PLANNING_REQUEST_TIMEOUT_SECONDS = 300  # 6.6
WORKER_TIMEOUT_SECONDS = 290  # PA-15, the planning-worker Lambda timeout (IR-015)
WORKER_FINISH_MARGIN_SECONDS = 20  # time kept after the last attempt to persist or fail
MAX_ATTEMPTS = 2  # 6.2, 6.3, 6.4
MAX_NETWORK_EDGES = 500  # 2.4
MAX_NETWORK_JUNCTIONS = 300  # 2.4
MAX_SIGNAL_JUNCTIONS = 100  # 2.5
MAX_TRANSIT_ROUTES = 50  # 2.6
MAX_UNRESOLVED_IDS_RECORDED = 10  # per rejected candidate, keeps 10.6
PLANNING_REQUEST_ITEM_MAX_BYTES = 16_384  # 10.6
NOTE_ECHO_WINDOW = 24  # 10.7
MAX_REJECTIONS_RECORDED = 5  # 4.2, 10.6
