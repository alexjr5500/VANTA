# Private call redesign and video consent

## Behavior
- Direct voice calls remain voice-only until an authenticated server-side upgrade request is explicitly accepted by the other participant. Requests are tied to an answered call, exact participant pair, conversation, unique server-generated request ID, and a 30-second lifetime.
- Accepting the request changes the shared call mode; it does not acquire either camera. Each participant must separately turn on their own camera. Turning off one's camera stops its track and does not stop the peer's camera or interrupt audio.
- Decline, cancel, expiry, and failure do not end the voice call. Calls that terminate cannot be upgraded.
- Server ignores legacy unilateral media-update events and rejects SDP renegotiation on voice-only sessions. Initial voice offers and answers cannot establish a video media section, including a disabled section. Generic ICE signaling may not carry SDP. A repeated initial call ID cannot overwrite an existing session.
- Caller ICE buffering is released after the server acknowledges persistence and delivery of the initial offer, rather than assuming asynchronous socket event handlers complete in order.
- The full-screen incoming, outgoing, connecting, active, video and ended screens use existing light/dark tokens. Incoming and established calls can be minimized; audio remains mounted in the latter.
- Audio output selection is shown only where the browser actually exposes the output selection API. Native Android earpiece/speaker routing and a draggable self-preview are not part of this change.

## Deployment gates (do not deploy automatically)
1. Run CI and validate the additive, nullable CallSession columns on an isolated PostgreSQL instance. No production database reset.
2. Verify the new backend with the existing frontend and new frontend in staging, including initial calls from offline push, refusal, expiry, cancel, direct video, call history and both directions of upgrade. Older clients cannot perform voice-to-video upgrades using the obsolete signaling path: this is deliberate. Deploy compatible database migration first, then backend, then frontend; the new frontend expects the backend's call persistence acknowledgment.
3. On two physical Android devices and two browsers across distinct networks verify reliable TURN/ICE media, speaker/earpiece behavior, two-way audio, explicit camera permission, request cancellation/expiry, camera off/on independently, minimized audio and media cleanup on termination.
4. Observe actual production readiness and request merge/release approval before any live mutation, deployment, or signed APK build.

This is signaling-layer authorization plus first-party client media gating. Direct WebRTC media is peer-to-peer, not inspected by the signaling server. A modified client cannot obtain authorized voice-call video negotiation through this server, but the server is not a media relay and cannot inspect arbitrary out-of-band peer traffic.

If a signaling disconnect interrupts an in-flight request, the client fails closed and does not open a camera. Verify delivery and reconnect behavior on real devices before release.
