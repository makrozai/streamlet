# Feature: Multi-platform installers (macOS + Linux)

Objective: the v0.1.0 release shipped only the Windows NSIS installer; build and publish the correct installers for macOS and Linux alongside it. Branch: `feat/multiplatform-installers`. Test runner: CI `build` workflow per-OS (tests + electron-builder) + `npm test` locally.

## Specs

- **S1 — macOS + Linux installers.** Verbatim: "ademas veo que el release solo se publico en .exe para windows, quisiera generar los instaladores correctos para mac y linux tambien". `electron-builder.yml` produces macOS (dmg + zip, arm64 + x64) and Linux (AppImage + deb, x64) artifacts alongside the existing Windows NSIS target (unchanged); CI builds all three platforms on `v*` tags and `workflow_dispatch`, uploading one artifact per OS; the macOS/Linux artifacts get attached to the GitHub release; README documents per-platform installation and the unsigned-mac Gatekeeper caveat (code signing still pending SignPath for Windows and an Apple Developer ID for macOS).

## Tasks

| ID | Scope | Specs | Route | Status | Commit |
|----|-------|-------|-------|--------|--------|
| MP1 | `electron-builder.yml`: mac (dmg+zip, arm64+x64) + linux (AppImage+deb, x64) targets with proper metadata; win NSIS untouched | S1 | writer | done | 1cc9a84 (L2) |
| MP2 | `build.yml`: os matrix (windows-latest, macos-latest, ubuntu-latest) + per-OS artifact upload, publish-never guard kept | S1 | writer | done | 1cc9a84 (L2) |
| MP3 | README: per-platform install instructions + unsigned-mac/SmartScreen caveats | S1 | writer | done | 1cc9a84 (L2) |
| MP4 | Validate via a CI run and attach the mac + Linux artifacts to release v0.1.0 | S1 | coordinator | pending | — |

## Log

- **L1 (2026-12-16):** Owner request (verbatim): "ademas veo que el release solo se publico en .exe para windows, quisiera generar los instaladores correctos para mac y linux tambien". Context: release v0.1.0 published with `Streamlet-0.1.0-setup.exe` (116 MB, unsigned) + `latest.yml` + blockmap, built by CI `windows-latest`. The local darwin build produced dmg/zip artifacts but `electron-builder.yml` configures no mac section, so they were kept out of the release as unconfigured deliverables. Windows signing stays pending SignPath; macOS will ship unsigned (no Apple Developer ID) and Linux needs no signing.
- **L2 (2026-12-16):** **MP1–MP3 completed.** `electron-builder.yml` gains `mac:` (dmg+zip, x64+arm64) and `linux:` (AppImage+deb, x64) with Streamlet artifact/executable names (`Streamlet-0.1.0-amd64.deb`, `Streamlet-0.1.0-x86_64.AppImage`, executable `streamlet`); `win:`/`nsis:` byte-identical (verified: additions-only diff). `build.yml` becomes a 3-OS matrix with one `streamlet-installer-<os>` artifact per leg (`if-no-files-found: error` per leg, publish-never guard and disabled `sign` job kept). README documents per-platform install + SmartScreen/Gatekeeper/no-signing caveats. Evidence: RED on the CI pins (`3 failed | 8 passed`) → GREEN `21` focused → full suite **1196/1196** (79 files) + typecheck clean. Local builds observed on darwin: mac `Streamlet-0.1.0.dmg`/`Streamlet-0.1.0-mac.zip` + arm64 variants; linux `Streamlet-0.1.0-x86_64.AppImage` + `Streamlet-0.1.0-amd64.deb`. The `desktopName` warning was eliminated via top-level `extraMetadata.desktopName: streamlet.desktop` (Electron's .desktop filename convention) + `linux.syncDesktopName`, without touching `package.json`. Independent verifier `gentle-ai-verify`: **PASS, no blockers** (disjoint per-leg globs, valid `${{ matrix.artifact_path }}` block scalar, Windows installer path preserved, mutation-sensitive pins, `sign` still pinned disabled); its advisory on the stale deb/executable name (`stream-widgets-connector`) was closed by the follow-up, as was README's Windows-only `npm run dist` line. **Risk: item 5 (delivery/environment: CI builds what users install; independent verifier PASS and the Windows release path is preserved).** Slice: 418 authored lines / 2 commits (`1cc9a84` build unit, `43fe941` ux-audit answers unit). MP4 (CI validation + release assets) pending.
