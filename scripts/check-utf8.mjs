// Fatal UTF-8 gate for checked-in text sources.
//
// Why this exists: a Windows editor / PowerShell `Set-Content` round-trip
// re-encoded Chinese sources once (UTF-16 / mangled bytes) and the damage
// only surfaced later as a Cargo.toml that was "not valid UTF-8" in CI
// packaging, long after the edit. Decoding every text source with a fatal
// decoder here turns that into an immediate, named failure at the gate
// instead of a mojibake file that still parses. (Mojibake that stays valid
// UTF-8 -- double-encoded text -- is out of reach of any decoder; this gate
// catches the byte-level corruption, which is the kind that broke builds.)
//
//   node scripts/check-utf8.mjs            scan the tree, exit 1 on a hit
//   node scripts/check-utf8.mjs a.ts b.rs  only these files
//
// A file fails when it is not valid UTF-8, carries a UTF-16/32 BOM (the
// PowerShell re-encode signature; ASCII-only UTF-16 is byte-wise "valid"
// UTF-8 full of NULs, so the decoder alone would wave it through -- hence
// also a NUL-density check, set well above the single literal NUL a test
// string may legitimately hold, e.g. src/dev/__tests__/http-body.test.ts),
// or starts with a UTF-8 BOM -- legal UTF-8, but it breaks
// JSON/TOML parsers and is the same re-encode signature. The one exception
// is .ps1/.bat, where a UTF-8 BOM is the correct way to keep non-ASCII
// text readable by Windows PowerShell 5.1.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Text-source roots, scanned recursively. Build output (`target`,
 *  `node_modules`, `dist`) is not source and is skipped wherever it sits;
 *  binaries (sidecar .exe, icons, .gguf fixtures) fall out through the
 *  extension list below rather than a directory denylist. */
const ROOTS = ['src', 'src-tauri', 'scripts', '.github/workflows']
const SKIP_DIRS = new Set(['.git', 'dist', 'node_modules', 'target'])

const TEXT_EXTS = new Set([
  '.bat', '.cjs', '.css', '.entitlements', '.gradle', '.html', '.in', '.ini',
  '.js', '.json', '.jsonl', '.jsx', '.kt', '.kts', '.lock', '.md', '.mjs',
  '.mm', '.nsh', '.pbxproj', '.plist', '.properties', '.ps1', '.py', '.rs',
  '.sh', '.storyboard', '.svg', '.swift', '.toml', '.ts', '.tsv', '.tsx',
  '.txt', '.xcprivacy', '.xcscheme', '.xcsettings', '.xml', '.yaml', '.yml',
])
/** Text sources whose name carries no (or a misleading) extension. */
const TEXT_BASENAMES = new Set(['.gitignore', '.nvmrc', 'LICENSE', 'Podfile', 'gradlew'])

const decoder = new TextDecoder('utf-8', { fatal: true })

/** Returns the failure reason for one file's bytes, or null when clean. */
function checkBytes(bytes, name) {
  const bom = (a, b, c, d) =>
    bytes[0] === a && bytes[1] === b && (c === undefined || bytes[2] === c) && (d === undefined || bytes[3] === d)
  if (bom(0xff, 0xfe, 0x00, 0x00) || bom(0x00, 0x00, 0xfe, 0xff)) return 'UTF-32 BOM: re-encoded, not UTF-8 source'
  if (bom(0xff, 0xfe) || bom(0xfe, 0xff)) return 'UTF-16 BOM: re-encoded, not UTF-8 source'
  if (bom(0xef, 0xbb, 0xbf) && !/\.(ps1|bat)$/i.test(name)) return 'UTF-8 BOM: breaks JSON/TOML parsers, re-encode signature'
  let nuls = 0
  for (const byte of bytes) if (byte === 0) nuls++
  if (nuls >= 8 && nuls / bytes.length > 0.01) return 'dense NUL bytes: binary or BOM-less UTF-16 content in a text source'
  try {
    decoder.decode(bytes)
  } catch {
    return 'not valid UTF-8 (fatal decode)'
  }
  return null
}

function isTextSource(name) {
  return TEXT_BASENAMES.has(name) || TEXT_EXTS.has(extname(name).toLowerCase())
}

function collect(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collect(join(dir, entry.name), out)
    } else if (entry.isFile() && isTextSource(entry.name)) {
      out.push(join(dir, entry.name))
    }
  }
}

const args = process.argv.slice(2)
let files
if (args.length > 0) {
  files = args.map((arg) => resolve(ROOT, arg))
} else {
  files = []
  // Root-level text files (package.json, package-lock.json, tsconfig*.json,
  // vite/vitest/eslint configs, index.html, setup.ps1, ...) non-recursively,
  // then each source root recursively.
  for (const entry of readdirSync(ROOT, { withFileTypes: true })) {
    if (entry.isFile() && isTextSource(entry.name)) files.push(join(ROOT, entry.name))
  }
  for (const root of ROOTS) collect(join(ROOT, root), files)
  files.sort()
}

const failures = []
for (const file of files) {
  const reason = checkBytes(readFileSync(file), file)
  if (reason) failures.push(`${relative(ROOT, file)}: ${reason}`)
}

if (failures.length > 0) {
  console.error(`check-utf8: ${failures.length} of ${files.length} text source(s) failed:`)
  for (const failure of failures) console.error(`  ${failure}`)
  process.exit(1)
}
console.log(`check-utf8: ${files.length} text source(s) are valid UTF-8`)
