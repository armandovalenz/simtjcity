"""AgentCore Memory session manager of the AI Helper (live path).

Short-term events are keyed by ``sessionId`` under the caller's ``actorId``. Long-term records
come from three strategies (summary, semantic, user preference) that the Memory resource
defines; this module only reads them back as context through the retrieval namespaces.

``SanitizingSessionManager`` sanitizes every message before it is written or updated, so no
email, token, secret or recalled-memory block reaches AgentCore Memory (planning log and
privacy rules). It never logs message content.
"""

import dataclasses
from typing import Any, Final

from bedrock_agentcore.memory.integrations.strands.config import (
    AgentCoreMemoryConfig,
    RetrievalConfig,
)
from bedrock_agentcore.memory.integrations.strands.session_manager import (
    AgentCoreMemorySessionManager,
)
from strands.types.session import SessionMessage

from simtj_planning_agent.helper.memory import RETRIEVAL_NAMESPACE_TEMPLATES
from simtj_planning_agent.helper.sanitize import sanitize_message
from simtj_planning_agent.helper.untrusted_text import neutralize_text

RETRIEVAL_TOP_K: Final = 5
RETRIEVAL_MIN_SCORE: Final = 0.3


MAX_MEMORY_CONTEXT_CHARS: Final = 4000


def harden_memory_block(text: str, tag: str) -> str:
    """Re-write the recalled-memory block ``<tag>body</tag>`` so its body is inert data.

    The body is neutralized (no control sequences, no angle brackets, so a record cannot close
    the tag or forge a data block) and capped. Text that is not exactly one such block is
    returned unchanged.
    """
    opening, closing = f"<{tag}>", f"</{tag}>"
    if not (text.startswith(opening) and text.endswith(closing)):
        return text
    body = text[len(opening) : len(text) - len(closing)]
    clean = neutralize_text(body, max_chars=MAX_MEMORY_CONTEXT_CHARS, keep_newlines=True)
    return f"{opening}{clean}{closing}"


def _clean(session_message: SessionMessage) -> SessionMessage:
    redacted = session_message.redact_message
    return dataclasses.replace(
        session_message,
        message=sanitize_message(session_message.message),  # type: ignore[arg-type]
        redact_message=sanitize_message(redacted) if redacted is not None else None,  # type: ignore[arg-type]
    )


class SanitizingSessionManager(AgentCoreMemorySessionManager):
    """The Strands AgentCore session manager with a sanitizer on every write path."""

    def retrieve_customer_context(self, event: Any) -> None:
        """Retrieve long-term memory, then neutralize the block the base class inserted."""
        content = event.agent.messages[-1].get("content") if event.agent.messages else None
        before = len(content) if isinstance(content, list) else 0
        super().retrieve_customer_context(event)
        content = event.agent.messages[-1].get("content") if event.agent.messages else None
        if isinstance(content, list) and len(content) > before and "text" in content[0]:
            content[0]["text"] = harden_memory_block(content[0]["text"], self.config.context_tag)

    def create_message(
        self, session_id: str, agent_id: str, session_message: SessionMessage, **kwargs: Any
    ) -> dict[str, Any] | None:
        return super().create_message(session_id, agent_id, _clean(session_message), **kwargs)

    def update_message(
        self, session_id: str, agent_id: str, session_message: SessionMessage, **kwargs: Any
    ) -> None:
        super().update_message(session_id, agent_id, _clean(session_message), **kwargs)


def build_session_manager(
    *, memory_id: str, region: str, session_id: str, actor_id: str
) -> SanitizingSessionManager:  # pragma: no cover - live path only
    config = AgentCoreMemoryConfig(
        memory_id=memory_id,
        session_id=session_id,
        actor_id=actor_id,
        retrieval_config={
            template: RetrievalConfig(top_k=RETRIEVAL_TOP_K, relevance_score=RETRIEVAL_MIN_SCORE)
            for template in RETRIEVAL_NAMESPACE_TEMPLATES.values()
        },
        filter_restored_tool_context=True,
    )
    return SanitizingSessionManager(config, region_name=region)
