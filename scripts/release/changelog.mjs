#!/usr/bin/env node
// Keep a Changelog validator, release-notes renderer, stamper, and commit drafter.
// Zero external dependencies so CI jobs (prepare, publish, js) run it directly on Node.

import { execFileSync } from 'node:child_process'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_REPO = 'paperlands/dojo'

export const ALLOWED_CATEGORIES = new Set([
    'Added',
    'Changed',
    'Deprecated',
    'Removed',
    'Fixed',
    'Security',
])

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const SECTION_HEADING_RE = /^## \[([^\]]+)\](?:\s*-\s*(.+?))?\s*$/
const CATEGORY_HEADING_RE = /^###\s+(.+?)\s*$/
const LINK_DEF_RE = /^\[([^\]]+)\]:\s*(\S+)\s*$/

export function isValidSemver(value) {
    return typeof value === 'string' && SEMVER_RE.test(value.trim())
}

export function isValidIsoDate(value) {
    if (typeof value !== 'string') return false
    const match = ISO_DATE_RE.exec(value.trim())
    if (!match) return false
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const dt = new Date(Date.UTC(year, month - 1, day))
    return (
        dt.getUTCFullYear() === year &&
        dt.getUTCMonth() === month - 1 &&
        dt.getUTCDate() === day
    )
}

export function todayIsoDate(now = new Date()) {
    return now.toISOString().slice(0, 10)
}

/**
 * Parse a Keep a Changelog 1.1.0 document into structured sections, links, and errors.
 */
export function parseChangelog(markdown) {
    const normalized = markdown.replace(/\r\n/g, '\n')
    const lines = normalized.split('\n')

    const errors = []
    const sections = []
    const links = new Map()
    const seenLabels = new Set()

    let headerEnd = lines.length
    let firstLinkLine = lines.length

    // Locate trailing reference-style link definitions.
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim()
        if (line === '') continue
        const linkMatch = LINK_DEF_RE.exec(line)
        if (linkMatch) {
            firstLinkLine = i
        } else {
            break
        }
    }

    for (let i = firstLinkLine; i < lines.length; i++) {
        const line = lines[i].trim()
        if (line === '') continue
        const linkMatch = LINK_DEF_RE.exec(line)
        if (linkMatch) {
            const key = linkMatch[1].toLowerCase()
            if (links.has(key)) {
                errors.push(`Line ${i + 1}: duplicate reference link [${linkMatch[1]}]`)
            }
            links.set(key, linkMatch[2])
        }
    }

    const contentLines = lines.slice(0, firstLinkLine)
    let current = null

    for (let i = 0; i < contentLines.length; i++) {
        const line = contentLines[i]
        const lineNo = i + 1

        if (line.startsWith('## ')) {
            if (sections.length === 0) headerEnd = i
            const match = SECTION_HEADING_RE.exec(line)
            if (!match) {
                errors.push(`Line ${lineNo}: malformed release heading "${line}" (expected "## [X.Y.Z] - YYYY-MM-DD" or "## [Unreleased]")`)
                current = null
                continue
            }

            const label = match[1].trim()
            const key = label.toLowerCase()
            const rest = match[2]?.trim() ?? null

            if (seenLabels.has(key)) {
                errors.push(`Line ${lineNo}: duplicate section [${label}]`)
            }
            seenLabels.add(key)

            if (key === 'unreleased') {
                if (rest) {
                    errors.push(`Line ${lineNo}: [Unreleased] heading must not include a date ("${line}")`)
                }
                current = {
                    kind: 'unreleased',
                    label,
                    version: null,
                    date: null,
                    yanked: false,
                    line: lineNo,
                    rawLines: [],
                    categories: [],
                }
                sections.push(current)
                continue
            }

            if (!isValidSemver(label)) {
                errors.push(`Line ${lineNo}: invalid SemVer version "${label}"`)
            }

            let date = rest
            let yanked = false
            if (date && /\s+\[YANKED\]$/i.test(date)) {
                yanked = true
                date = date.replace(/\s+\[YANKED\]$/i, '').trim()
            }

            if (!date || !isValidIsoDate(date)) {
                errors.push(`Line ${lineNo}: release [${label}] must have a valid ISO date YYYY-MM-DD (got "${rest ?? ''}")`)
            }

            current = {
                kind: 'release',
                label,
                version: label,
                date: date && isValidIsoDate(date) ? date : null,
                yanked,
                line: lineNo,
                rawLines: [],
                categories: [],
            }
            sections.push(current)
            continue
        }

        if (current) {
            const catMatch = CATEGORY_HEADING_RE.exec(line)
            if (catMatch) {
                const category = catMatch[1].trim()
                if (!ALLOWED_CATEGORIES.has(category)) {
                    errors.push(
                        `Line ${lineNo}: unknown category "### ${category}" (allowed: ${[...ALLOWED_CATEGORIES].join(', ')})`
                    )
                }
                current.categories.push(category)
            }
            current.rawLines.push(line)
        }
    }

    const header = contentLines.slice(0, headerEnd).join('\n').trimEnd()

    for (const section of sections) {
        section.body = section.rawLines.join('\n').trim()
        delete section.rawLines
        if (section.kind === 'release' && !section.body) {
            errors.push(`Line ${section.line}: release [${section.label}] has no changelog entries`)
        }
    }

    if (!seenLabels.has('unreleased')) {
        errors.push('Missing required "## [Unreleased]" section')
    }

    for (const section of sections) {
        const key = section.label.toLowerCase()
        if (!links.has(key)) {
            errors.push(`Missing reference link definition for [${section.label}] at bottom of CHANGELOG.md`)
        }
    }

    return { header, sections, links, errors }
}

/**
 * Read version numbers from mix.exs, Cargo.toml, tauri.conf.json, and the npm
 * manifest at scripts/release/package.json. The npm manifest is not optional:
 * it names the version `npm publish` ships, so drift there publishes the wrong
 * artifact even when Dojo itself is correct.
 */
export async function readManifestVersions(rootDir) {
    const versions = {}

    const mixPath = join(rootDir, 'mix.exs')
    const mixText = await readFile(mixPath, 'utf8')
    const mixMatch = /^\s*version:\s*"([^"]+)"/m.exec(mixText)
    if (!mixMatch) throw new Error(`Could not read version from ${mixPath}`)
    versions['mix.exs'] = mixMatch[1]

    const cargoPath = join(rootDir, 'rel/app/src-tauri/Cargo.toml')
    try {
        const cargoText = await readFile(cargoPath, 'utf8')
        const cargoMatch = /^version\s*=\s*"([^"]+)"/m.exec(cargoText)
        if (!cargoMatch) throw new Error(`Could not read version from ${cargoPath}`)
        versions['rel/app/src-tauri/Cargo.toml'] = cargoMatch[1]
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
    }

    const tauriPath = join(rootDir, 'rel/app/src-tauri/tauri.conf.json')
    try {
        const tauriJson = JSON.parse(await readFile(tauriPath, 'utf8'))
        if (typeof tauriJson.version !== 'string' || !tauriJson.version) {
            throw new Error(`Could not read version from ${tauriPath}`)
        }
        versions['rel/app/src-tauri/tauri.conf.json'] = tauriJson.version
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
    }

    const npmPath = join(rootDir, 'scripts/release/package.json')
    try {
        const npmManifest = JSON.parse(await readFile(npmPath, 'utf8'))
        if (typeof npmManifest.version !== 'string' || !npmManifest.version) {
            throw new Error(`Could not read version from ${npmPath}`)
        }
        versions['scripts/release/package.json'] = npmManifest.version
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
    }

    return versions
}

/**
 * Sync version numbers across mix.exs, Cargo.toml, tauri.conf.json, and the npm
 * manifest scripts/release/package.json — everything a release publishes.
 */
export async function syncManifestVersions(rootDir, version) {
    if (!isValidSemver(version)) {
        throw new Error(`Invalid SemVer version: "${version}"`)
    }

    const updated = []

    const mixPath = join(rootDir, 'mix.exs')
    const mixText = await readFile(mixPath, 'utf8')
    const nextMix = mixText.replace(/^(\s*version:\s*")[^"]+(")/m, `$1${version}$2`)
    if (nextMix === mixText && !mixText.includes(`version: "${version}"`)) {
        throw new Error(`Failed to update version in ${mixPath}`)
    }
    await writeFile(mixPath, nextMix, 'utf8')
    updated.push('mix.exs')

    const cargoPath = join(rootDir, 'rel/app/src-tauri/Cargo.toml')
    try {
        const cargoText = await readFile(cargoPath, 'utf8')
        const nextCargo = cargoText.replace(/^(version\s*=\s*")[^"]+(")/m, `$1${version}$2`)
        if (nextCargo === cargoText && !cargoText.includes(`version = "${version}"`)) {
            throw new Error(`Failed to update version in ${cargoPath}`)
        }
        await writeFile(cargoPath, nextCargo, 'utf8')
        updated.push('rel/app/src-tauri/Cargo.toml')
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
    }

    const tauriPath = join(rootDir, 'rel/app/src-tauri/tauri.conf.json')
    try {
        const tauriText = await readFile(tauriPath, 'utf8')
        const nextTauri = tauriText.replace(/^(\s*"version"\s*:\s*")[^"]+(")/m, `$1${version}$2`)
        if (nextTauri === tauriText && !tauriText.includes(`"version": "${version}"`)) {
            throw new Error(`Failed to update version in ${tauriPath}`)
        }
        await writeFile(tauriPath, nextTauri, 'utf8')
        updated.push('rel/app/src-tauri/tauri.conf.json')
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
    }

    const npmPath = join(rootDir, 'scripts/release/package.json')
    try {
        const npmText = await readFile(npmPath, 'utf8')
        const nextNpm = npmText.replace(/^(\s*"version"\s*:\s*")[^"]+(")/m, `$1${version}$2`)
        if (nextNpm === npmText && !npmText.includes(`"version": "${version}"`)) {
            throw new Error(`Failed to update version in ${npmPath}`)
        }
        await writeFile(npmPath, nextNpm, 'utf8')
        updated.push('scripts/release/package.json')
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
    }

    return updated
}

/**
 * Validate version lockstep and CHANGELOG.md integrity.
 */
export function validateReleaseState({
    changelogText,
    versions,
    targetVersion,
    strict = false,
}) {
    const errors = []
    const warnings = []

    const manifestEntries = Object.entries(versions ?? {})
    if (manifestEntries.length === 0) {
        errors.push('No version manifests found')
    } else {
        const expected = targetVersion ?? versions['mix.exs'] ?? manifestEntries[0][1]
        if (!isValidSemver(expected)) {
            errors.push(`Target version "${expected}" is not valid SemVer`)
        }
        for (const [file, ver] of manifestEntries) {
            if (ver !== expected) {
                errors.push(`Version drift: ${file} is "${ver}", expected "${expected}"`)
            }
        }
        targetVersion = expected
    }

    const parsed = parseChangelog(changelogText)
    errors.push(...parsed.errors)

    const releaseSection = parsed.sections.find(
        s => s.kind === 'release' && s.version === targetVersion
    )
    const unreleasedSection = parsed.sections.find(s => s.kind === 'unreleased')

    if (!releaseSection) {
        const hint = `Run: node scripts/release/changelog.mjs stamp ${targetVersion} --sync-versions`
        if (strict) {
            errors.push(`CHANGELOG.md has no dated "## [${targetVersion}] - YYYY-MM-DD" section. ${hint}`)
        } else {
            warnings.push(`CHANGELOG.md does not yet have a stamped "## [${targetVersion}]" section (OK for dry runs). ${hint}`)
            if (!unreleasedSection || !unreleasedSection.body) {
                warnings.push('CHANGELOG.md [Unreleased] section is currently empty.')
            }
        }
    }

    return {
        ok: errors.length === 0,
        version: targetVersion,
        errors,
        warnings,
        parsed,
    }
}

/**
 * Format bytes as a concise human-readable file size.
 */
export function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '—'
    if (bytes < 1024) return `${bytes} B`
    const units = ['KB', 'MB', 'GB']
    let value = bytes / 1024
    let unitIndex = 0
    while (value >= 1024 && unitIndex < units.length - 1) {
        value /= 1024
        unitIndex++
    }
    return `${value.toFixed(1)} ${units[unitIndex]}`
}

/**
 * GitHub Releases replaces spaces in uploaded asset filenames with dots.
 * Normalizing filenames in CI before upload avoids this completely, and this
 * helper ensures download links still resolve if raw filenames are passed.
 */
export function githubAssetName(filename) {
    return filename.replace(/\s+/g, '.')
}

const ASSET_MATCHERS = [
    {
        order: 10,
        test: name => /x64[-_.]setup\.exe$/i.test(name),
        platform: 'Windows (64-bit)',
        notes: 'For most Windows 10 & 11 machines',
    },
    {
        order: 20,
        test: name => /x86[-_.]setup\.exe$/i.test(name),
        platform: 'Windows (32-bit)',
        notes: 'For older 32-bit PCs — no machine left behind',
    },
    {
        order: 30,
        test: name => /(aarch64|arm64)\.dmg$/i.test(name),
        platform: 'macOS (Apple Silicon)',
        notes: 'M1, M2, M3, and M4 Macs',
    },
    {
        order: 40,
        test: name => /(x64|x86_64|intel)\.dmg$/i.test(name),
        platform: 'macOS (Intel)',
        notes: 'Intel Macs',
    },
    {
        order: 50,
        test: name => /\.deb$/i.test(name),
        platform: 'Linux (Debian / Ubuntu)',
        notes: 'Ubuntu, Debian, Mint',
    },
    {
        order: 60,
        test: name => /\.AppImage$/i.test(name),
        platform: 'Linux (AppImage)',
        notes: 'One file. Make executable and run.',
    },
]

export function classifyAsset(filename) {
    for (const matcher of ASSET_MATCHERS) {
        if (matcher.test(filename)) {
            return {
                order: matcher.order,
                platform: matcher.platform,
                notes: matcher.notes,
            }
        }
    }
    return {
        order: 99,
        platform: 'Other',
        notes: 'Release asset',
    }
}

/**
 * Render a polished GitHub Release body from CHANGELOG.md + dist assets.
 */
export function renderReleaseNotes({
    changelogText,
    version,
    tag = `v${version}`,
    repo = DEFAULT_REPO,
    assets = [],
    allowUnreleased = false,
    macosNotarized = false,
    windowsSigned = false,
    prevTag = null,
}) {
    const parsed = parseChangelog(changelogText)
    if (parsed.errors.length > 0) {
        throw new Error(`CHANGELOG.md has format errors:\n- ${parsed.errors.join('\n- ')}`)
    }

    let section = parsed.sections.find(s => s.kind === 'release' && s.version === version)
    let isPreview = false

    if (!section && allowUnreleased) {
        const unreleased = parsed.sections.find(s => s.kind === 'unreleased')
        if (unreleased && unreleased.body) {
            section = unreleased
            isPreview = true
        }
    }

    if (!section || !section.body) {
        throw new Error(
            `No changelog section found for version ${version}` +
            (allowUnreleased ? ' (and [Unreleased] is empty)' : '')
        )
    }

    // Determine the previous tag for the Full Changelog compare link.
    let resolvedPrevTag = prevTag
    if (!resolvedPrevTag) {
        const releases = parsed.sections.filter(s => s.kind === 'release')
        if (isPreview) {
            if (releases.length > 0) resolvedPrevTag = `v${releases[0].version}`
        } else {
            const idx = releases.findIndex(s => s.version === version)
            if (idx >= 0 && idx + 1 < releases.length) {
                resolvedPrevTag = `v${releases[idx + 1].version}`
            }
        }
    }

    const parts = []

    if (isPreview) {
        parts.push(
            `> [!NOTE]\n> **Dry-run preview** — rendered from \`[Unreleased]\` in \`CHANGELOG.md\`. Run \`node scripts/release/changelog.mjs stamp ${version}\` before merging to \`release\`.`
        )
    }

    parts.push(section.body)

    const checksumAsset = assets.find(a => a.name === 'SHA256SUMS.txt')
    const installerAssets = assets
        .filter(a => a.name !== 'SHA256SUMS.txt')
        .map(a => ({ ...a, ...classifyAsset(a.name) }))
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))

    if (installerAssets.length > 0) {
        const rows = installerAssets.map(asset => {
            const dlName = githubAssetName(asset.name)
            const url = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(dlName)}`
            return `| **${asset.platform}** | [\`${asset.name}\`](${url}) | ${formatBytes(asset.size)} | ${asset.notes} |`
        })

        const downloadBlock = [
            '## Downloads',
            '',
            '| Platform | Installer | Size | Notes |',
            '| --- | --- | ---: | --- |',
            ...rows,
        ]

        const tips = []
        if (installerAssets.some(a => /Windows/.test(a.platform))) {
            tips.push(
                windowsSigned
                    ? '- **Windows**: Double-click the `.exe`. It handles the Visual C++ runtime and local-network firewall rules on its own.'
                    : '- **Windows**: Double-click the `.exe`. If SmartScreen hesitates — it distrusts strangers — click **More info → Run anyway**.'
            )
        }
        if (installerAssets.some(a => /macOS/.test(a.platform))) {
            tips.push(
                macosNotarized
                    ? '- **macOS**: Open the `.dmg` and drag **PaperLand Dojo** into **Applications**.'
                    : '- **macOS**: Open the `.dmg` and drag **PaperLand Dojo** into **Applications**. Until Apple knows us by name, macOS may refuse on first launch: open **System Settings → Privacy & Security** and click **Open Anyway**.'
            )
        }
        if (installerAssets.some(a => /Linux/.test(a.platform))) {
            const deb = installerAssets.find(a => /\.deb$/i.test(a.name))
            const appImage = installerAssets.find(a => /\.AppImage$/i.test(a.name))
            const linuxSteps = []
            if (deb) linuxSteps.push(`\`sudo apt install ./${deb.name}\``)
            if (appImage) linuxSteps.push(`\`chmod +x ${appImage.name} && ./${appImage.name}\``)
            tips.push(`- **Linux**: Install the package with ${linuxSteps.join(' or run the AppImage with ')}.`)
        }
        if (checksumAsset) {
            const sumUrl = `https://github.com/${repo}/releases/download/${tag}/SHA256SUMS.txt`
            tips.push(
                `- **Checksums**: Verify your download against [\`SHA256SUMS.txt\`](${sumUrl}) (\`sha256sum -c SHA256SUMS.txt\` on Linux/Git Bash, or \`shasum -a 256 -c SHA256SUMS.txt\` on macOS).`
            )
        }

        if (tips.length > 0) {
            downloadBlock.push(
                '',
                '<details>',
                '<summary>First-time install &amp; verification notes</summary>',
                '',
                ...tips,
                '',
                '</details>'
            )
        }

        parts.push(downloadBlock.join('\n'))
    }

    const compareUrl = resolvedPrevTag
        ? `https://github.com/${repo}/compare/${resolvedPrevTag}...${tag}`
        : `https://github.com/${repo}/releases/tag/${tag}`
    const compareLabel = resolvedPrevTag ? `${resolvedPrevTag}...${tag}` : tag

    parts.push(`---\n\n**Full Changelog**: [${compareLabel}](${compareUrl})`)

    return parts.join('\n\n') + '\n'
}

/**
 * Promote [Unreleased] into a dated release heading and refresh comparison links.
 */
export function stampChangelog(markdown, { version, date = todayIsoDate(), repo = DEFAULT_REPO }) {
    if (!isValidSemver(version)) {
        throw new Error(`Invalid SemVer version: "${version}"`)
    }
    if (!isValidIsoDate(date)) {
        throw new Error(`Invalid ISO date (expected YYYY-MM-DD): "${date}"`)
    }

    const parsed = parseChangelog(markdown)
    if (parsed.errors.length > 0) {
        throw new Error(`Cannot stamp CHANGELOG.md with existing format errors:\n- ${parsed.errors.join('\n- ')}`)
    }

    if (parsed.sections.some(s => s.kind === 'release' && s.version === version)) {
        throw new Error(`Version [${version}] already exists in CHANGELOG.md`)
    }

    const unreleased = parsed.sections.find(s => s.kind === 'unreleased')
    if (!unreleased || !unreleased.body) {
        throw new Error('Cannot stamp release: [Unreleased] section has no entries')
    }

    const releases = parsed.sections.filter(s => s.kind === 'release')
    const prevVersion = releases.length > 0 ? releases[0].version : null

    const out = [parsed.header, '', '## [Unreleased]', '', `## [${version}] - ${date}`, '', unreleased.body]

    for (const rel of releases) {
        const yankedSuffix = rel.yanked ? ' [YANKED]' : ''
        out.push('', `## [${rel.version}] - ${rel.date}${yankedSuffix}`, '', rel.body)
    }

    const linkLines = []
    linkLines.push(`[unreleased]: https://github.com/${repo}/compare/v${version}...HEAD`)
    if (prevVersion) {
        linkLines.push(`[${version}]: https://github.com/${repo}/compare/v${prevVersion}...v${version}`)
    } else {
        linkLines.push(`[${version}]: https://github.com/${repo}/releases/tag/v${version}`)
    }

    for (const rel of releases) {
        const existingUrl = parsed.links.get(rel.version.toLowerCase())
        linkLines.push(`[${rel.version}]: ${existingUrl}`)
    }

    out.push('', ...linkLines, '')
    return out.join('\n')
}

const NOISE_COMMIT_RE = /^(?:merge (?:branch|pull request|remote-tracking)|format:|style:|wip\b|bump vers(?:ion)?\b|ci:\s*temporary\b)/i

/**
 * Bucket commit subjects into Keep a Changelog draft categories for human editing.
 */
export function draftFromCommits(commits) {
    const buckets = {
        Added: [],
        Changed: [],
        Fixed: [],
        Removed: [],
        Security: [],
        Uncategorized: [],
    }

    for (const { hash, subject } of commits) {
        const clean = subject.trim()
        if (!clean || NOISE_COMMIT_RE.test(clean)) continue

        const prMatch = /\(#(\d+)\)/.exec(clean)
        const ref = prMatch ? '' : ` (\`${hash}\`)`

        let category = 'Uncategorized'
        let text = clean

        if (/^(?:security|sec)(?:\([^)]+\))?:\s*/i.test(clean) || /\bsecurity\b/i.test(clean)) {
            category = 'Security'
            text = clean.replace(/^(?:security|sec)(?:\([^)]+\))?:\s*/i, '')
        } else if (/^feat(?:\([^)]+\))?:\s*/i.test(clean) || /^(?:add|introduce|support)\b/i.test(clean)) {
            category = 'Added'
            text = clean.replace(/^feat(?:\([^)]+\))?:\s*/i, '')
        } else if (/^fix(?:\([^)]+\))?:\s*/i.test(clean) || /^(?:fix|patch|resolve|restore)\b/i.test(clean)) {
            category = 'Fixed'
            text = clean.replace(/^fix(?:\([^)]+\))?:\s*/i, '')
        } else if (/^(?:remove|drop|delete|prune)\b/i.test(clean)) {
            category = 'Removed'
        } else if (/^(?:refactor|perf|chore|ci|build|deps|desktop|docs|release)(?:\([^)]+\))?:\s*/i.test(clean) || /^(?:upgrade|update|replace|improve|rework)\b/i.test(clean)) {
            category = 'Changed'
            text = clean.replace(/^(?:refactor|perf|chore|ci|build|deps|desktop|docs|release)(?:\([^)]+\))?:\s*/i, '')
        }

        const formatted = text.charAt(0).toUpperCase() + text.slice(1)
        buckets[category].push(`- ${formatted}${ref}`)
    }

    const sections = []
    for (const [name, items] of Object.entries(buckets)) {
        if (items.length === 0) continue
        sections.push(`### ${name}\n\n${items.join('\n')}`)
    }

    return sections.length > 0
        ? sections.join('\n\n') + '\n'
        : '_No notable non-merge commits found._\n'
}

async function collectDistAssets(distDir) {
    const entries = await readdir(distDir)
    const assets = []
    for (const name of entries) {
        const fullPath = join(distDir, name)
        const info = await stat(fullPath)
        if (info.isFile()) {
            assets.push({ name, size: info.size })
        }
    }
    return assets
}

const BOOLEAN_FLAGS = new Set([
    'strict',
    'allow-unreleased',
    'macos-notarized',
    'windows-signed',
    'sync-versions',
])

function parseFlags(argv) {
    const flags = {}
    const positional = []
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]
        if (arg.startsWith('--')) {
            const key = arg.slice(2)
            if (BOOLEAN_FLAGS.has(key)) {
                flags[key] = true
                continue
            }
            const next = argv[i + 1]
            if (next && !next.startsWith('--')) {
                flags[key] = next
                i++
            } else {
                flags[key] = true
            }
        } else {
            positional.push(arg)
        }
    }
    return { flags, positional }
}

function emitWarning(message) {
    if (process.env.GITHUB_ACTIONS === 'true') {
        console.log(`::warning::${message}`)
    } else {
        console.warn(`warning: ${message}`)
    }
}

function emitError(message) {
    if (process.env.GITHUB_ACTIONS === 'true') {
        console.error(`::error::${message}`)
    } else {
        console.error(`error: ${message}`)
    }
}

function printUsage() {
    console.log(`Usage: node scripts/release/changelog.mjs <command> [options]

Commands:
  check   [--strict] [--version X.Y.Z] [--root DIR]
          Verify version lockstep (mix.exs, Cargo.toml, tauri.conf.json, npm manifest) and CHANGELOG.md format.
          With --strict, requires a dated "## [X.Y.Z] - YYYY-MM-DD" section.

  render  --version X.Y.Z [--tag vX.Y.Z] [--dist DIR] [--repo OWNER/REPO]
          [--out FILE] [--allow-unreleased] [--macos-notarized] [--windows-signed] [--root DIR]
          Render GitHub Release notes with curated entries, Downloads table, install tips, and compare link.

  stamp   <X.Y.Z> [--date YYYY-MM-DD] [--repo OWNER/REPO] [--sync-versions] [--root DIR]
          Promote [Unreleased] into "## [X.Y.Z] - YYYY-MM-DD" and update comparison links.
          With --sync-versions, also updates mix.exs, Cargo.toml, tauri.conf.json, and scripts/release/package.json.

  draft   [--since TAG] [--root DIR]
          Summarize commits since the latest git tag into Keep a Changelog draft bullets.`)
}

async function main(argv) {
    const [command, ...rest] = argv
    if (!command || command === '-h' || command === '--help') {
        printUsage()
        return 0
    }

    const { flags, positional } = parseFlags(rest)
    const rootDir = resolve(
        typeof flags.root === 'string'
            ? flags.root
            : fileURLToPath(new URL('../../', import.meta.url))
    )
    const changelogPath = join(rootDir, 'CHANGELOG.md')

    if (command === 'check') {
        const versions = await readManifestVersions(rootDir)
        const changelogText = await readFile(changelogPath, 'utf8')
        const result = validateReleaseState({
            changelogText,
            versions,
            targetVersion: typeof flags.version === 'string' ? flags.version : undefined,
            strict: Boolean(flags.strict),
        })

        for (const warning of result.warnings) emitWarning(warning)
        for (const error of result.errors) emitError(error)

        if (!result.ok) return 1

        console.log(
            `OK: version ${result.version} in lockstep (${Object.keys(versions).join(', ')}); CHANGELOG.md valid` +
            (flags.strict ? ' (strict release gate)' : '')
        )
        return 0
    }

    if (command === 'render') {
        const versions = await readManifestVersions(rootDir)
        const version = typeof flags.version === 'string' ? flags.version : versions['mix.exs']
        const tag = typeof flags.tag === 'string' ? flags.tag : `v${version}`
        const repo = typeof flags.repo === 'string' ? flags.repo : DEFAULT_REPO
        const changelogText = await readFile(changelogPath, 'utf8')
        const assets = typeof flags.dist === 'string' ? await collectDistAssets(resolve(flags.dist)) : []

        const notes = renderReleaseNotes({
            changelogText,
            version,
            tag,
            repo,
            assets,
            allowUnreleased: Boolean(flags['allow-unreleased']),
            macosNotarized: Boolean(flags['macos-notarized']),
            windowsSigned: Boolean(flags['windows-signed']),
            prevTag: typeof flags['prev-tag'] === 'string' ? flags['prev-tag'] : null,
        })

        if (typeof flags.out === 'string') {
            await writeFile(resolve(flags.out), notes, 'utf8')
            console.log(`Rendered release notes for ${tag} → ${flags.out}`)
        } else {
            process.stdout.write(notes)
        }
        return 0
    }

    if (command === 'stamp') {
        const version = positional[0]
        if (!version) {
            emitError('Missing version argument. Usage: stamp <X.Y.Z> [--date YYYY-MM-DD] [--sync-versions]')
            return 1
        }
        const date = typeof flags.date === 'string' ? flags.date : todayIsoDate()
        const repo = typeof flags.repo === 'string' ? flags.repo : DEFAULT_REPO
        const changelogText = await readFile(changelogPath, 'utf8')
        const stamped = stampChangelog(changelogText, { version, date, repo })
        await writeFile(changelogPath, stamped, 'utf8')

        const synced = flags['sync-versions'] ? await syncManifestVersions(rootDir, version) : []
        console.log(`Stamped CHANGELOG.md for [${version}] - ${date}`)
        if (synced.length > 0) {
            console.log(`Synced version ${version} in: ${synced.join(', ')}`)
        }
        return 0
    }

    if (command === 'draft') {
        const git = (...args) =>
            execFileSync('git', ['-C', rootDir, ...args], {
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'pipe'],
            }).trim()

        let since = typeof flags.since === 'string' ? flags.since : ''
        if (!since) {
            try {
                since = git('describe', '--tags', '--abbrev=0')
            } catch {
                since = ''
            }
        }

        const range = since ? `${since}..HEAD` : 'HEAD'
        const raw = git('log', range, '--no-merges', '--format=%h\t%s')
        const commits = raw
            ? raw.split('\n').map(line => {
                const [hash, ...restSubject] = line.split('\t')
                return { hash, subject: restSubject.join('\t') }
            })
            : []

        const header = since
            ? `<!-- Draft changelog entries for ${since}..HEAD (${commits.length} commits) -->\n\n`
            : `<!-- Draft changelog entries (${commits.length} commits) -->\n\n`
        process.stdout.write(header + draftFromCommits(commits))
        return 0
    }

    emitError(`Unknown command "${command}"`)
    printUsage()
    return 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv.slice(2))
        .then(code => {
            process.exitCode = code
        })
        .catch(error => {
            emitError(error.message)
            process.exitCode = 1
        })
}
