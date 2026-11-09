"""In-memory fakes of the ``store`` ports, for tests only. They are fakes: nothing here talks to
AWS, and a result produced through them is never evidence of a cloud run."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from .store import ConditionFailed, KeyExists, ParameterNotFound


class FakeBlob:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.puts: list[str] = []  # successful and rejected put attempts, in order

    def get(self, key: str) -> bytes | None:
        return self.objects.get(key)

    def put_immutable(self, key: str, data: bytes, content_type: str) -> None:
        self.puts.append(key)
        if key in self.objects:
            raise KeyExists(key)
        self.objects[key] = data


class FakeDb:
    """Implements the guard semantics of ``guarded_update`` over a dict."""

    def __init__(self) -> None:
        self.items: dict[tuple[str, str], dict[str, Any]] = {}
        self.history: list[str] = []  # statuses written, in order

    def get_item(self, pk: str, sk: str) -> dict[str, Any] | None:
        item = self.items.get((pk, sk))
        return None if item is None else dict(item)

    def guarded_update(
        self,
        pk: str,
        sk: str,
        *,
        status_in: Sequence[str],
        set_values: Mapping[str, Any],
        remove: Sequence[str] = (),
    ) -> None:
        item = self.items.get((pk, sk))
        if item is None or item.get("status") not in status_in:
            raise ConditionFailed(f"{pk}/{sk}")
        item.update(set_values)
        for name in remove:
            item.pop(name, None)
        if "status" in set_values:
            self.history.append(str(set_values["status"]))


class FakeParams:
    def __init__(self, values: Mapping[str, str] | None = None) -> None:
        self.values = dict(values or {})

    def get(self, name: str) -> str:
        try:
            return self.values[name]
        except KeyError:
            raise ParameterNotFound(name) from None
