# Architecture diagrams

`simtj-city-aws-architecture.drawio` is generated. Do not edit it by hand: change
the generator or `ARCHITECTURE_CONTEXT.md`, then regenerate.

| File | Purpose |
|---|---|
| `ARCHITECTURE_CONTEXT.md` | The facts the diagram draws, taken from code, with sources |
| `tools/build_architecture.py` | Generator (stdlib only). Refuses to write a file whose edges cross a shape |
| `tools/critique_drawio.py` | Checker for `.kiro/skills/drawio-aws-quality-critique/SKILL.md` |
| `tools/check_routing.py` | The skill's routing pass, extended to the edge end ports |

## Regenerate and verify

```bash
python3 docs/diagrams/tools/build_architecture.py
python3 docs/diagrams/tools/critique_drawio.py docs/diagrams/simtj-city-aws-architecture.drawio
python3 docs/diagrams/tools/check_routing.py docs/diagrams/simtj-city-aws-architecture.drawio
```

Both checks must pass. Then look at it: the checkers cannot judge label overlap
or readability.

```bash
# draw.io desktop; page indexes start at 1
/Applications/draw.io.app/Contents/MacOS/draw.io --export --format png \
  --page-index 1 --scale 0.6 --output /tmp/page1.png docs/diagrams/simtj-city-aws-architecture.drawio
```

Open in the browser with the AWS library: <https://app.diagrams.net/?libs=aws4>

## Pages

1. System overview
2. Simulation run lifecycle
3. AI: Spín, product agents, approval
4. Study area, network prep, demand
5. CDK stacks and deploy order

Generated 2026-12-01 from `main` at `31ad2b6`.
