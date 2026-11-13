"use client";

import { useEffect, useRef } from "react";
import { basicSetup } from "codemirror";
import { yaml } from "@codemirror/lang-yaml";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

/** Colors from the app's tokens. */
const theme = EditorView.theme(
  {
    "&": { color: "#e8eaf0", backgroundColor: "#080a0e", fontSize: "13px", height: "100%" },
    ".cm-scroller": { fontFamily: "var(--font-geist-mono), ui-monospace, monospace", lineHeight: "1.6" },
    ".cm-content": { caretColor: "#a597ff", padding: "10px 0" },
    ".cm-cursor": { borderLeftColor: "#a597ff" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "rgb(139 124 255 / 0.25) !important" },
    ".cm-gutters": { backgroundColor: "#080a0e", color: "#4a5263", border: "none", borderRight: "1px solid #232833" },
    ".cm-activeLine": { backgroundColor: "rgb(255 255 255 / 0.025)" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#9aa3b5" },
    ".cm-foldPlaceholder": { backgroundColor: "#1a1e27", border: "none", color: "#9aa3b5" },
    ".cm-issue-line": { backgroundColor: "rgb(242 102 122 / 0.12)" },
    ".cm-tooltip": { backgroundColor: "#12151c", border: "1px solid #303746" },
    ".cm-searchMatch": { backgroundColor: "rgb(245 184 75 / 0.25)" },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: [t.propertyName, t.definition(t.propertyName)], color: "#a597ff" },
  { tag: [t.string, t.special(t.string)], color: "#9fd9b8" },
  { tag: [t.number, t.bool, t.null], color: "#f5b84b" },
  { tag: [t.comment, t.lineComment], color: "#636c7e", fontStyle: "italic" },
  { tag: [t.keyword, t.operator, t.punctuation, t.separator], color: "#9aa3b5" },
  { tag: [t.typeName, t.labelName], color: "#7cc4ff" },
]);

/** Lines with problems get a red wash. */
const setIssueLines = StateEffect.define<number[]>();
const issueField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(setIssueLines)) {
        const b = new RangeSetBuilder<Decoration>();
        const doc = tr.state.doc;
        for (const n of [...new Set(e.value)].sort((x, y) => x - y)) if (n >= 1 && n <= doc.lines) b.add(doc.line(n).from, doc.line(n).from, Decoration.line({ class: "cm-issue-line" }));
        deco = b.finish();
      }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function YamlEditor({ value, onChange, issueLines = [], onSave, className }: { value: string; onChange: (v: string) => void; issueLines?: number[]; onSave?: () => void; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const changeRef = useRef(onChange);
  const saveRef = useRef(onSave);
  useEffect(() => {
    changeRef.current = onChange;
    saveRef.current = onSave;
  });

  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          keymap.of([{ key: "Mod-s", preventDefault: true, run: () => (saveRef.current?.(), true) }]),
          basicSetup,
          yaml(),
          theme,
          syntaxHighlighting(highlight),
          issueField,
          EditorState.tabSize.of(2),
          EditorView.updateListener.of((u) => u.docChanged && changeRef.current(u.state.doc.toString())),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // Created once; later values sync below without rebuilding the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Outside changes (the form, a template) replace the text.
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  const linesKey = issueLines.join(",");
  useEffect(() => {
    view.current?.dispatch({ effects: setIssueLines.of(linesKey ? linesKey.split(",").map(Number) : []) });
  }, [linesKey]);

  return <div ref={host} className={className} />;
}
