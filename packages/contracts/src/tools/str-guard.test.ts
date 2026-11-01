import { describe, expect, it } from 'vitest';
import { GenerationError } from './json-schema.js';
import { assertNoUnconstrainedStr } from './str-guard.js';

const CONSTRAINED = `class FieldError(ContractModel):
    model_config = ConfigDict(
        extra="forbid",
    )
    code: Literal[
        "VALIDATION_ERROR",
    ]
    message: Annotated[str, Field(max_length=500)]
    path: Annotated[str, Field(max_length=512, pattern="^(\\\\/([^~/]|~[01])*)*$")]
    correlation_id: Annotated[
        str,
        Field(
            alias="correlationId",
            pattern="^[0-9a-f]{8}$",
        ),
    ]
    tags: Annotated[list[Annotated[str, Field(max_length=5)]], Field(max_length=3)]
    retryable: bool
`;

function lines(models: string): readonly string[] {
  try {
    assertNoUnconstrainedStr(models);
  } catch (err) {
    expect(err).toBeInstanceOf(GenerationError);
    return (err as GenerationError).lines;
  }
  return [];
}

describe('assertNoUnconstrainedStr (GEN-STR, DC-24)', () => {
  it('passes when every str carries max_length or pattern', () => {
    expect(lines(CONSTRAINED)).toEqual([]);
  });

  it('passes for an optional constrained str with a MISSING or None sentinel', () => {
    const missing =
      'class Doc(ContractModel):\n    a: Annotated[str | MISSING, Field(pattern="^x$")] = MISSING\n';
    const none = 'class Doc(ContractModel):\n    b: Annotated[str | None, Field(max_length=5)] = None\n';
    expect(lines(missing)).toEqual([]);
    expect(lines(none)).toEqual([]);
  });

  it.each([
    ['name: str', 'Doc.name'],
    ['name: str | MISSING = MISSING', 'Doc.name'],
    ['names: Annotated[list[str], Field(max_length=3)]', 'Doc.names'],
    ['labels: dict[str, int]', 'Doc.labels'],
    ['pair: tuple[\n        str,\n        int,\n    ]', 'Doc.pair'],
    ['name: Annotated[str, Field(alias="n")]', 'Doc.name'],
  ])('fails for %j', (field, owner) => {
    const models = `${CONSTRAINED}\n\nclass Doc(ContractModel):\n    ${field}\n`;
    expect(lines(models)).toEqual([`GEN-STR ${owner}: unconstrained str (Requirement 20.12)`]);
  });

  it('fails for a type alias over a bare str', () => {
    expect(lines('type Name = str\n')).toEqual([
      'GEN-STR Name.__value__: unconstrained str (Requirement 20.12)',
    ]);
  });
});
