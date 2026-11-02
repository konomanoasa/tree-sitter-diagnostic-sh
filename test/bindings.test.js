import assert from "node:assert/strict";
import { test } from "node:test";
import DiagnosticSH from "@konomanoasa/tree-sitter-diagnostic-sh";
import Parser from "tree-sitter";

test("Node.js language exposes a missing redirection target as a fault and provides node metadata", () => {
  const parser = new Parser();
  parser.setLanguage(DiagnosticSH);
  const source = "cat >\n";
  const tree = parser.parse(source);
  assert.equal(tree.rootNode.type, "program");
  assert.equal(tree.rootNode.hasError, false);
  assert.equal(tree.rootNode.text, source);
  assert.match(tree.rootNode.toString(), /fault: \(redirection_target_gap\)/);
  assert.ok(
    DiagnosticSH.nodeTypeInfo.some(
      (node) => node.type === "redirection_target_gap" && node.named,
    ),
  );
});
