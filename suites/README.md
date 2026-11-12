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

Each grader has an optional `weight` (default 1). A case's score is the weighted average of its graders, from 0 to 1.

More graders arrive in milestone 3: the AI-tell detector, LLM judges with rubrics, and running code against hidden tests.
