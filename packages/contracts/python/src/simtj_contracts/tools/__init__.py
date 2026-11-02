"""Generation-time tools for the Python twin of @simtj/contracts.

These modules are spawned by ``dist/tools/generate.js`` (``src/tools/generate.ts``) through
``uv run --frozen python -m simtj_contracts.tools.<name>`` after the Pydantic models are
generated. They write the Python-side committed artifacts under ``fixtures/parity/py/`` and
are compared byte-for-byte by ``check:generated`` (task 16.3). Nothing at runtime imports
them: they exist only for the build.
"""
