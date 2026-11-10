import json

from hypothesis import given
from hypothesis import strategies as st
from simtj_realtime.log import PUBLISH_LOG_FIELDS, build_publish_failure_log_line

B64 = st.text(
    alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-",
    min_size=3,
    max_size=20,
)
tokens = st.tuples(B64, B64, B64).map(".".join)
emails = st.tuples(
    st.text("abcdefghij0123", min_size=1, max_size=8),
    st.text("abcdefghij", min_size=1, max_size=8),
    st.text("abcdefghij", min_size=2, max_size=4),
).map(lambda t: f"{t[0]}@{t[1]}.{t[2]}")
subjects = st.uuids().map(str)
filler = st.text("xyz -_.:", max_size=8)
fields = st.sampled_from(
    [f for f in PUBLISH_LOG_FIELDS if f not in ("sequence", "durationMs", "attempts")]
)


def test_property_25_python_logs_never_carry_tokens_emails_or_subjects() -> None:
    """Feature: realtime-mqtt, Property 25: Python realtime logs never carry tokens, emails or
    subjects.

    Validates: Requirements 12.3, 12.5
    """

    @given(
        tokens,
        emails,
        subjects,
        st.lists(st.tuples(fields, st.integers(0, 2), filler, filler), min_size=1, max_size=9),
    )
    def run(token: str, email: str, sub: str, placements: list[tuple[str, int, str, str]]) -> None:
        secret_for = [token, email, sub]
        values = {name: f"{pre}{secret_for[which]}{post}" for name, which, pre, post in placements}
        # With the secrets known (as the authorizer passes them), nothing leaks, embedded or not.
        line = build_publish_failure_log_line(values, secrets=(token, email, sub))
        for secret in secret_for:
            assert secret not in line
        # Without them, a value that is wholly a token, email or subject is still redacted.
        whole = {
            name: secret_for[which] for name, which, _, _ in placements if name != "correlationId"
        }
        line = build_publish_failure_log_line(whole)
        for name in whole:
            assert json.loads(line)[name] == "[REDACTED]"
        for secret in secret_for:
            assert secret not in line
        assert set(json.loads(line)) <= set(PUBLISH_LOG_FIELDS)

    run()
