"""Task EventSink over ``simtj_realtime.RunEventPublisher`` (X-09).

``RunEventPublisher.publish`` never raises and returns a result. This adapter turns a failed
result into an exception so ``publish_safely`` logs it; the run state is unaffected either way
(4.7).
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from simtj_realtime import PublishTarget, RunEventPublisher


class RealtimeEventSink:
    def __init__(self, publisher: RunEventPublisher, env_name: str) -> None:
        self._publisher = publisher
        self._env_name = env_name

    def publish(self, event: Mapping[str, Any], *, project_id: str) -> None:
        result = self._publisher.publish(event, PublishTarget(self._env_name, project_id))
        if not result.ok:
            code = (result.error or {}).get("code", "PUBLISH_FAILED")
            raise RuntimeError(f"run event not published: {code}")
