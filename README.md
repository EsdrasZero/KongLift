# KongLift

KongLift is an offline Android app for following a strength-training plan. You import the plan from an HTML file,
record the load and reps of each set (or just tick off exercises), finish the session and keep a history. An optional
week cycle shows the target effort for the current week, and a backup file lets you move or recover your data. The interface and the plans are in
Brazilian Portuguese.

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
Each release lists the SHA-256 of the APK. The app needs Android 8.0 (API 26) or later and Android System WebView
(or Chrome, on phones that use it as the WebView) version 92 or later. With an older WebView the app opens but cannot
import a plan: it shows "Não foi possível salvar os dados" and changes nothing. Update "Android System WebView" in the
Play Store if that happens.

## Install

1. Download the APK on your phone and open it from the file manager or the browser's downloads.
2. If Android asks, allow installs from that source, then tap Install.
3. To update later, install the newer APK over the existing one (see [Updating](#updating)). Do not uninstall first:
   uninstalling deletes your plan and history.

The APK is not distributed through Google Play. On certified devices in some countries, including Brazil, Android
now applies developer verification to app installs; see the
[official page](https://developer.android.com/developer-verification) for what applies to your device.
A step-by-step guide in Portuguese, including how to check the SHA-256, is in [docs/INSTALACAO.md](docs/INSTALACAO.md).

## How to use

1. **Import a plan.** Tap "Importar plano" and pick an HTML file. Start from
   [amostras/modelo_plano.html](amostras/modelo_plano.html) or try the full sample plan (4 sessions per week,
   upper/lower split, 6-week cycle): download
   [treino_readaptacao.html](https://github.com/EsdrasZero/KongLift/releases/latest/download/treino_readaptacao.html)
   from the latest release straight to your phone. The format, the validation rules, every error
   message and a ready-to-use prompt for asking an AI to write a plan are in
   [docs/FORMATO_DO_PLANO.md](docs/FORMATO_DO_PLANO.md) (Portuguese).
2. **Train.** Open a workout. Tap "Séries" on an exercise to record each set: load in kg (optional, comma or dot, up to
   999,99; empty means body weight) and reps (1 to 999), then "Confirmar". A set is saved only when confirmed. The
   number of sets starts from the plan (the largest number in "séries": "3-4" gives 4) and can be changed with
   "+ Série" and "− Série". The last time you did the same exercise, in any workout, is shown as a suggestion that you
   can apply with "Usar sugestão"; it never counts as a recorded value. Confirming all planned sets ticks the exercise;
   you can also tick exercises by hand without loads. Unticking keeps the sets, and removing a recorded set asks for
   confirmation. Everything is saved immediately; if the app is closed, the session resumes where you left off.
3. **Finish.** Tap "Finalizar treino". If some exercises are not ticked, the app asks for confirmation. The session goes
   to the history with date, time, duration, how many exercises were done and every recorded set. Tap a session in the
   history to see its exercises, sets, loads and reps.
4. **Week cycle (optional).** If the plan has a progression table, the home screen shows "Semana X de N", the target
   effort and guidance for the current phase, and how many different workouts you finished this week. The cycle starts
   with your first finished workout. "Semana anterior" and "Próxima semana" shift it by one week, and after the last week
   you can start a new cycle. The history is always kept.

Importing a different file replaces the plan after a confirmation, keeps the history, discards the session in progress
and resets the cycle. Importing the same file again changes nothing.

## Backup

The "Backup" button on the home screen opens a screen with three actions.

- **Exportar backup** writes one JSON file, `konglift-backup-YYYY-MM-DD.json`, with everything: plan, week cycle,
  history and the session in progress. Android's own "save as" screen opens and you choose the folder and the name. The
  app still needs no storage permission. The button is disabled while there is neither a plan nor a history.
- **Restaurar backup** reads such a file and, after a confirmation that compares today's data with the backup's (plan
  name, number of sessions, export date), replaces **all** current data. It is all-or-nothing: a file that is not JSON,
  is not a KongLift backup, was truncated or altered (its SHA-256 does not match), is larger than 10 MB, has an unknown
  backup format or comes from a newer version of the app is rejected with a specific message, and nothing changes.
  Backups in format 1, made by the 1.1.0 test build, are accepted and migrated first.
- **Desfazer última restauração** appears only when there is a safety copy. Before every replacement the app keeps a
  copy of the current data in its private storage (the three most recent are kept), so a restore can be undone; undoing
  also keeps a copy first, so it can be undone too.

Good practice:

- **Export before uninstalling, clearing the app's data or switching phones.** Those actions delete the data and the
  safety copies; only a file you exported survives them.
- **Keep the file off the phone too**: copy it to a computer or to a cloud drive of your choice. A copy that lives only
  in the phone's Download folder is lost with the phone.
- **The file is not encrypted.** It is readable JSON with your plan and your training history. Treat it like any
  personal file and share it only on purpose. The SHA-256 inside it detects accidental damage; it is not a signature
  and does not protect against someone who edits the file on purpose.
- When exporting over an existing file, Android overwrites it. If the write fails, the app does not delete a file that
  already had content (it warns that the file may be incomplete); it only removes the file it created if it is still
  empty.

**Storage limits.** The plan and the session in progress may take up to 1 MB and the history up to 8 MB, which at
four sessions a week with loads recorded is well over a decade. From 80% the home screen shows a warning asking you to
export a backup; at the limit, new records are refused with a message and nothing already saved is lost.

**Corrupted data.** If the app cannot read its saved data, it shows an error screen and writes nothing. To recover:
tap "Guardar cópia e recomeçar" (the unreadable data is kept in a separate file inside the app), then open
**Backup → Restaurar backup** and pick your latest exported file. Restoring is not offered on the error screen itself.

## Updating

The home screen shows the installed version and a "Verificar atualizações" button, which opens
`https://github.com/EsdrasZero/KongLift/releases/latest` in your browser. The address is fixed in the app's native code;
the app itself still has no Internet permission and does not check anything in the background.

To update: export a backup if your version has the Backup screen (1.0.0 does not), download the new APK, open it
and tap "Atualizar". **Never uninstall the old
version first: uninstalling deletes your data.** You can update directly from any earlier version (for example 1.0.0
straight to 1.2.0); your plan, cycle, session in progress and history are migrated. Sessions recorded before 1.2.0 have
no loads and are shown that way.

## Privacy

- The app requests **no permissions**, not even Internet access, and does not contact any server. "Verificar
  atualizações" only hands a fixed address to your browser.
- There are no accounts, ads, analytics or trackers.
- Your plan and history are stored only on the device, in the app's private storage. Cloud backup is disabled
  (`allowBackup="false"`), so uninstalling or clearing the app's data deletes them. A backup file is created only when
  you export one, in the place you choose.
- Imported files and backups are treated as data: their scripts never run and their text is shown as plain text.

## Known limitations

- Exercises are matched by name (ignoring accents, case and extra spaces). Renaming an exercise in the plan splits its
  history: the new name starts without a "last time" suggestion.
- Finished sessions cannot be corrected yet; check the sets before finishing.
- Sessions recorded before 1.2.0 have no loads or per-exercise details.
- The backup file is not encrypted (see [Backup](#backup)).
- Restoring is not available from the corrupted-data screen; use "Guardar cópia e recomeçar" first.
- If Android closes the app while the "save as" screen of an export is open, the content is lost: the app reports it
  when reopened, removes the file only if it is still empty, and you export again.
- The three safety copies live in the app's private storage and disappear when the app is uninstalled or its data is
  cleared.
- The plan cannot be edited in the app; change the HTML file and import it again.
- The guidance sections of the HTML (warm-up, rest times, notes) are not shown in the app, only workouts, exercises and
  the week cycle.
- Landscape works, but the usable height is small.
- Requires Android System WebView 92 or later (the app uses `Array.prototype.at`). Phones whose WebView was never
  updated, such as Android 12 images with WebView 91, cannot import a plan; the app does not detect this yet.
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
- `state.js`, `plans.js` and `cycle.js` hold the plans, sets, session, history and week-cycle rules as pure functions.
  Loads are stored as integer grams (`null` for body weight); each recorded exercise keeps its name and a stable key.
- `storage.js` persists the data through a small native bridge with atomic writes. The data has a `schemaVersion`
  (currently 3) with migration from 1 and 2; unreadable data is never overwritten. `files/state.json` holds the plans
  and the session in progress and points to the history file, `files/history.<n>.json`. A finished session writes a new
  history file first and then `state.json`, whose atomic write commits the switch; only after that are history files
  referenced neither by the state nor by a safety copy deleted. Before the first write in schema 3 the old state is kept
  in `files/state.pre-v3.json`, outside the rotation. Safety copies taken before a restore go to
  `files/state.pre-restore.<timestamp>.json`.
- `backup.js` builds and validates the backup. Format 2 has a readable header (`app`, `backupFormat`, `appVersion`,
  `schemaVersion`, `exportedAt`, `stateSha256`, `historySha256`) and a compact body (`state`, `history`); each hash is the
  SHA-256 of the compact JSON of its part. Format 1 (from 1.1.0) is still accepted. In the app, export goes through the
  `AndroidBackup` bridge: the system "create document" picker, writing off the main thread and the result sent back to
  the page; in a browser it is a regular download. Restore uses the page's file input.
- Files chosen for restore or plan import are first copied, through the system content resolver and up to 10 MB + 1
  byte, to a private cache folder, and the page reads that copy through a non-exported `FileProvider`. Some file
  managers (seen on HyperOS) report the size of a downloaded file as 0, and the WebView then reads nothing; the copy
  makes the page get the real bytes. The page releases the copy through the `AndroidFiles` bridge right after reading
  it; leftovers are deleted at the next pick and at app start.
- `updates.js` shows the installed version and opens the releases page through the `AndroidUpdates` bridge, whose
  methods take no arguments.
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
npm test                                # parser, state, cycle, storage, backup, app flows, assets, docs
./gradlew :app:testDebugUnitTest        # JVM tests: file store and safety copies, JSON envelope, export, picker types, picked-file copy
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

Release checklist:

- [ ] **Same certificate**: SHA-256 `0aa5a8ca632ed43a2550451feb79399413346353f2f61f32cbc53ebe36683e0d` (step 3).
- [ ] **`versionCode` greater** than that of every APK ever built for installation, published or not
      (`test/version.test.js` lists them). Version 1.1.0 (versionCode 2) was built for testing and never published.
- [ ] **Migration tested from all previous versions**: `test/fixtures/compat/` has one state fixture per version listed
      in `test/version.test.js`, published or not, and `npm test` migrates each one straight to the current schema. After
      publishing, add the new version's fixture (from schema 3 on, the state and its history file) and its `versionCode`;
      never remove an old fixture.
- [ ] **Two assets** in the Release: the APK and the sample plan (see below).
- [ ] **New Release**: create it with "Draft a new release" on the Releases page, choosing the new tag; never edit the
      previous version's Release. Editing replaces it: the 1.0.0 Release was turned into the 1.2.0 one this way, and the
      1.0.0 APK is no longer published (its tag `v1.0.0` still exists).

Release builds are not debuggable, not minified, and are signed with the local debug key (`~/.android/debug.keystore`,
`signingConfig` debug). The project has no release keystore of its own.

1. In `app/build.gradle.kts`, increase `versionCode` (it must always grow, or Android refuses the update) and set
   `versionName`. `APP_VERSION` in `app/src/main/assets/backup.js` must match `versionName` (a test checks it).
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

Build from a clean checkout of the release commit (for example `git archive <commit> | tar -x -C <empty dir>`, plus
your `local.properties`), so that no uncommitted change ends up in the APK.

Every Release must have **two assets**: the APK and the sample plan `amostras/treino_readaptacao.html`, uploaded as
`treino_readaptacao.html`. The README and `docs/INSTALACAO.md` link to
`releases/latest/download/treino_readaptacao.html`, which always points to the latest release; a release without the
sample plan breaks that link.

The debug key is generated by the SDK, has a well-known password and cannot be recovered. Keep a secure backup outside the
repository: if it is lost or regenerated, new versions can no longer update existing installs.

## License

The source code is licensed under the [MIT License](LICENSE).

The KongLift name and logo (the files in `marca/`, the launcher icon and `app/src/main/assets/konglift_logo.png`) are not
covered by the MIT License and may not be used to identify other apps or forks without permission.
