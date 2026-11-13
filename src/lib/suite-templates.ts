/** Starting points for the "New suite" button. Each is a small working suite. */
export const SUITE_TEMPLATES: { id: string; name: string; blurb: string; yaml: string }[] = [
  {
    id: "blank",
    name: "Blank",
    blurb: "One case and a simple check.",
    yaml: `# A new suite. See suites/README.md for every option.
id: my-suite
name: My suite
description: What this suite tests.
category: general
defaults:
  maxOutputTokens: 1024
  expectedOutputTokens: 200

cases:
  - id: first-case
    title: First case
    prompt: What is the capital of Australia? Answer with one word.
    expected: Canberra
    graders:
      - type: contains
        value: "{{expected}}"
`,
  },
  {
    id: "coding",
    name: "Coding",
    blurb: "Hidden tests run in the Docker sandbox.",
    yaml: `# Code answers are run against hidden tests in a Docker sandbox.
# Give each case a reference answer: running the suite with Mock Oracle
# then checks your tests accept a correct solution.
id: my-coding
name: My coding tasks
description: Functions checked by hidden tests.
category: coding
defaults:
  system: You are an expert software engineer. Reply with the complete code in a single fenced code block and nothing else.
  maxOutputTokens: 4096
  expectedOutputTokens: 350

cases:
  - id: slugify
    title: Slugify (Python)
    prompt: |
      Write a Python function \`slugify(title: str) -> str\` that lowercases the title, replaces every run of characters that aren't a-z or 0-9 with one "-", and trims "-" from both ends.
    reference: |
      \`\`\`python
      import re

      def slugify(title: str) -> str:
          return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
      \`\`\`
    graders:
      - type: code-tests
        language: python
        tests: |
          def test_spaces():
              assert slugify("Hello Big World") == "hello-big-world"

          def test_punctuation():
              assert slugify("What's new?!") == "what-s-new"

          def test_trim():
              assert slugify("  --Hi--  ") == "hi"
`,
  },
  {
    id: "writing",
    name: "Writing",
    blurb: "A judge rubric, AI-tell check and length limit.",
    yaml: `# Writing judged by your judge panel against a rubric, plus the AI-tell
# detector and a word-count check. Put long inputs in fixture files and
# use them as {{variables}}.
id: my-writing
name: My writing tasks
description: Short practical writing, judged on a rubric.
category: writing
defaults:
  maxOutputTokens: 1500
  expectedOutputTokens: 300

graders:
  - type: judge
    weight: 3
    rubric:
      - name: Does the job
        weight: 2
        description: Covers everything the prompt asks for, accurately.
      - name: Clear and specific
        description: Plain words, concrete details, no filler.
      - name: Tone
        description: Fits the reader and situation.
  - type: ai-tells

cases:
  - id: decline-meeting
    title: Decline a meeting
    prompt: |
      Write a short email declining a recurring weekly meeting with a colleague, Priya. I want to stay in the loop through the shared notes instead. Friendly, under 120 words.
    graders:
      - type: word-count
        max: 120
`,
  },
  {
    id: "creative",
    name: "Creative",
    blurb: "Craft rubric, repeated-phrase check, made for the arena.",
    yaml: `# Creative writing: a craft rubric, the AI-tell detector and a check for
# repeated phrases. Automatic scores are a first pass; the Arena's blind
# votes are the better judge here. Run with repeats to see variety.
id: my-creative
name: My creative prompts
description: Fiction and poetry, judged on craft.
category: creative
defaults:
  temperature: 1
  maxOutputTokens: 3000
  expectedOutputTokens: 700

graders:
  - type: judge
    weight: 4
    rubric:
      - name: Follows the brief
        weight: 2
        description: Does what the prompt asked (form, length, constraints).
      - name: Originality
        weight: 2
        description: Avoids the obvious take and stock imagery.
      - name: Prose
        weight: 2
        description: Precise, concrete language with rhythm.
    instructions: A competent but predictable piece is a 5 or 6, not an 8.
  - type: ai-tells
  - type: repetition
    weight: 0.5

cases:
  - id: flash-fiction
    title: Flash fiction, a lost key
    prompt: Write a 300-word story about a key that no longer opens anything. No dialogue.
    graders:
      - type: word-count
        min: 250
        max: 350
`,
  },
  {
    id: "image",
    name: "Image",
    blurb: "Image prompts, a vision judge checklist and text checks.",
    yaml: `# Image generation. Only image models run these cases. A judge that can
# see images scores each one against the case's checklist, and image-text
# has a vision model read back any text in the image.
id: my-images
name: My image prompts
description: Image prompts checked by a vision judge.
category: image
defaults:
  output: image

graders:
  - type: judge
    weight: 3
    rubric:
      - name: Follows the prompt
        weight: 3
        description: "Check every item: {{checklist}}"
      - name: Image quality
        description: No artifacts, melted shapes or broken anatomy.

cases:
  - id: shop-sign
    title: Shop sign
    prompt: A painted wooden sign outside a bookshop that reads "OPEN 9 TO 5", in afternoon light.
    image:
      aspectRatio: "4:3"
    vars:
      checklist: a painted wooden sign; the text OPEN 9 TO 5 spelled exactly; a bookshop; afternoon light.
    graders:
      - type: image-text
        text: OPEN 9 TO 5
      - type: image-size
        aspectRatio: "4:3"
        tolerance: 0.05
`,
  },
];
