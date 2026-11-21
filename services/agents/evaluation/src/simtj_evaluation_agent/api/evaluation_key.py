"""The Evaluation_Key (task 3.3, 7.1, 7.7).

SHA-256 over the canonical JSON of the six inputs that decide whether an existing report can be
reused. ``modelId`` is not an input (A-08). ``goal`` is ``null`` when absent.
"""

import hashlib

from simtj_evaluation_agent.contracts import canonical_json


def evaluation_key(
    project_id: str,
    comparison_id: str,
    goal: str | None,
    locale: str,
    prompt_version: str,
    tool_set_version: str,
) -> str:
    material = canonical_json(
        {
            "projectId": project_id,
            "comparisonId": comparison_id,
            "goal": goal,
            "locale": locale,
            "promptVersion": prompt_version,
            "toolSetVersion": tool_set_version,
        }
    )
    return hashlib.sha256(material.encode("utf-8")).hexdigest()
