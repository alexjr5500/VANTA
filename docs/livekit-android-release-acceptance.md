# Android live-stream release acceptance — PR #359

The native production app is an HTTPS WebView for the production origin. Its manifest declares camera, microphone, internet and audio settings permissions; MainActivity restricts WebRTC capture to the configured trusted origin and queues overlapping Android permission requests. A compile check or desktop Chromium run is not Android streaming verification.

## Isolated test setup
- Use two Android devices or one Android device plus a desktop control viewer. Use a dedicated isolated frontend/backend and separate LiveKit project, with synthetic test accounts and no real payments. A VANTA-owned HTTPS preview may be used with the existing **internal test-only** debug origin option. Verify the preview API/media targets are nonproduction before opening it. Do not build or publish a production APK from this PR; the release variant always points to production.
- Record PR SHA, app version, device models, Android/WebView versions, network type, and test time. Do not record authentication tokens, real accounts or private camera footage.

## Required device evidence
| Scenario | Expected result |
|---|---|
| First host broadcast, permissions accepted | Camera and microphone capture; viewer decodes moving video and hears test tone |
| Camera denied / microphone denied separately | Clear recoverable state; no unauthorized capture |
| Retry after granting permissions | Host starts and viewer receives media |
| Switch camera, mute/unmute | Correct track changes; no unexpected capture |
| Viewer reconnect after airplane mode or Wi-Fi/cellular switch | Authorized media resumes without duplicate membership |
| Guest promotion and demotion | Approved guest publishes; demoted guest returns subscribe-only |
| Ban during broadcast | Removed viewer loses media, old credential cannot reconnect |
| Background/foreground and WebView recovery | Media and roster recover or session ends cleanly |
| End broadcast | Viewer disconnects; host capture stops; no new media token |

Record pass/fail and sanitized evidence for every scenario; unresolved cases block release. An internal preview APK is not the requested production APK and must not be distributed as one. Actual Android device verification remains pending until these tests have run.
