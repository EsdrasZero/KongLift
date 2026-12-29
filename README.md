# KongLift

KongLift is an offline Android app for following a strength-training plan. You import the plan from an HTML file,
tick off exercises as you go, finish the session and keep a history. An optional week cycle shows the target effort
for the current week. The interface and the plans are in Brazilian Portuguese.

<table>
  <tr>
    <td><img src="docs/img/01-sem-plano.png" width="180" alt="Empty state: no plan loaded"></td>
    <td><img src="docs/img/02-inicio-ciclo.png" width="180" alt="Home screen with the week cycle card"></td>
    <td><img src="docs/img/03-treino.png" width="180" alt="Workout screen with exercises ticked off"></td>
    <td><img src="docs/img/04-treino-concluido.png" width="180" alt="Workout finished summary"></td>
    <td><img src="docs/img/05-historico.png" width="180" alt="Session history"></td>
  </tr>
</table>

## Download

Get `KongLift-<version>.apk` from the [Releases page](https://github.com/EsdrasZero/KongLift/releases).
Each release lists the SHA-256 of the APK. The app needs Android 8.0 (API 26) or later.

## Install

1. Download the APK on your phone and open it from the file manager or the browser's downloads.
2. If Android asks, allow installs from that source, then tap Install.
3. To update later, install the newer APK over the existing one. Do not uninstall first: uninstalling deletes your plan
   and history.

The APK is not distributed through Google Play. On certified devices in some countries, including Brazil, Android
now applies developer verification to app installs; see the
[official page](https://developer.android.com/developer-verification) for what applies to your device.
A step-by-step guide in Portuguese, including how to check the SHA-256, is in [docs/INSTALACAO.md](docs/INSTALACAO.md).

## How to use

1. **Import a plan.** Tap "Importar plano" and pick an HTML file. Start from
   [amostras/modelo_plano.html](amostras/modelo_plano.html) or try the full sample plan (4 sessions per week,
   upper/lower split, 6-week cycle): download
   [treino_readaptacao.html](https://github.com/EsdrasZero/KongLift/releases/download/v1.0.0/treino_readaptacao.html)
   from the v1.0.0 release straight to your phone. The format, the validation rules, every error
   message and a ready-to-use prompt for asking an AI to write a plan are in
   [docs/FORMATO_DO_PLANO.md](docs/FORMATO_DO_PLANO.md) (Portuguese).
2. **Train.** Open a workout and tick each exercise as you finish it. Every tap is saved immediately; if the app is
   closed, the session resumes where you left off.
3. **Finish.** Tap "Finalizar treino". If some exercises are not ticked, the app asks for confirmation. The session goes
   to the history with date, time, duration and how many exercises were done.
4. **Week cycle (optional).** If the plan has a progression table, the home screen shows "Semana X de N", the target
   effort and guidance for the current phase, and how many different workouts you finished this week. The cycle starts
   with your first finished workout. "Semana anterior" and "Próxima semana" shift it by one week, and after the last week
   you can start a new cycle. The history is always kept.

Importing a different file replaces the plan after a confirmation, keeps the history, discards the session in progress
and resets the cycle. Importing the same file again changes nothing.

## Privacy

- The app requests **no permissions**, not even Internet access, and does not contact any server.
- There are no accounts, ads, analytics or trackers.
- Your plan and history are stored only on the device, in the app's private storage. Cloud backup is disabled
  (`allowBackup="false"`), so uninstalling or clearing the app's data deletes them.
- Imported files are treated as data: their scripts never run and their text is shown as plain text.

## Known limitations

- No export or backup of the history yet; data lives only on the phone.
- The plan cannot be edited in the app; change the HTML file and import it again.
- The guidance sections of the HTML (warm-up, rest times, notes) are not shown in the app, only workouts, exercises and
  the week cycle.
- Landscape works, but the usable height is small.
- If Android kills the app while the file picker is open, the selection is lost and you need to import again.
- Release builds are signed with a debug certificate (see [Releasing](#releasing)), so the APK cannot be published on
  Google Play.
- On some HyperOS builds, returning from the file picker logs a `NullPointerException` from the system's
  `ActivityThread`. It has no visible effect: the file still arrives and nothing is lost.

## Development

### Architecture

A single Kotlin Activity hosts a full-screen WebView. The WebView loads a plain JavaScript app (ES modules, no framework)
from `app/src/main/assets/` through `WebViewAssetLoader` at `https://appassets.androidplatform.net`, never `file://`.
File access is disabled, navigation to other origins is blocked and the page runs under a strict Content Security Policy.

- `parser.js` turns the imported HTML into a plan (all-or-nothing validation).
- `state.js` and `cycle.js` hold the session, history and week-cycle rules as pure functions.
- `storage.js` persists the state through a small native bridge that writes `files/state.json` atomically.
  The state has a `schemaVersion` (currently 2) with migration from older versions; unreadable data is never
  overwritten.
- Versions of AGP, Kotlin and libraries are pinned in `gradle/libs.versions.toml`.

### Prerequisites

| Tool | Version | Notes |
|---|---|---|
| JDK | 21 (AGP needs 17+) | `java` on the `PATH` |
| Android SDK | platform `android-37.0`, build-tools `37.0.0`, platform-tools | point `sdk.dir` in `local.properties` (not versioned) to it |
| Gradle | 9.8.1 | downloaded by the wrapper, checksum pinned |
| Node.js | 22.22.2+, 24.15+ or 26+ | for the web app tests and the plan validator (required by jsdom) |

```properties
# local.properties
sdk.dir=/path/to/Android/Sdk
```

### Build and test

```bash
npm ci                                  # installs jsdom, the only (dev) dependency
npm test                                # parser, state, cycle, storage, app flows, assets, docs
./gradlew :app:testDebugUnitTest        # JVM tests: atomic file store, JSON envelope, origin/MIME
./gradlew :app:assembleDebug :app:lintDebug
npm run validar -- path/to/plan.html    # validates a plan with the app's own parser
npm run serve                           # runs the web app at http://127.0.0.1:8080 (uses localStorage)
```

`test/docs.test.js` runs every HTML example of the documentation and the templates in `amostras/` through the parser,
and checks every documented error message against the real ones, so the docs cannot drift from the code.

To install a build on a connected phone:

```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n br.app.konglift/.MainActivity
adb exec-out run-as br.app.konglift cat files/state.json   # debug builds only
```

`install -r` keeps the app's data, also between debug and release builds, because both use the same key.

### Releasing

Release builds are not debuggable, not minified, and are signed with the local debug key (`~/.android/debug.keystore`,
`signingConfig` debug). The project has no release keystore of its own.

1. In `app/build.gradle.kts`, increase `versionCode` (it must always grow, or Android refuses the update) and set
   `versionName`.
2. Build on the machine that holds the same `~/.android/debug.keystore`. An APK signed with another certificate cannot
   update existing installs; users would have to uninstall and lose their data.
3. Build and check:

```bash
./gradlew :app:assembleRelease
mkdir -p dist
cp app/build/outputs/apk/release/app-release.apk dist/KongLift-<versionName>.apk   # dist/ is git-ignored
BT="$ANDROID_HOME/build-tools/37.0.0"
"$BT/apksigner" verify --print-certs dist/KongLift-<versionName>.apk
"$BT/aapt2" dump badging dist/KongLift-<versionName>.apk | grep -E "^package:|debuggable"
"$BT/aapt2" dump permissions dist/KongLift-<versionName>.apk
sha256sum dist/KongLift-<versionName>.apk
```

Expected: `apksigner` prints "Verifies" with certificate `CN=Android Debug, O=Android, C=US` and SHA-256
`0aa5a8ca632ed43a2550451feb79399413346353f2f61f32cbc53ebe36683e0d`; `badging` shows no `application-debuggable`;
`permissions` lists only the package line.

The debug key is generated by the SDK, has a well-known password and cannot be recovered. Keep a secure backup outside the
repository: if it is lost or regenerated, new versions can no longer update existing installs.

## License

The source code is licensed under the [MIT License](LICENSE).

The KongLift name and logo (the files in `marca/`, the launcher icon and `app/src/main/assets/konglift_logo.png`) are not
covered by the MIT License and may not be used to identify other apps or forks without permission.
