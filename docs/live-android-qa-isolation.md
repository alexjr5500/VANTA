# VANTA Live QA — separate Android build and deployment gate

This is an internal, non-debuggable candidate, not a production APK. It uses the
same Kotlin WebView activity, a separate package (com.vanta.app.liveqa), separate
signing variables, a required VANTA HTTPS preview origin, and a QA manifest that
removes production app links, notification permission, Firebase initialization and
the app's FCM messaging service. QA mode does not apply the Google Services
plugin and disables the release/debug variants. The ordinary production release
path is unchanged. Do not distribute or install an APK before verification.

## Compile-only CI
The Android Live QA isolation job in the standard pull request workflow uses a throwaway signing key and a
synthetic preview URL. It must never launch the app or upload its APK. It verifies
origin rejection, package identity, label, non-debuggable status, manifest,
certificate and absent Google Services generated resources. It proves build
isolation only, not actual backend, socket, WebRTC or WebView behavior.

## Actual isolated deployment — REQUIRED before any device launch
- Use an explicitly approved dedicated nonproduction frontend and backend at
  the intended commit, with synthetic users and separate PostgreSQL, Redis and
  storage. Do not change the existing production or other staging services.
- Configure only the dedicated LiveKit Cloud test project. Use matching frontend
  NEXT_PUBLIC_LIVEKIT_URL and backend media project; verify the production host
  is different without exposing credentials. Never copy production secrets.
- Verify NEXT_PUBLIC_API_URL and NEXT_PUBLIC_SOCKET_URL resolve exclusively to
  the intended test backend; verify actual deployment configuration and outbound
  requests including redirects, WebSockets, WebRTC and service workers. A trusted
  preview suffix does NOT prove that its API or media traffic is isolated.
- Disable real payments, withdrawals, production push, emails, marketing and
  other real-user delivery channels; do not restore production user data.
- Check Vercel/Railway costs and existing test capacity before provisioning.
  Existing staging backend is on audit/production-stability-admin-safety;
  inventory shows no LiveKit variables. Vercel project reports zero available
  custom environments. Do not reuse that backend or promote any preview.
- Use an independently controlled QA keystore (not the CI throwaway key or any
  production key); compare its public fingerprint with the production signer
  and confirm they differ. Keep all key material out of git, logs and chat.

Only after these checks, build internally from android/ with Java 17, SDK 36 and
Gradle 8.11.1. Supply VANTA_QA_KEYSTORE_PATH, VANTA_QA_KEYSTORE_PASSWORD,
VANTA_QA_KEY_ALIAS and VANTA_QA_KEY_PASSWORD securely outside source control.
Do not set any ANDROID_KEYSTORE_* or production signing variables.

    gradle --no-daemon -PvantaLiveQa=true -PvantaLiveQaOrigin=https://<approved-preview>-vanta-73db.vercel.app assembleLiveQa

Verify package/signature/manifest before installation on a controlled device.
Use the existing live-device-evidence.mjs collector, synthetic media, and
separate Android startup/recovery/audio-sync measurements. No production APK
release, public download, real payments or provider migration is authorized.


## Viewer recovery instrumentation
The opt-in live benchmark now records SDK signaling duration and the elapsed
time from SDK reconnecting to the first video presentation at or after
reconnected. Only viewer benchmark surfaces participate; local host previews
are excluded. Hidden tabs, stale callback generations, failed sessions and
superseded recoveries cannot be reported as successful recoveries. Unsupported
requestVideoFrameCallback remains unmeasured. One-shot observers are armed
on recovery and cleaned up on remount/visibility changes. Reports are local
and bounded to 20 recovery attempts. Presentation is not proof of fresh
incoming RTP, audio recovery, or time from physical network restoration.
Physical Android tests remain mandatory; no provider selection or startup
speedup is inferred from these diagnostics.

## Adaptive viewer A/B experiment
On a verified isolated preview, use the normal viewer URL with
`?liveBenchmark=1` for control and `?liveBenchmark=1&liveAdaptive=1` for the
candidate (new room/session per run). No default behavior changes. The candidate
disables SDK element-size adaptation only for the opt-in viewer room and sets
maximum requested simulcast quality on already-subscribed video publications.
It starts at medium, drops to low after two spaced poor readings or one lost
reading, upgrades one level after four spaced healthy readings, resets on
connection and visibility changes, and discards evidence across long gaps.
The SDK's local connection quality estimate is sampled at two-second intervals;
repeated estimates are not independent network measurements. Actual received
resolution depends on available layers and the server. Never changes audio,
subscription authorization, host capture settings or provider selection.
Local logs contain requested caps only, not actual decoded resolution.

Compare 30 randomized paired attempts on the same isolated host/viewer devices,
Wi-Fi and weak network (1.5 Mbps down / 0.8 Mbps up / 150 ms RTT / 2% loss),
with identical capture, scene and background state. Measure first presentation,
HD readiness, freezes, received frame rate/bitrate, audio continuity, recovery
after a 10-second outage, and 30-minute battery/thermal evidence. Include failed
attempts and distinguish SDK signaling from presented-frame recovery. Do not
claim superiority, release readiness or battery savings from policy unit tests.

## Host startup capture reuse A/B experiment
Use only the verified isolated app preview. Host control uses liveBenchmark=1;
candidate uses liveBenchmark=1&liveReuseCapture=1. Both require the existing
authenticated room creation, host token and SDK connection before publishing.
The candidate clones only enabled, live, explicitly requested preview sources,
then publishes with camera/microphone source labels. It does not request new
devices or grant roles. The originals stop only after both required publications
are verified. On error, stop owned clones and tear down the candidate room;
never automatically retry with reacquisition or a different provider after
publication failure. Ordinary host and guest publication paths remain unchanged
except for actual camera-enabled state and stale microphone handling.

The host preview now reconciles identical tracks rather than recreating a
MediaStream, listens to local publication and recovery events, and limits
fallback polling to twelve attempts per event. Measure capture-ready,
room-ready, token-ready, connected, publish-start, published and presented
frame separately. The host's local presentation is not remote viewer readiness.
The current experiment does not change token issuance or signaling retries.

Compare paired physical Android attempts with identical camera, mic, resolution,
network and user gestures. Verify both camera/microphone mute and unmute,
permission denial, camera-off audio-only broadcast, partial publication failure,
device interruption, network recovery, foreground/background, end-live and
hardware release indicators. Cloned externally supplied tracks may have
different SDK mute/restart behavior; do not enable the candidate by default
until all device lifecycle and privacy acceptance tests pass. Also measure
first remote presented frame, incoming audio, 30-minute thermal/battery data
and publication success, including failures. No claimed speedup before results.

## Automated capture lifecycle acceptance
The existing disposable loopback LiveKit/Chromium job now also runs three
alternating control/reuse pairs at the balanced profile. It transpiles the
actual frontend previewCaptureReuse helper for use in Chromium, with fake
camera and microphone inputs and synthetic host/viewer identities. No Cloud
credentials or application accounts are used. Both modes acquire a preview,
publish after joining, verify original capture tracks ended, verify remote
presented video and increasing incoming audio/video RTP byte counters,
exercise camera and microphone mute/unmute individually with remote publication
state checks, and require all observed original/clone/replacement tracks to
end after disconnect. Each room and browser context is disposed. Any failed
trial fails acceptance. The existing hosted benchmark is unchanged.

Reports distinguish preview capture and publication timings from remote media
observed after publication returns. The remote timings include publication
completion and observation scheduling; they are not exact first-arrival
measurements. The harness calls the SDK and shared clone helper directly, not
the full React application, so application cancellation, Android WebView
permissions, actual hardware release/privacy indicators and battery/thermal
behavior remain separate gates. Six loopback trials cannot establish a field
p95 or production speed improvement. Run the dedicated QA deployment and
paired physical device acceptance before default-enabling capture reuse.
