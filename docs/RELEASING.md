# Building and releasing Kelpie

Two GitHub Actions workflows build Kelpie, both on GitHub's Apple Silicon runner (`macos-26`):

| Workflow | Runs on | Produces | Secrets |
|---|---|---|---|
| [CI](../.github/workflows/ci.yml) | every push to a branch, every pull request, manual | checks + an ad-hoc signed app zip (workflow artifact) | none |
| [Release](../.github/workflows/release.yml) | a pushed `v*` tag, manual | a Developer ID signed, notarized and stapled zip and DMG plus the update feed file `latest-mac.yml`, attached to a **draft** release | the five below |

## What CI does on each push

Three jobs run in parallel. A newer push to the same branch cancels a run still in progress.

1. **Typecheck and Node tests:** `npm ci`, `npm run typecheck`, `npm test`. Tests that need the real speech models (`packages/voice/test/e2e.test.ts`, and the Parakeet vocabulary test) skip themselves on the runner, because no models are installed there. Nothing downloads models, uses the microphone or needs macOS permissions.
2. **Swift tests:** `swift test` in `native/driver-macos`.
3. **App build:**
   - Builds KelpieDriver and kelpie-bridge, then Kelpie.app, with `KELPIE_SIGN_IDENTITY=-` (an ad-hoc signature).
   - No llama.cpp runtime is bundled, so the app looks for a `llama-server` at run time.
   - Uploads `Kelpie-<version>-<sha>-adhoc-arm64.zip` as a workflow artifact, kept 14 days. Download it from the run's **Summary** page.

The CI app is for checking the build, not for handing out:
- Gatekeeper blocks it. Right-click › Open, or use System Settings › Privacy & Security › Open Anyway.
- The installed KelpieDriver refuses it: the driver accepts only peers signed with Kelpie's Team ID.

## One-time setup: repository secrets

**Quickest way:** Minnow's maintainer script uploads the same Developer ID certificate and Apple ID notarization login (from Minnow's `.env.signing`) to this repo. macOS asks you to allow the keychain export; nothing is printed:

```bash
cd ../Minnow && npm run signing:upload-secrets -- --repo HenriGrimm/Kelpie
```

That sets `MACOS_CERTIFICATE_P12_BASE64`, `MACOS_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`. The workflow notarizes with the Apple ID when no API key is set.

Or add them by hand under **Settings › Secrets and variables › Actions › New repository secret**, or with `gh secret set` (`scripts/set-release-secrets.sh` walks through the API-key form). The Release workflow checks for the certificate and one set of notarization credentials first, and fails with a list of the missing ones. It never publishes an unsigned release.

| Secret | What it is |
|---|---|
| `MACOS_CERTIFICATE_P12_BASE64` | The **Developer ID Application** certificate *with its private key*, exported as .p12, base64-encoded |
| `MACOS_CERTIFICATE_PASSWORD` | The password you set when exporting the .p12 |
| `APPLE_API_KEY_P8` | The contents of the App Store Connect API key file `AuthKey_<KEYID>.p8` (the whole text, including the BEGIN/END lines) |
| `APPLE_API_KEY_ID` | That key's Key ID (10 characters, also in the file name) |
| `APPLE_API_ISSUER_ID` | The Issuer ID (a UUID) shown above the keys list in App Store Connect |

The **Team ID** is not a secret. The workflow reads it from the certificate and checks it against the team that KelpieDriver pins in `native/driver-macos/Sources/KelpieXPC/KelpieXPC.swift` (`9JX6P6RFB6`). A certificate from another team would build an app that the driver refuses, so the workflow stops.

### The certificate (.p12)

1. In **Keychain Access**, open the *login* keychain › *My Certificates*.
2. Find `Developer ID Application: Henri Grimm (9JX6P6RFB6)` and expand it to check that a private key sits under it.
3. Right-click the certificate › **Export…**, choose **Personal Information Exchange (.p12)**, and set a strong password.
4. Store both secrets:

```bash
base64 -i DeveloperID.p12 | gh secret set MACOS_CERTIFICATE_P12_BASE64 --repo HenriGrimm/Kelpie
```

```bash
gh secret set MACOS_CERTIFICATE_PASSWORD --repo HenriGrimm/Kelpie
```

(`gh secret set` without a value prompts for it, so it stays out of your shell history.)

5. Then delete the .p12 file.

### The App Store Connect API key (notarization)

1. In [App Store Connect › Users and Access › Integrations › App Store Connect API](https://appstoreconnect.apple.com/access/integrations/api), create a **Team key**. The *Developer* role is enough for notarization.
2. Download `AuthKey_<KEYID>.p8`. Apple lets you download it only once.
3. Note the **Key ID** and the **Issuer ID**.

```bash
gh secret set APPLE_API_KEY_P8 --repo HenriGrimm/Kelpie < AuthKey_ABC123DEFG.p8
```

```bash
gh secret set APPLE_API_KEY_ID --repo HenriGrimm/Kelpie --body ABC123DEFG
```

```bash
gh secret set APPLE_API_ISSUER_ID --repo HenriGrimm/Kelpie --body 00000000-0000-0000-0000-000000000000
```

4. Keep the .p8 somewhere safe, such as a password manager, or revoke and recreate it later.

Optional hardening: create a `release` environment (Settings › Environments) with required reviewers, and move the five secrets into it. Then add `environment: release` to the job in `release.yml`.

## Cutting a release

1. Bump the version in `apps/desktop/package.json`, and in the root `package.json` to keep them equal. The workflow fails if the tag doesn't match `apps/desktop/package.json`.
2. Commit the bump and push it to `main`. Wait for CI to pass.
3. Tag and push:

```bash
git tag v0.2.0
```

```bash
git push origin v0.2.0
```

4. The **Release** workflow then:
   1. Checks the secrets, and that the tag matches the version.
   2. Runs the typecheck and Node tests.
   3. Imports the certificate into a temporary keychain and checks the Team ID.
   4. Builds `llama-server` from llama.cpp at the commit pinned in `LLAMA_CPP_REF` in `release.yml`. The build is portable: baseline Apple Silicon CPU flags, Metal shaders embedded, macOS 14 minimum.
   5. Builds and signs KelpieDriver with a secure timestamp. `swift test` runs as part of `build.sh`.
   6. Builds and signs Kelpie.app inside-out, notarizes it with `notarytool` (the API key), staples it and zips it (`scripts/build-app.mjs`). Next to the zip it writes `latest-mac.yml` (version, zip name, size and sha512), which the workflow checks against the zip.
   7. Packs the stapled app into a DMG with an Applications link, then signs, notarizes and staples the DMG.
   8. Writes `SHA256SUMS.txt`.
   9. Creates a **draft** release for the tag with the DMG, the zip, `latest-mac.yml` and the checksums, plus generated notes. A re-run replaces the files on the existing draft.
   10. Deletes the keychain and the key file.
5. Review the draft on GitHub (Releases), edit the notes and publish it. **Publishing is what ships the update:** every installed copy with automatic checks on finds it within about 4 hours (at its next launch, or its next 4-hourly check) and downloads it. The notes you publish are what the update prompt shows, so lead with what users notice. Leave **Set as a pre-release** off: pre-releases are never offered as updates.

Notarization usually takes a few minutes per submission, and there are two: the app and the DMG. The job times out after 90 minutes.

**Dry run:** start **Actions › Release › Run workflow** on a branch. It does everything except the release and uploads the signed files as a workflow artifact instead.

**Updating llama.cpp:** change `LLAMA_CPP_REF` in `release.yml` to the commit of a newer upstream `bNNNN` tag. To find that commit:

```bash
git ls-remote https://github.com/ggml-org/llama.cpp refs/tags/bNNNN
```

Check that the new build still serves the tier models (Qwen4 needs a recent build).

## Updates

Kelpie.app updates itself from this repository's **published** releases (`apps/desktop/src/main/updater.ts`; the approach is Minnow's).

**What the app does**

1. 20 s after launch, then every 4 hours (an hour after a failure), it reads `https://github.com/HenriGrimm/Kelpie/releases.atom` and GitHub's latest-release redirect, then the newest release's `latest-mac.yml`. Drafts are not in the feed; pre-releases are skipped.
2. If that version is newer than its own, it downloads the zip named in `latest-mac.yml` in the background (from github.com, which redirects to GitHub's release download host), checks it against the sha512, and hands it to Squirrel.Mac. Squirrel.Mac checks that the new app's signature satisfies the running app's designated requirement (Developer ID, team `9JX6P6RFB6`, bundle id `com.kelpie.app`), so only our signed builds can install.
3. Once Kelpie is idle (no task, card, question, or the user talking), the HUD shows "Kelpie x.y.z is ready to install" with an excerpt of the notes, **What's new**, **Later** and **Restart**. Restart quits, swaps the app and relaunches it. If the user ignores it, the update installs when Kelpie quits. Restart to Update from the tray during a task waits for the task to end.
4. On the first launch of the new version the app restarts KelpieDriver from the new bundle (`launchctl kickstart -k gui/<uid>/com.kelpie.driver`), or re-registers it if `com.kelpie.driver.plist` changed, before core connects. Accessibility and Screen Recording grants carry over because the bundle id, Team ID and signing identity never change. **Don't change them**, or every user has to grant the permissions again.

Users control it in **Settings › General › Updates** ("Check for updates automatically", on by default; turning it off stops all automatic checks) and from the tray (**Check for Updates…**, **Restart to Update**, **What's New**, the version). Requests carry nothing beyond a plain HTTP request: no cookies, and electron-updater's per-install `x-user-staging-id` is never created or sent.

Copies that can't update say why (Settings › General › Updates and the tray): development runs, ad-hoc signed CI builds (Squirrel.Mac would refuse them), and copies run from the DMG or a translocated folder ("Move Kelpie to the Applications folder").

**Rules for releases**

- The version must go up (semver); the app ignores a release that isn't newer.
- `latest-mac.yml` belongs to the zip it was written with. Never replace the zip on a release by hand; re-run the workflow, which uploads both.
- Deleting or unpublishing a release stops new downloads of it; copies that already downloaded it still install it on quit.
- Builds from before the updater (0.1.0 and earlier) can't update themselves. Their users install the first release with the updater from the DMG once; from then on updates are automatic.

**Testing an update**

There is no private test channel: pre-releases are ignored, so the full path (download, prompt, restart, KelpieDriver restart) can only be seen with a published, signed release.

1. Before publishing, check the draft lists the zip, the DMG and `latest-mac.yml` (the workflow already checked that the yml matches the zip).
2. Keep a Mac with the previous release installed in /Applications.
3. Publish, then on that Mac choose **Check for Updates…** in the tray. Watch the HUD prompt, choose **Restart**, and check the new version starts with KelpieDriver connected (Settings › Status). `~/Library/Logs/Kelpie/app.log` shows the `[updater]` and `[driver-refresh]` lines.

Everyone else gets the release within about 4 hours of publishing, so publish when it's ready.

**Troubleshooting:** the app logs every check and failure under `[updater]` in `~/Library/Logs/Kelpie/app.log`. The download waits in `~/Library/Caches/kelpie-updater/`. Squirrel.Mac's own log is at `~/Library/Caches/com.kelpie.app.ShipIt/ShipIt_stderr.log`.

## Building locally

`npm run build:app` signs with `Developer ID Application: Henri Grimm (9JX6P6RFB6)` from your login keychain by default. It writes `release/Kelpie-<version>-arm64.zip` and `release/latest-mac.yml` for it.

| Variable | Effect |
|---|---|
| `KELPIE_SIGN_IDENTITY=-` | Ad-hoc signature (what CI uses). Also pass it to `npm run build:driver`. |
| `APPLE_KEYCHAIN_PROFILE=<profile>` | Notarize and staple with a stored `notarytool` profile (`xcrun notarytool store-credentials`). |
| `APPLE_API_KEY=<path to .p8>`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | Notarize with an API key instead (what the Release workflow uses). |
| `KELPIE_LLAMA_DIR=<dir>` | Bundle the `llama-server` from this folder. |

For a notarizable local build, sign the driver with a timestamp first:

```bash
KELPIE_TIMESTAMP=1 npm run build:driver
```

```bash
APPLE_KEYCHAIN_PROFILE=kelpie npm run build:app
```
