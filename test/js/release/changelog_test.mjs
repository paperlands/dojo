import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    classifyAsset,
    draftFromCommits,
    formatBytes,
    githubAssetName,
    isValidIsoDate,
    isValidSemver,
    parseChangelog,
    readManifestVersions,
    renderReleaseNotes,
    stampChangelog,
    syncManifestVersions,
    validateReleaseState,
} from '../../../scripts/release/changelog.mjs'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const CLI_PATH = fileURLToPath(new URL('../../../scripts/release/changelog.mjs', import.meta.url))

const SAMPLE_CHANGELOG = `# Changelog

All notable changes are documented here.

## [Unreleased]

### Added

- Native desktop installers.

### Fixed

- Startup delay on Windows.

## [0.5.0] - 2026-09-28

### Added

- Keep journals (#35).

## [0.4.2] - 2026-06-22

### Security

- Upgraded OTP to 29.0.2.

[unreleased]: https://github.com/paperlands/dojo/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/paperlands/dojo/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/paperlands/dojo/releases/tag/v0.4.2
`

describe('changelog parser and validators', () => {
    test('validates SemVer and ISO calendar dates strictly', () => {
        assert.equal(isValidSemver('0.6.0'), true)
        assert.equal(isValidSemver('1.2.3-rc.1'), true)
        assert.equal(isValidSemver('v0.6.0'), false)
        assert.equal(isValidSemver('0.6'), false)

        assert.equal(isValidIsoDate('2026-12-07'), true)
        assert.equal(isValidIsoDate('2024-02-29'), true)
        assert.equal(isValidIsoDate('2026-02-29'), false)
        assert.equal(isValidIsoDate('2026-13-01'), false)
        assert.equal(isValidIsoDate('Unreleased'), false)
    })

    test('parses valid Keep a Changelog document with zero errors', () => {
        const parsed = parseChangelog(SAMPLE_CHANGELOG)
        assert.deepEqual(parsed.errors, [])
        assert.equal(parsed.sections.length, 3)
        assert.equal(parsed.sections[0].kind, 'unreleased')
        assert.equal(parsed.sections[1].version, '0.5.0')
        assert.equal(parsed.sections[1].date, '2026-09-28')
        assert.equal(parsed.links.get('unreleased'), 'https://github.com/paperlands/dojo/compare/v0.5.0...HEAD')
    })

    test('catches malformed headings, unknown categories, empty releases, and missing links', () => {
        const broken = `# Changelog

## [Unreleased]

### InventedCategory

- Something.

## [0.5.0] - 2026-02-30

## [0.5.0] - 2026-09-28

### Added

- Duplicate version.
`
        const parsed = parseChangelog(broken)
        assert.ok(parsed.errors.some(e => e.includes('unknown category "### InventedCategory"')))
        assert.ok(parsed.errors.some(e => e.includes('valid ISO date')))
        assert.ok(parsed.errors.some(e => e.includes('duplicate section [0.5.0]')))
        assert.ok(parsed.errors.some(e => e.includes('has no changelog entries')))
        assert.ok(parsed.errors.some(e => e.includes('Missing reference link definition for [Unreleased]')))
    })

    test('validateReleaseState enforces version lockstep and strict release gate', () => {
        const drift = validateReleaseState({
            changelogText: SAMPLE_CHANGELOG,
            versions: {
                'mix.exs': '0.6.0',
                'rel/app/src-tauri/Cargo.toml': '0.6.0',
                'rel/app/src-tauri/tauri.conf.json': '0.5.0',
            },
            strict: false,
        })
        assert.equal(drift.ok, false)
        assert.ok(drift.errors.some(e => e.includes('Version drift: rel/app/src-tauri/tauri.conf.json')))

        const dryRun = validateReleaseState({
            changelogText: SAMPLE_CHANGELOG,
            versions: { 'mix.exs': '0.6.0', 'rel/app/src-tauri/Cargo.toml': '0.6.0' },
            strict: false,
        })
        assert.equal(dryRun.ok, true)
        assert.equal(dryRun.warnings.length, 1)

        const strictMissing = validateReleaseState({
            changelogText: SAMPLE_CHANGELOG,
            versions: { 'mix.exs': '0.6.0', 'rel/app/src-tauri/Cargo.toml': '0.6.0' },
            strict: true,
        })
        assert.equal(strictMissing.ok, false)
        assert.ok(strictMissing.errors.some(e => e.includes('no dated "## [0.6.0] - YYYY-MM-DD" section')))

        const strictPresent = validateReleaseState({
            changelogText: SAMPLE_CHANGELOG,
            versions: { 'mix.exs': '0.5.0', 'rel/app/src-tauri/Cargo.toml': '0.5.0' },
            strict: true,
        })
        assert.equal(strictPresent.ok, true)
        assert.deepEqual(strictPresent.warnings, [])
    })

    test('repository CHANGELOG.md and version manifests pass validation', async () => {
        const versions = await readManifestVersions(REPO_ROOT)
        const changelogText = await readFile(join(REPO_ROOT, 'CHANGELOG.md'), 'utf8')
        const result = validateReleaseState({ changelogText, versions, strict: false })
        assert.deepEqual(result.errors, [])
        assert.equal(result.ok, true)
    })
})

describe('release notes renderer', () => {
    const sampleAssets = [
        { name: 'PaperLand-Dojo_0.6.0_amd64.AppImage', size: 95_000_000 },
        { name: 'PaperLand-Dojo_0.6.0_x64-setup.exe', size: 68_500_000 },
        { name: 'PaperLand-Dojo_0.6.0_aarch64.dmg', size: 74_200_000 },
        { name: 'PaperLand-Dojo_0.6.0_x86-setup.exe', size: 62_100_000 },
        { name: 'PaperLand-Dojo_0.6.0_x64.dmg', size: 76_800_000 },
        { name: 'PaperLand-Dojo_0.6.0_amd64.deb', size: 64_900_000 },
        { name: 'SHA256SUMS.txt', size: 612 },
    ]

    test('classifies assets, formats byte sizes, and normalizes GitHub spaces', () => {
        assert.equal(classifyAsset('PaperLand-Dojo_0.6.0_x86-setup.exe').platform, 'Windows (32-bit)')
        assert.equal(classifyAsset('PaperLand-Dojo_0.6.0_aarch64.dmg').platform, 'macOS (Apple Silicon)')
        assert.equal(formatBytes(512), '512 B')
        assert.equal(formatBytes(68_500_000), '65.3 MB')
        assert.equal(githubAssetName('PaperLand Dojo_0.6.0_x64-setup.exe'), 'PaperLand.Dojo_0.6.0_x64-setup.exe')
    })

    test('renders sorted Downloads table, unsigned install tips, checksums, and compare link', () => {
        const stamped = stampChangelog(SAMPLE_CHANGELOG, { version: '0.6.0', date: '2026-12-07' })
        const notes = renderReleaseNotes({
            changelogText: stamped,
            version: '0.6.0',
            tag: 'v0.6.0',
            assets: sampleAssets,
            macosNotarized: false,
            windowsSigned: false,
        })

        assert.ok(notes.includes('### Added\n\n- Native desktop installers.'))
        assert.ok(notes.includes('## Downloads'))
        assert.ok(notes.includes('Open Anyway'))
        assert.ok(notes.includes('SmartScreen'))
        assert.ok(notes.includes('SHA256SUMS.txt'))
        assert.ok(!notes.includes('| **Other** | [`SHA256SUMS.txt`]'))
        assert.ok(notes.includes('**Full Changelog**: [v0.5.0...v0.6.0](https://github.com/paperlands/dojo/compare/v0.5.0...v0.6.0)'))

        // Verify intuitive platform ordering: Win64 → Win32 → macOS ARM → macOS Intel → .deb → .AppImage
        const win64 = notes.indexOf('Windows (64-bit)')
        const win32 = notes.indexOf('Windows (32-bit)')
        const macArm = notes.indexOf('macOS (Apple Silicon)')
        const macIntel = notes.indexOf('macOS (Intel)')
        const deb = notes.indexOf('Linux (Debian / Ubuntu)')
        const appImage = notes.indexOf('Linux (AppImage)')
        assert.ok(win64 < win32 && win32 < macArm && macArm < macIntel && macIntel < deb && deb < appImage)
    })

    test('omits unsigned Gatekeeper/SmartScreen warnings when signed and notarized', () => {
        const stamped = stampChangelog(SAMPLE_CHANGELOG, { version: '0.6.0', date: '2026-12-07' })
        const notes = renderReleaseNotes({
            changelogText: stamped,
            version: '0.6.0',
            assets: sampleAssets,
            macosNotarized: true,
            windowsSigned: true,
        })

        assert.ok(!notes.includes('Open Anyway'))
        assert.ok(!notes.includes('SmartScreen'))
    })

    test('supports dry-run preview fallback to [Unreleased] only when allowUnreleased is true', () => {
        assert.throws(
            () => renderReleaseNotes({ changelogText: SAMPLE_CHANGELOG, version: '0.6.0' }),
            /No changelog section found for version 0\.6\.0/
        )

        const preview = renderReleaseNotes({
            changelogText: SAMPLE_CHANGELOG,
            version: '0.6.0',
            allowUnreleased: true,
        })
        assert.ok(preview.includes('Dry-run preview'))
        assert.ok(preview.includes('Native desktop installers.'))
        assert.ok(preview.includes('v0.5.0...v0.6.0'))
    })
})

describe('stamper, manifest sync, and commit drafter', () => {
    test('stamps [Unreleased] into a dated release and updates reference links cleanly', () => {
        const stamped = stampChangelog(SAMPLE_CHANGELOG, { version: '0.6.0', date: '2026-12-07' })
        const parsed = parseChangelog(stamped)

        assert.deepEqual(parsed.errors, [])
        assert.equal(parsed.sections[0].kind, 'unreleased')
        assert.equal(parsed.sections[0].body, '')
        assert.equal(parsed.sections[1].version, '0.6.0')
        assert.equal(parsed.sections[1].date, '2026-12-07')
        assert.ok(parsed.sections[1].body.includes('Native desktop installers.'))
        assert.equal(parsed.links.get('unreleased'), 'https://github.com/paperlands/dojo/compare/v0.6.0...HEAD')
        assert.equal(parsed.links.get('0.6.0'), 'https://github.com/paperlands/dojo/compare/v0.5.0...v0.6.0')
        assert.equal(parsed.links.get('0.5.0'), 'https://github.com/paperlands/dojo/compare/v0.4.2...v0.5.0')

        // Stamping again when [Unreleased] is empty must refuse.
        assert.throws(
            () => stampChangelog(stamped, { version: '0.6.1', date: '2026-12-08' }),
            /\[Unreleased\] section has no entries/
        )
    })

    test('draftFromCommits filters noise and categorizes commits for human review', () => {
        const draft = draftFromCommits([
            { hash: 'a1b2c3d', subject: 'Merge pull request #40 from paperlands/staging' },
            { hash: 'b2c3d4e', subject: 'format: mix format after changes' },
            { hash: 'c3d4e5f', subject: 'feat: declarative constraint solver (#41)' },
            { hash: 'd4e5f6a', subject: 'fix(windows): preserve tray icon on DPI change' },
            { hash: 'e5f6a7b', subject: 'security bump otp to 29.1.2' },
            { hash: 'f6a7b8c', subject: 'remove legacy burrito wrapper' },
            { hash: '1234567', subject: 'desktop: native per-OS release' },
        ])

        assert.ok(!draft.includes('Merge pull request'))
        assert.ok(!draft.includes('mix format'))
        assert.ok(draft.includes('### Added\n\n- Declarative constraint solver (#41)'))
        assert.ok(draft.includes('### Fixed\n\n- Preserve tray icon on DPI change (`d4e5f6a`)'))
        assert.ok(draft.includes('### Security\n\n- Security bump otp to 29.1.2 (`e5f6a7b`)'))
        assert.ok(draft.includes('### Removed\n\n- Remove legacy burrito wrapper (`f6a7b8c`)'))
        assert.ok(draft.includes('### Changed\n\n- Native per-OS release (`1234567`)'))
    })

    test('CLI stamp --sync-versions updates CHANGELOG.md and all four manifests end-to-end', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'dojo-changelog-test-'))
        try {
            await mkdir(join(dir, 'rel/app/src-tauri'), { recursive: true })
            await writeFile(join(dir, 'CHANGELOG.md'), SAMPLE_CHANGELOG, 'utf8')
            await writeFile(
                join(dir, 'mix.exs'),
                'defmodule Dojo.MixProject do\n  def project do\n    [\n      app: :dojo,\n      version: "0.5.0"\n    ]\n  end\nend\n',
                'utf8'
            )
            await writeFile(join(dir, 'rel/app/src-tauri/Cargo.toml'), '[package]\nname = "paperland-dojo"\nversion = "0.5.0"\n', 'utf8')
            await writeFile(join(dir, 'rel/app/src-tauri/tauri.conf.json'), '{\n  "productName": "PaperLand Dojo",\n  "version": "0.5.0"\n}\n', 'utf8')
            await mkdir(join(dir, 'scripts/release'), { recursive: true })
            await writeFile(
                join(dir, 'scripts/release/package.json'),
                '{\n  "name": "@paperland/paperlang",\n  "version": "0.5.0",\n  "type": "module"\n}\n',
                'utf8'
            )

            execFileSync(
                process.execPath,
                [CLI_PATH, 'stamp', '--sync-versions', '0.6.0', '--date', '2026-12-07', '--root', dir],
                { encoding: 'utf8' }
            )

            const synced = await readManifestVersions(dir)
            assert.deepEqual(synced, {
                'mix.exs': '0.6.0',
                'rel/app/src-tauri/Cargo.toml': '0.6.0',
                'rel/app/src-tauri/tauri.conf.json': '0.6.0',
                'scripts/release/package.json': '0.6.0',
            })
            // Strict check must now pass!
            const checkOut = execFileSync(
                process.execPath,
                [CLI_PATH, 'check', '--strict', '--root', dir],
                { encoding: 'utf8' }
            )
            assert.match(checkOut, /OK: version 0\.6\.0 in lockstep/)

            // Direct syncManifestVersions works independently too.
            await syncManifestVersions(dir, '0.6.1')
            assert.equal((await readManifestVersions(dir))['mix.exs'], '0.6.1')
            assert.equal((await readManifestVersions(dir))['scripts/release/package.json'], '0.6.1')
        } finally {
            await rm(dir, { recursive: true, force: true })
        }
    })
})
