import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTreeSitter, packageName, root } from "../scripts/tree-sitter.js";
import {
  configuration,
  execute,
  referencePlatform,
  run,
  unpackNpmArchive,
} from "./support/build.js";

const commandTimeoutMs = 60_000;

function temporaryDirectory(suffix) {
  const cache = join(root, "node_modules", ".cache");
  mkdirSync(cache, { recursive: true });
  return mkdtempSync(join(cache, `${packageName}-${suffix}-`));
}

test("npm metadata matches the grammar and license", {
  skip: !referencePlatform,
}, () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const lock = JSON.parse(
    readFileSync(join(root, "package-lock.json"), "utf8"),
  );
  const { metadata } = configuration;
  assert.equal(pkg.name, "@konomanoasa/tree-sitter-diagnostic-sh");
  for (const key of ["version", "description", "license"])
    assert.equal(pkg[key], metadata[key], key);
  assert.equal(pkg.repository, `git+${metadata.links.repository}.git`);
  assert.equal(lock.packages[""].name, pkg.name);
  assert.equal(lock.packages[""].version, pkg.version);
  assert.ok(
    readFileSync(join(root, "LICENSE"), "utf8").startsWith(
      `${pkg.license} License`,
    ),
  );
  assert.equal(configuration.bindings.python, true);
  assert.equal(configuration.bindings.rust, true);
});

function checkGenerated(directory, expectedStatus) {
  return execute(
    process.execPath,
    ["scripts/check-generated.js"],
    directory,
    expectedStatus,
  ).stderr;
}

test("generation reports stale and missing files without rewriting them", {
  skip: !referencePlatform,
}, () => {
  const cache = join(root, "node_modules", ".cache");
  mkdirSync(cache, { recursive: true });
  const directory = mkdtempSync(join(cache, "generated-check-"));
  try {
    const paths = new Set(["package.json", "scripts", "tree-sitter.json"]);
    for (const { path, "external-files": files } of configuration.grammars) {
      paths.add(join(path, "grammar.js"));
      paths.add(join(path, "src"));
      for (const file of files ?? []) paths.add(file);
    }
    for (const path of paths)
      cpSync(join(root, path), join(directory, path), { recursive: true });

    checkGenerated(directory, 0);
    const header = join(directory, "src", "tokens.h");
    const changed = `${readFileSync(header, "utf8")}\n`;
    writeFileSync(header, changed);
    const stale = checkGenerated(directory, 1);
    assert.ok(stale.includes(join("src", "tokens.h")), stale);
    assert.equal(readFileSync(header, "utf8"), changed);

    rmSync(header);
    const missing = checkGenerated(directory, 1);
    assert.ok(missing.includes(join("src", "tokens.h")), missing);
    assert.equal(existsSync(header), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertArchiveGrammars(source, directory) {
  const generated = join(directory, "generated");
  const cliPackage = dirname(
    fileURLToPath(import.meta.resolve("tree-sitter-cli/package.json")),
  );
  const modules = join(directory, "node_modules");
  mkdirSync(modules);
  symlinkSync(cliPackage, join(modules, "tree-sitter-cli"), "junction");
  run(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      "import { generateParsers } from './scripts/tree-sitter.js'; generateParsers(process.argv[1]);",
      generated,
    ],
    source,
  );
  for (const { path } of configuration.grammars) {
    for (const file of ["grammar.json", "node-types.json", "parser.c"]) {
      const relative = join(path, "src", file);
      assert.ok(
        readFileSync(join(generated, relative)).equals(
          readFileSync(join(source, relative)),
        ),
        `npm archive differs after generation: ${relative}`,
      );
    }
  }
}

test("npm archives regenerate and build a parser that reports a missing fi", () => {
  const directory = temporaryDirectory("distribution");
  const runner = createTreeSitter();
  try {
    const source = unpackNpmArchive(directory);
    assertArchiveGrammars(source, directory);
    const library = join(
      directory,
      `diagnostic_sh.${process.platform === "win32" ? "dll" : "so"}`,
    );
    const built = runner.run(["build", source, "--output", library], {
      cwd: source,
      timeout: commandTimeoutMs,
    });
    assert.ifError(built.error);
    assert.equal(built.status, 0, built.stdout + built.stderr);

    const input = join(directory, "missing-fi.sh");
    writeFileSync(input, "if true; then :;\n");
    const parsed = runner.run(
      ["parse", "--lib-path", library, "--lang-name", "diagnostic_sh", input],
      { cwd: source, timeout: commandTimeoutMs },
    );
    assert.ifError(parsed.error);
    assert.equal(parsed.status, 0, parsed.stdout + parsed.stderr);
    assert.match(parsed.stdout, /\(fi_gap /);
  } finally {
    runner.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
