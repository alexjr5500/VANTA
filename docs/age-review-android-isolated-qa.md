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


## Hosted HTTPS alternative (phone-only)

Use the dedicated VANTA-Age-QA / qa / Age-QA-HTTPS service, not Vanta production. The HTTPS variant retains package com.vanta.app.ageqa and requires a new APK built with `-PvantaAgeReviewHostedQa=true`. It is pinned to `https://age-qa-https-qa.up.railway.app`; it does not use USB port reversal. Railway must deploy the isolated Dockerfile.age-qa with a distinct 64-character random hexadecimal VANTA_AGE_QA_ACCESS_CODE, never the production evidence key or any production credential. The tester reads this code privately from the QA service variables and enters it into the QA login form. Do not share the code in chat or commit it to source. The gated session expires after two hours. Restarting the service erases the disposable database and synthetic sessions; do not attach a persistent volume. The app accepts the two exact synthetic PNG files generated by that instance; download those from the gated launcher in a browser if the Android WebView cannot save the files. Uninstall only the old VANTA Age QA package if Android reports incompatible debug signing. Never uninstall or clear the production VANTA app.

The hosted service is synthetic-only, not a production replica or production approval. Its internal API and PostgreSQL listen exclusively on loopback, and the only public route is the authenticated HTTPS gateway (plus a minimal health check). No real user documents are accepted; the test gate checks exact fixture bytes. No production provider credentials, storage, or DB are connected. Verify login rejection, synthetic lifecycle, exact APK origin and physical WebView acceptance before recording a pass. Stop the temporary hosted service when QA is complete to avoid unnecessary Railway usage.
