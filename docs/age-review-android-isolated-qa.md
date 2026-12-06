# Isolated Android age-review acceptance (QA only)

Use this branch in a clean checkout on an Android test host. Never merge this test-only branch into a production release, publish its APK to the download page, use real identity documents, or attach the fixture to a public interface. The separately installed app is named VANTA Age QA (com.vanta.app.ageqa), not the signed production APK. It accepts only the explicit loopback QA origin. The production and ordinary debug origins are unchanged by default. Keep the device offline (airplane mode, Wi-Fi and mobile data off) during USB testing; WebView request filtering is additional protection, not a device-wide firewall.

## Host preparation

Prerequisites: Node 22, Java 17, Gradle 8.11.1, Android SDK 36, adb, Docker or a disposable local PostgreSQL 18 instance. Do not use an existing development database or any production environment files/credentials.

```sh
docker run --rm --name vanta-age-android-qa -e POSTGRES_USER=qa -e POSTGRES_PASSWORD=qa-local-only -e POSTGRES_DB=vanta_age_android_test -p 127.0.0.1:5432:5432 postgres:18
```

In a separate terminal from repo root:

```sh
npm ci
npm --prefix backend install
(cd backend && DATABASE_URL=postgresql://qa:qa-local-only@127.0.0.1:5432/vanta_age_android_test npx --no-install prisma generate)
NEXT_PUBLIC_API_URL=http://127.0.0.1:5000 NEXT_PUBLIC_SOCKET_URL=http://127.0.0.1:5000 npm --prefix frontend run build
VANTA_LOCAL_AGE_QA=true VANTA_AGE_QA_DATABASE_URL=postgresql://qa:qa-local-only@127.0.0.1:5432/vanta_age_android_test ./backend/node_modules/.bin/ts-node --project backend/tsconfig.json --transpile-only backend/scripts/age-review-android-qa.ts
```

Fixture server uses actual age-review service and auth middleware, a disposable PostgreSQL schema and fresh random JWT/evidence keys. It does not start the complete production API, sockets, external providers or all production middleware. Synthetic MFA is seeded for authorized test reviewers. The launcher exposes only ephemeral local test sessions; never expose it through a tunnel, proxy or LAN. Two labeled geometric images are written to qa-age-android-images. They are not government documents. A separate CI smoke test verifies actual submission, ownership, approval and rejection without a physical device. Restart the fixture for new synthetic accounts if needed.

## Device acceptance

Use the QA APK from the isolated workflow artifact, or build locally:
```sh
(cd android && gradle --no-daemon -PvantaAgeReviewLocalQa=true assembleDebug)
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:3000 tcp:3000
adb reverse tcp:5000 tcp:5000
adb push qa-age-android-images/synthetic-selfie.png /sdcard/Download/synthetic-selfie.png
adb push qa-age-android-images/synthetic-id.png /sdcard/Download/synthetic-id.png
adb shell am start -n com.vanta.app.ageqa/com.vanta.app.MainActivity
```

Keep the host fixture running. Disable network connectivity on the device apart from USB adb reverse. Choose owner; check restriction, native file picker, invalid/missing file behavior, correct DOB 1990-01-02, select the two synthetic images only, confirm and submit. If the camera capture prompt does not offer file selection, record that as a device test issue and use a synthetic image only; never photograph an actual person or identity document. Verify pending status, no product tabs, and direct navigation restriction. To switch accounts, clear only the QA package with adb shell pm clear com.vanta.app.ageqa and relaunch it. This does not erase the fixture database. Choose reviewer, open Admin > Compliance > Age Reviews, inspect synthetic images and approve the owner after checking the test DOB. Relaunch owner; confirm eligibility recovers and the restricted screen clears. Repeat with reject and confirm no restoration. Check network loss/recovery and file-picker permission denial. Capture only non-sensitive QA screenshots. Record device model, Android/WebView version, commit, results and any failures. A local synthetic acceptance run does not replace production privacy approval or independent backup restore verification.

Stop the fixture (Ctrl-C), stop the disposable DB container, remove adb reverse rules, uninstall only com.vanta.app.ageqa, and delete the two synthetic images from device storage. Do not clear or uninstall the signed production application. No production flag changes during QA.
