"""SUMO knowledge for Spín (pure, static, read-only).

The Markdown under ``services/agents/planning/knowledge/sumo/<locale>/`` explains how SUMO works
and how SimTJ City differs from it. This module indexes the topic files ``00`` to ``06`` of one
locale and returns the passages that best match a query, so ``lookup_sumo_term`` can answer a
term the short glossary does not hold.

Rules this module keeps:

- Nothing is read at request time except local files, and the index is built once per locale.
- Output is plain, capped data. Every passage is at most ``MAX_PASSAGE_CHARS`` long (the tool
  result is neutralized to 400 characters per string, so longer text would be cut mid-sentence),
  and a result has at most ``MAX_PASSAGES`` passages.
- The answer-behavior file (``07``), the README and the source lists are not indexed. Rules for
  the model belong in the system prompt, not in a tool result.
- A query with no matching passage returns an empty list, never a guess.
- Ranking is deterministic: the same query always gives the same passages in the same order.
"""

import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Final

LOCALES: Final = ("en-US", "es-MX")
MAX_PASSAGES: Final = 4
MAX_PASSAGE_CHARS: Final = 380
MAX_QUERY_TOKENS: Final = 8
MIN_SECOND_PIECE_CHARS: Final = 80
MIN_TOKEN_CHARS: Final = 3
MIN_SCORE: Final = 3.0
MIN_COVERAGE: Final = 0.75  # share of the query tokens a chunk and its passage must contain
HEADING_WEIGHT: Final = 3.0

# Topic files only: 00 to 06. 07 (answer guidelines), README, SOURCES and VERIFIED are excluded.
_TOPIC_FILE: Final = re.compile(r"0[0-6]-[a-z0-9-]+\.md")
_TAG: Final = re.compile(r"\[(SUMO|SimTJ City)\]")
_TOKEN: Final = re.compile(r"[a-z0-9]+")
_SENTENCE_END: Final = re.compile(r"(?<=[.!?;])\s+")
_MARKUP: Final = re.compile(r"[`*]|\\\|")
_STOPWORDS: Final = frozenset(
    {
        "the", "and", "for", "what", "how", "does", "mean", "means", "are", "this", "that",
        "with", "from", "into", "sumo", "simtj", "city", "una", "uno", "que", "qué", "los",
        "las", "del", "por", "para", "con", "como", "cómo", "significa", "esto", "esta",
        "este", "unos", "unas", "dos", "tres",
    }
)  # fmt: skip

PACKAGED_ROOT: Final = Path(__file__).resolve().parent.parent / "data" / "knowledge" / "sumo"


def _repo_root(here: Path | None = None) -> Path | None:
    """The knowledge folder of a repository checkout; ``None`` when installed in an image.

    Computed without indexing past the filesystem root, so importing this module never fails in
    a shallow install path.
    """
    parents = (here or Path(__file__).resolve()).parents
    if len(parents) <= 3:
        return None
    return parents[3] / "knowledge" / "sumo"


REPO_ROOT: Final = _repo_root()


@dataclass(frozen=True, slots=True)
class Passage:
    """One short piece of reference text and where it comes from."""

    source: str  # file name, e.g. ``05-outputs-and-metrics.md``
    frame: str  # ``SUMO``, ``SimTJ City`` or ``both``
    heading: str
    text: str


@dataclass(frozen=True, slots=True)
class _Chunk:
    source: str
    frame: str
    heading: str
    body: str
    heading_tokens: frozenset[str]
    tokens: Counter[str]


def fold(text: str) -> str:
    """Lower-case and remove accents, so ``semáforo`` and ``semaforo`` match."""
    decomposed = unicodedata.normalize("NFKD", text.lower())
    return "".join(c for c in decomposed if not unicodedata.combining(c))


def query_tokens(query: str) -> list[str]:
    """Distinct, folded search tokens of ``query`` (stop words and very short tokens dropped)."""
    seen: dict[str, None] = {}
    for token in _TOKEN.findall(fold(query)):
        if len(token) >= MIN_TOKEN_CHARS and token not in _STOPWORDS:
            seen.setdefault(token)
    return list(seen)[:MAX_QUERY_TOKENS]


def _stem(token: str) -> str:
    """A light, language-neutral stem: drop a plural or common ending of 5+ letter words."""
    for suffix in ("ies", "es", "s"):
        if token.endswith(suffix) and len(token) - len(suffix) >= 4:
            return token[: -len(suffix)]
    return token


def _stems(text: str) -> Counter[str]:
    return Counter(_stem(t) for t in _TOKEN.findall(fold(text)) if len(t) >= MIN_TOKEN_CHARS)


def _frame(heading: str, body: str) -> str:
    found = {m.group(1) for m in _TAG.finditer(heading)} or {
        m.group(1) for m in _TAG.finditer(body)
    }
    if found == {"SUMO"}:
        return "SUMO"
    if found == {"SimTJ City"}:
        return "SimTJ City"
    return "both"


def _split_chunks(source: str, markdown: str) -> list[_Chunk]:
    """Split a topic file at ``##`` and ``###`` headings, keeping the heading path."""
    title = source
    h2 = h3 = ""
    buffer: list[str] = []
    raw: list[tuple[str, list[str]]] = []

    def flush() -> None:
        path = " > ".join(p for p in (h2, h3) if p) or title
        if any(line.strip() for line in buffer):
            raw.append((path, list(buffer)))
        buffer.clear()

    for line in markdown.splitlines():
        if line.startswith("# "):
            title = line[2:].strip()
        elif line.startswith("## "):
            flush()
            h2, h3 = line[3:].strip(), ""
        elif line.startswith("### "):
            flush()
            h3 = line[4:].strip()
        else:
            buffer.append(line)
    flush()
    chunks = []
    for path, lines in raw:
        body = "\n".join(lines).strip()
        chunks.append(
            _Chunk(
                source=source,
                frame=_frame(path, body),
                heading=_MARKUP.sub("", path),
                body=body,
                heading_tokens=frozenset(_stems(path)),
                tokens=_stems(body),
            )
        )
    return chunks


@dataclass(frozen=True, slots=True)
class KnowledgeIndex:
    locale: str
    chunks: tuple[_Chunk, ...]
    document_frequency: dict[str, int]

    @property
    def size(self) -> int:
        return len(self.chunks)


def _locale_dir(locale: str, root: Path | None) -> Path | None:
    if locale not in LOCALES:
        return None
    candidates = [root] if root is not None else [PACKAGED_ROOT, REPO_ROOT]
    for base in candidates:
        if base is not None and (base / locale).is_dir():
            return base / locale
    return None


def build_index(locale: str, root: Path | None = None) -> KnowledgeIndex | None:
    """Index the topic files of ``locale``; ``None`` when the folder is not there."""
    directory = _locale_dir(locale, root)
    if directory is None:
        return None
    chunks: list[_Chunk] = []
    for path in sorted(directory.iterdir()):
        if _TOPIC_FILE.fullmatch(path.name):
            chunks.extend(_split_chunks(path.name, path.read_text(encoding="utf-8")))
    if not chunks:
        return None
    frequency: Counter[str] = Counter()
    for chunk in chunks:
        frequency.update(set(chunk.tokens) | set(chunk.heading_tokens))
    return KnowledgeIndex(locale, tuple(chunks), dict(frequency))


@cache
def index_for(locale: str) -> KnowledgeIndex | None:
    return build_index(locale)


def _needed(tokens: list[str]) -> int:
    """How many query tokens must match: all of one to three, three quarters of more."""
    return max(1, math.ceil(MIN_COVERAGE * len(tokens)))


def _score(chunk: _Chunk, tokens: list[str], index: KnowledgeIndex) -> float:
    total = index.size
    score = 0.0
    matched = 0
    for token in tokens:
        stem = _stem(token)
        in_heading = stem in chunk.heading_tokens
        count = chunk.tokens.get(stem, 0)
        if not in_heading and count == 0:
            continue
        matched += 1
        idf = math.log(1 + total / (1 + index.document_frequency.get(stem, 0)))
        score += idf * ((HEADING_WEIGHT if in_heading else 0.0) + 1 + math.log(1 + count))
    if matched < _needed(tokens):
        return 0.0  # one common word is not a match for a different term
    if len(tokens) > 1 and matched == len(tokens):
        score *= 1.5  # reward chunks that hold every token of a multi-word query
    return score


def _cells(row: str) -> list[str]:
    parts = [c.strip() for c in row.strip().strip("|").split("|")]
    return parts


def _pieces(text: str) -> list[str]:
    """Break ``text`` into pieces of at most ``MAX_PASSAGE_CHARS``, on sentence ends first."""
    text = " ".join(_MARKUP.sub("", text).split())
    if len(text) <= MAX_PASSAGE_CHARS:
        return [text] if text else []
    pieces: list[str] = []
    current = ""
    for sentence in _SENTENCE_END.split(text):
        candidate = f"{current} {sentence}".strip()
        if len(candidate) <= MAX_PASSAGE_CHARS:
            current = candidate
            continue
        if current:
            pieces.append(current)
        while len(sentence) > MAX_PASSAGE_CHARS:  # a very long sentence: cut on a space
            cut = sentence.rfind(" ", 0, MAX_PASSAGE_CHARS)
            cut = cut if cut > 0 else MAX_PASSAGE_CHARS
            pieces.append(sentence[:cut].rstrip())
            sentence = sentence[cut:].lstrip()
        current = sentence
    if current:
        pieces.append(current)
    return pieces


def _units(chunk: _Chunk) -> list[str]:
    """The retrievable units of a chunk: one per table row, one per paragraph or list item."""
    units: list[str] = []
    header: list[str] = []
    for line in chunk.body.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith((">", "```")):
            continue
        if stripped.startswith("|"):
            cells = _cells(stripped)
            if set("".join(cells)) <= set("-: "):
                continue  # the separator row
            if not header:
                header = cells
                continue
            labelled = [
                f"{header[i]}: {cell}" if i < len(header) and header[i] else cell
                for i, cell in enumerate(cells)
                if cell
            ]
            units.append("; ".join(labelled))
        else:
            units.append(stripped.lstrip("-> ").strip())
            header = []
    return [u for u in units if u]


def _unit_hits(unit: str, tokens: list[str], heading: frozenset[str] = frozenset()) -> int:
    """Query tokens found in ``unit``, or in the heading of its chunk when ``heading`` is given."""
    stems = set(_stems(unit)) | heading
    return sum(1 for t in tokens if _stem(t) in stems)


def search(query: str, locale: str, *, limit: int = MAX_PASSAGES) -> list[Passage]:
    """Passages that best match ``query`` in ``locale``; ``[]`` when nothing matches."""
    index = index_for(locale)
    tokens = query_tokens(query)
    if index is None or not tokens:
        return []
    ranked = sorted(
        ((_score(chunk, tokens, index), chunk) for chunk in index.chunks),
        key=lambda pair: (-pair[0], pair[1].source, pair[1].heading),
    )
    out: list[Passage] = []
    for score, chunk in ranked:
        if score < MIN_SCORE or len(out) >= limit:
            break
        units = _units(chunk)
        # The heading counts for the paragraphs under it only when it holds every query word,
        # that is, when the whole section is about the term. Otherwise a paragraph must cover
        # the query by itself.
        about = (
            chunk.heading_tokens
            if all(_stem(t) in chunk.heading_tokens for t in tokens)
            else frozenset()
        )
        best = sorted(
            range(len(units)),
            key=lambda i: (-_unit_hits(units[i], tokens), -_unit_hits(units[i], tokens, about), i),
        )
        picked = next(
            (i for i in best if _unit_hits(units[i], tokens, about) >= _needed(tokens)), None
        )
        if picked is None:
            continue
        pieces = _pieces(units[picked])
        # A second piece is kept only when it is more than a dangling fragment.
        keep = [p for i, p in enumerate(pieces[:2]) if i == 0 or len(p) >= MIN_SECOND_PIECE_CHARS]
        for piece in keep:
            if len(out) >= limit:
                break
            out.append(Passage(chunk.source, chunk.frame, chunk.heading, piece))
    return out
