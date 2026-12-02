# Spín SUMO knowledge base

Reference knowledge for **Spín**, the AI Helper of SimTJ City (the helper mode of the planning product agent). It explains how SUMO works and how SimTJ City builds on it, in **en-US** and **es-MX**.

Status: **merged, and used by Spín through `lookup_sumo_term`** (see "How Spín uses these files"). The Helper system prompt and the tool descriptions are unchanged.

## The most important rule

SUMO and SimTJ City use different vocabularies and, in places, the same word for different things (for example "time step", "duration", "headway", "stop", "waiting time", "throughput", "run"). Every file here separates the two with tags:

- `[SUMO]`: how SUMO works, from the official documentation.
- `[SimTJ City]`: how this product names, builds, limits or shows it.

Start with `00-sumo-vs-simtj-city.md`.

## Files

Each file exists in `en-US/` and `es-MX/` with the same name and the same structure.

| File | Frame | Content |
|---|---|---|
| `00-sumo-vs-simtj-city.md` | both | Rules for answering, trap words, product concepts with no SUMO equivalent, SUMO features the product does not offer, UI wording versus SUMO wording. |
| `01-sumo-basics.md` | SUMO, with product notes | What SUMO is, inputs, time step, randomness, programs. |
| `02-network.md` | SUMO, with product notes | Edges, lanes, junctions, connections, projection, OpenStreetMap import, ids. |
| `03-demand-and-vehicles.md` | SUMO, then SimTJ City | Vehicle types, routes, trips, flows, insertion, routing; then the product's synthetic demand build. |
| `04-signals-and-transit.md` | SUMO, then SimTJ City | Traffic light programs, signal states, joined lights; bus stops, headway; then the product's edits. |
| `05-outputs-and-metrics.md` | SUMO outputs, then SimTJ City | tripinfo, summary, edgeData, fcd; the five comparison metrics; congestion layer; failure modes; comparability. |
| `06-simtj-ui-concepts.md` | SimTJ City | Product vocabulary, id chain, the six-step Setup flow, Edit mode, run launch, replay, comparison, map context. |
| `07-answer-guidelines.md` | both | How Spín uses the knowledge, word choice, tool routing, model answers. |
| `SOURCES.md` | | Official SUMO pages and repository files each file draws on. |
| `VERIFIED_AGAINST_SUMO_1.28.0.md` | | Defaults and names checked against the pinned SUMO 1.28.0 binaries, and the differences found. |

## Where the information comes from

- SUMO behavior: the official SUMO documentation, https://sumo.dlr.de/docs/ (see `SOURCES.md`). Paraphrased, not copied.
- SimTJ City behavior: the repository, namely `README.md`, `docs/ARCHITECTURE_V2.md`, `docs/DATA_MODEL.md`, `.kiro/steering/*.md`, `.kiro/specs/scenario-setup-ux/`, `.kiro/specs/synthetic-demand/`, the Spín system prompt, the sumo-runner code, and the shipped UI catalogs.

When the shipped UI catalog and a spec use different words, these files use the shipped UI wording and say so.

## How Spín uses these files

`helper/knowledge.py` indexes the topic files `00` to `06` of the request locale. `07`, this README, `SOURCES.md` and `VERIFIED_AGAINST_SUMO_1.28.0.md` are not indexed.

- **Only on a glossary miss.** `lookup_sumo_term` answers from the short glossary first, exactly as before. When the glossary has no entry and the knowledge base has a match, the result also carries `reference`: a note and up to four short passages (at most 380 characters each), each with its source file, its frame (`SUMO`, `SimTJ City` or `both`) and its heading. With no match the result is the old `found: false` answer.
- **Why passages, not files.** Tool results are neutralized to 400 characters per string, and a result may not exceed 32 KB. Whole sections would be cut mid-sentence.
- **Same trust rules as any tool result.** Passages arrive inside the `simtj-data` block, as data. Numbers in a passage (for example the 300 s default teleport timeout) become numbers the reply may quote, like any tool number. Fixture counts were removed from the files for that reason.
- **What does not travel through the tool.** The answering rules in `00` (keep the two frames apart) and `07` are not tool output and are not in the system prompt. Changing the prompt changes `PROMPT_VERSION`, and every recorded eval then needs a live re-record, which only a human may run. See "Follow-up".
- **Shipping.** The Dockerfile copies this folder into the package data directory (`simtj_planning_agent/data/knowledge/sumo`), like `banned-wording.json`. In a repository checkout the loader reads this folder directly.
- **Ranking.** Deterministic keyword match with accent folding, inverse-document-frequency weights and a coverage rule (a passage must hold at least three quarters of the query words, or sit under a heading that holds them all). A query with no match returns nothing, never a guess.

## Follow-up (needs a human)

- Add one rule to `helper-system.v1.md`: when `lookup_sumo_term` returns `reference`, explain from it, say whether a passage describes SUMO or SimTJ City, and never present reference text as a fact about the user's project. This changes `PROMPT_VERSION`, so the recordings under `evals/helper/recordings/` must be re-recorded with `evals/record.py --live`, which needs AWS credentials and `SIMTJ_LIVE_AGENT_TESTS=1`.
- Check with the live model that it uses `reference` when `found` is `false`. Prompt rule 5 says to report missing data when a tool finds nothing, and a model may follow it literally. No test here can show that.

## Decisions taken

| # | Question | Decision |
|---|---|---|
| 1 | Spanish wording when the spec and the shipped UI differ | Use the shipped UI wording (for example "Preparar el tránsito", "Número de repetibilidad"). |
| 2 | Spanish word for a road segment | "tramo de calle", as in the shipped UI and Spín's glossary. |
| 3 | Run launch screen | Keep the section as written from the design brief. Spín checks the live screen before quoting exact controls. |
| 4 | Congestion class names in Spanish replies | **Keep the tool's English names and add the Spanish gloss in parentheses**, for example `Heavy` (intenso). Never use the gloss alone. |
| 5 | Check quoted SUMO defaults against the pinned version | Done on 1.28.0. All checked values match except three wording differences, recorded in `VERIFIED_AGAINST_SUMO_1.28.0.md`. |

## Review checklist for the owner

1. Are the `[SUMO]` and `[SimTJ City]` boundaries right? The trap table in `00` is the most important part to check.
2. Is the es-MX wording right? Terms come from the shipped catalogs (`tramo de calle`, `Preparar el tránsito`, `Número de repetibilidad`, `corrida`, `línea base`, `candidata`). The Spanish congestion-class glosses are added here and always follow the English tool name (decision 4).
3. No open decisions remain. Known limits of the version check (x86_64 only, and statements not individually verified) are listed in `VERIFIED_AGAINST_SUMO_1.28.0.md`.
4. Ownership: the folder lives under `services/agents/planning/**` (`planning-agent`). Confirm that owner accepts it before merge.

## Licensing and attribution

SUMO documentation content is rephrased here. SUMO is open source (EPL 2.0). Source links are in `SOURCES.md`.
