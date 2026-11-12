# Writing a suite

A suite is one YAML file in this folder. Evalbench loads every `.yaml` file here except those under `fixtures/`.

```yaml
id: my-suite                # letters, digits, dash, underscore
name: My suite
description: What this suite tests.
category: writing           # coding | writing | creative | image | general

defaults:
  system: You are a helpful assistant.   # optional
  temperature: 0.7                        # optional; the model default if left out
  maxOutputTokens: 2048                   # hard limit per answer, also the worst-case cost
  expectedOutputTokens: 500               # typical length, for cost estimates

vars:                       # template variables for every case
  tone: friendly

fixtures:                   # files that become template variables
  resume: fixtures/resume.md

graders:                    # applied to every case
  - type: contains
    value: "{{expected}}"

cases:
  - id: first-case
    prompt: Write a {{tone}} note using this résumé:\n{{resume}}
    expected: something
    graders:                # added to the suite-wide graders for this case
      - type: word-count
        max: 300
```

Use `prompt` for a single message, or `messages` for a conversation:

```yaml
  - id: follow-up
    messages:
      - { role: user, content: Name a prime number. }
      - { role: assistant, content: "7" }
      - { role: user, content: Now a bigger one. }
```

## Graders available now

| type | Options | Passes when |
|---|---|---|
| `contains` | `value`, `caseSensitive` (default false) | the answer contains `value` |
| `not-contains` | `value`, `caseSensitive` | the answer doesn't contain `value` |
| `regex` | `pattern`, `flags` (default `i`) | the pattern matches |
| `word-count` | `min`, `max` | the word count is in range |
| `ai-tells` | `passBelow` (default 4), `maxPer1000` (default 15) | AI tells per 1,000 words are at or below `passBelow`. Scores fall to 0 at `maxPer1000`. Rules live in `config/ai-tells.yaml`. |
| `judge` | `rubric`, `judges`, `reference`, `instructions`, `passAt` (default 0.7) | the judge panel's average score reaches `passAt` |
| `code-tests` | `language` (`python` or `javascript`), `tests`, `timeoutSec` (default 20) | every hidden test passes. Scores are the share of tests passed. Needs Docker. |

Each grader has an optional `weight` (default 1). A case's score is the weighted average of its graders, from 0 to 1. A grader that can't run (no judges set, Docker stopped) is left out of the score and shown as skipped.

### Judges

```yaml
graders:
  - type: judge
    rubric:
      - name: Follows the brief
        description: Three sentences, mentions Sam and Biscuit.
        weight: 2
      - name: Tone
        description: Warm and plain, without clichés.
    reference: An example of a strong answer (optional).
    instructions: Anything else the judges should know (optional).
    judges: [openrouter:anthropic/claude-sonnet-5.5]   # optional; defaults to the panel in Settings
```

Each judge scores every criterion from 1 to 10 with a reason. Criterion scores are weighted and averaged, then averaged across judges. A judge from the same lab as the answering model is left out when other judges are available. Verdicts are cached, so re-running an unchanged case costs nothing.

### Code tests

The answer's code is taken from its longest fenced code block in the right language (or the whole answer if there's none). It runs in a Docker container with no network, read-only files, 512 MB of memory, one CPU and a time limit.

Python tests are functions whose names start with `test`; the answer's functions are already imported:

```yaml
  - type: code-tests
    language: python
    tests: |
      def test_basic():
          assert fizzbuzz(3) == ["1", "2", "Fizz"]
```

JavaScript tests use `test(name, fn)` and Node's `assert`:

```yaml
  - type: code-tests
    language: javascript
    tests: |
      test("basic", () => assert.equal(isPalindrome("racecar"), true));
```
