# Building and releasing Kelpie

Two GitHub Actions workflows build Kelpie, both on GitHub's Apple Silicon runner (`macos-26`):

| Workflow | Runs on | Produces | Secrets |
|---|---|---|---|
| [CI](../.github/workflows/ci.yml) | every push to a branch, every pull request, manual | checks + an ad-hoc signed app zip (workflow artifact) | none |
| [Release](../.github/workflows/release.yml) | a pushed `v*` tag, manual | a Developer ID signed, notarized and stapled zip and DMG, attached to a **draft** release | the five below |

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

Add these under **Settings › Secrets and variables › Actions › New repository secret**, or with `gh secret set`. The Release workflow checks for all five first, and fails with a list of the missing ones. It never publishes an unsigned release.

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
   6. Builds and signs Kelpie.app inside-out, notarizes it with `notarytool` (the API key), staples it and zips it (`scripts/build-app.mjs`).
   7. Packs the stapled app into a DMG with an Applications link, then signs, notarizes and staples the DMG.
   8. Writes `SHA256SUMS.txt`.
   9. Creates a **draft** release for the tag with the DMG, the zip and the checksums, plus generated notes. A re-run replaces the files on the existing draft.
   10. Deletes the keychain and the key file.
5. Review the draft on GitHub (Releases), edit the notes and publish it.

Notarization usually takes a few minutes per submission, and there are two: the app and the DMG. The job times out after 90 minutes.

**Dry run:** start **Actions › Release › Run workflow** on a branch. It does everything except the release and uploads the signed files as a workflow artifact instead.

**Updating llama.cpp:** change `LLAMA_CPP_REF` in `release.yml` to the commit of a newer upstream `bNNNN` tag. To find that commit:

```bash
git ls-remote https://github.com/ggml-org/llama.cpp refs/tags/bNNNN
```

Check that the new build still serves the tier models (Qwen4 needs a recent build).

## Building locally

`npm run build:app` signs with `Developer ID Application: Henri Grimm (9JX6P6RFB6)` from your login keychain by default.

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
