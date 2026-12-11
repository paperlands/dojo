#!/usr/bin/env bash
# Guardrail for default-to-zero comments across lib/ and authored assets/js/.
# Enforces: zero block comments (JS), zero multi-line comment runs, max 2 comments/file.
set -euo pipefail
cd "$(dirname "$0")/../.." || exit 1

status=0

node -e '
const fs = require("fs");
const path = require("path");

const MAX_PER_FILE = 2;
const VENDOR_SKIP = [
    "assets/js/vendor/",
    "assets/js/utils/three-addons/",
    "assets/js/utils/three.core.min.js",
    "assets/js/utils/three.module.min.js",
    "assets/js/utils/threetext.js",
    "assets/js/utils/threeorbital.js",
    "assets/js/utils/earcut.js",
    "assets/js/utils/mediabunny.min.mjs",
];

const isVendored = (rel) => VENDOR_SKIP.some((p) => (p.endsWith("/") ? rel.startsWith(p) : rel === p));
const REGEX_KW = new Set(["return","throw","case","in","of","instanceof","typeof","void","delete","new","yield","await","else","do","export","default"]);
const CTRL_KW = new Set(["if","while","for","with"]);
const isIdentStart = (c) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_" || c === "$" || c.charCodeAt(0) > 127;
const isIdentPart = (c) => isIdentStart(c) || (c >= "0" && c <= "9");

function scanJS(src) {
    const n = src.length;
    let i = 0, line = 1, regexAllowed = true, lastWord = "";
    const tmpl = [], parens = [];
    const lineComments = [], blockComments = [];

    while (i < n) {
        const ch = src[i], next = i + 1 < n ? src[i + 1] : "";
        if (ch === "/" && next === "/") {
            lineComments.push(line);
            i += 2;
            while (i < n && src[i] !== "\n" && src[i] !== "\r") i++;
            continue;
        }
        if (ch === "/" && next === "*") {
            blockComments.push(line);
            i += 2;
            while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
                if (src[i] === "\n") line++;
                i++;
            }
            if (i < n) i += 2;
            continue;
        }
        if (ch === "\x27" || ch === "\"") {
            const q = ch; i++;
            while (i < n) {
                const c = src[i++];
                if (c === "\n") line++;
                else if (c === "\\" && i < n) { if (src[i++] === "\n") line++; }
                else if (c === q) break;
            }
            regexAllowed = false; lastWord = ""; continue;
        }
        if (ch === "`") {
            i++;
            while (i < n) {
                const c = src[i];
                if (c === "\\" && i + 1 < n) { if (src[i + 1] === "\n") line++; i += 2; continue; }
                if (c === "`") { i++; regexAllowed = false; lastWord = ""; break; }
                if (c === "$" && src[i + 1] === "{") { i += 2; tmpl.push(0); regexAllowed = true; lastWord = ""; break; }
                if (c === "\n") line++;
                i++;
            }
            continue;
        }
        if (ch === "}" && tmpl.length > 0 && tmpl[tmpl.length - 1] === 0) {
            tmpl.pop(); i++;
            while (i < n) {
                const c = src[i];
                if (c === "\\" && i + 1 < n) { if (src[i + 1] === "\n") line++; i += 2; continue; }
                if (c === "`") { i++; regexAllowed = false; lastWord = ""; break; }
                if (c === "$" && src[i + 1] === "{") { i += 2; tmpl.push(0); regexAllowed = true; lastWord = ""; break; }
                if (c === "\n") line++;
                i++;
            }
            continue;
        }
        if (ch === "/" && regexAllowed) {
            i++; let inClass = false;
            while (i < n) {
                const c = src[i++];
                if (c === "\\" && i < n) i++;
                else if (c === "[") inClass = true;
                else if (c === "]") inClass = false;
                else if (c === "/" && !inClass) break;
            }
            while (i < n && isIdentPart(src[i])) i++;
            regexAllowed = false; lastWord = ""; continue;
        }
        if (ch === "\n") { line++; i++; continue; }
        if (ch === " " || ch === "\t" || ch === "\r" || ch === "\f" || ch === "\v") { i++; continue; }
        if (isIdentStart(ch)) {
            let s = i++;
            while (i < n && isIdentPart(src[i])) i++;
            const w = src.slice(s, i);
            regexAllowed = REGEX_KW.has(w); lastWord = w; continue;
        }
        if (ch >= "0" && ch <= "9") {
            i++; while (i < n && (isIdentPart(src[i]) || src[i] === ".")) i++;
            regexAllowed = false; lastWord = ""; continue;
        }
        if (ch === "{") { if (tmpl.length) tmpl[tmpl.length - 1]++; i++; regexAllowed = true; lastWord = ""; continue; }
        if (ch === "}") { if (tmpl.length) tmpl[tmpl.length - 1]--; i++; regexAllowed = true; lastWord = ""; continue; }
        if (ch === "(") { parens.push(CTRL_KW.has(lastWord)); i++; regexAllowed = true; lastWord = ""; continue; }
        if (ch === ")") { regexAllowed = parens.pop() ?? false; i++; lastWord = ""; continue; }
        if (ch === "]") { i++; regexAllowed = false; lastWord = ""; continue; }
        if ((ch === "+" && next === "+") || (ch === "-" && next === "-")) { i += 2; lastWord = ""; continue; }
        i++; regexAllowed = true; lastWord = "";
    }
    return { lineComments, blockComments };
}

function walk(dir, out = []) {
    for (const f of fs.readdirSync(dir)) {
        const full = path.join(dir, f);
        if (fs.statSync(full).isDirectory()) walk(full, out);
        else if (f.endsWith(".js") && !isVendored(full)) out.push(full);
    }
    return out;
}

const issues = [];
let total = 0;
const files = walk("assets/js");
for (const file of files) {
    const { lineComments, blockComments } = scanJS(fs.readFileSync(file, "utf8"));
    total += lineComments.length + blockComments.length;
    for (const ln of blockComments) issues.push(`${file}:${ln}: block comment forbidden`);
    for (let k = 1; k < lineComments.length; k++) {
        if (lineComments[k] === lineComments[k - 1] + 1) {
            issues.push(`${file}:${lineComments[k - 1]}-${lineComments[k]}: multi-line comment block forbidden`);
        }
    }
    if (lineComments.length > MAX_PER_FILE) {
        issues.push(`${file}: ${lineComments.length} comments (max ${MAX_PER_FILE})`);
    }
}
if (issues.length) {
    console.error("comment_verify (JS) violations:");
    for (const msg of issues) console.error("  " + msg);
    process.exit(1);
}
console.log(`comment_verify (JS): ok (${total} comments across ${files.length} authored files)`);
' || status=1

elixir -e '
max_per_file = 2
files = Path.wildcard("lib/**/*.ex") |> Enum.sort()
{total, issues} =
  Enum.reduce(files, {0, []}, fn file, {tot, acc} ->
    src = File.read!(file)
    {:ok, _ast, comments} = Code.string_to_quoted_with_comments(src, file: file)
    lines = comments |> Enum.map(& &1.line) |> Enum.uniq() |> Enum.sort()
    runs =
      lines
      |> Enum.chunk_every(2, 1, :discard)
      |> Enum.filter(fn [a, b] -> b == a + 1 end)
      |> Enum.map(fn [a, b] -> "#{file}:#{a}-#{b}: multi-line comment block forbidden" end)
    over =
      if length(lines) > max_per_file,
        do: ["#{file}: #{length(lines)} comments (max #{max_per_file})"],
        else: []
    {tot + length(lines), acc ++ runs ++ over}
  end)

if issues != [] do
  IO.puts(:stderr, "comment_verify (Elixir) violations:")
  Enum.each(issues, &IO.puts(:stderr, "  " <> &1))
  System.halt(1)
else
  IO.puts("comment_verify (Elixir): ok (#{total} comments across #{length(files)} files)")
end
' || status=1

exit "$status"
