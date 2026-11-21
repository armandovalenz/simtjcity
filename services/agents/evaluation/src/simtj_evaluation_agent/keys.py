"""DynamoDB key helpers for the items this package reads and writes (EA-2, EA-13, EA-22)."""


def request_pk(request_id: str) -> str:
    return f"EVALREQ#{request_id}"


def evaluation_key_pk(comparison_id: str) -> str:
    return f"EVALKEY#{comparison_id}"


def evaluation_key_sk(key: str) -> str:
    return f"KEY#{key}"


def project_pk(project_id: str) -> str:
    return f"PROJECT#{project_id}"


def comparison_pk(comparison_id: str) -> str:
    return f"COMPARISON#{comparison_id}"


def idempotency_pk(sub: str) -> str:
    return f"IDEMP#{sub}"
