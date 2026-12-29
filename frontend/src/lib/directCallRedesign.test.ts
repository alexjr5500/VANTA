import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const hook = read('src/lib/hooks/useChatCalls.ts');
const overlay = read('src/components/messages/ChatCallOverlay.tsx');
const layout = read('src/components/AppLayout.tsx');
const history = read('src/app/settings/chat/history/page.tsx');

describe('Direct call redesign contracts', () => {
  it('exposes recovery state and clears its timer on teardown', () => {
    expect(hook).toContain("state === 'disconnected'");
    expect(hook).toContain('setReconnecting(true)');
    expect(hook).toContain('setTimeout(failConnection, 15000)');
    expect(hook).toContain('clearTimeout(disconnectTimerRef.current)');
    expect(layout).toContain('reconnecting={chatCalls.reconnecting}');
  });
  it('does not reset elapsed time on reconnect or log a duration before connection', () => {
    expect(hook).toContain('if (!activeAtRef.current) activeAtRef.current = Date.now()');
    expect(hook).toContain('activeAtRef.current ? Math.max(0, Math.floor((Date.now() - activeAtRef.current) / 1000)) : 0');
  });
  it('keeps call controls stable and surfaces connection state', () => {
    expect(overlay.indexOf('function ControlIconButton')).toBeLessThan(overlay.indexOf('export default function ChatCallOverlay'));
    expect(overlay).toContain('Reconnecting…');
    expect(overlay).toContain('aria-live="polite"');
    expect(overlay).toContain('disabled={cameraBusy}');
  });
  it('uses authenticated call history and actual status filters', () => {
    expect(history).toContain("'/api/calls/history', token");
    expect(history).toContain('Filter call history');
    expect(history).toContain("item.status === 'EXPIRED' || item.status === 'MISSED'");
  });
});


describe('Voice call stabilization contracts', () => {
  it('retains early ICE and rejects stale signaling', () => {
    expect(hook).toContain('if (!pc || pc.remoteDescription === null || pc.signalingState');
    expect(hook).toContain('pendingCandidatesRef.current.length < 256');
    expect(hook).toContain('session.peerId !== payload.from');
    expect(hook).toContain('if (sessionRef.current?.callId === payload.callId) return;');
    expect(hook).toContain('if (answerInFlightRef.current === pc) return;');
  });
  it('bounds connecting state and releases old peer handlers', () => {
    expect(hook).toContain("Could not establish the call connection.");
    expect(hook).toContain('closingPeer.ontrack = null');
    expect(hook).toContain('closingPeer.onicecandidate = null');
    expect(hook).toContain('mediaSetupRef.current = null');
  });
  it('uses existing call theme colors instead of purple backgrounds', () => {
    for (const color of ['#302044', '#0b0b13', '#3f255d', '#a78bfa', '#8b5cf6']) expect(overlay).not.toContain(color);
    expect(overlay).toContain('bg-[var(--background)]');
  });
});


describe('Video call stabilization contracts', () => {
  it('answers offers based on SDP type, not original caller role', () => {
    expect(hook).toContain("if (description.type === 'answer')");
    expect(hook).toContain("if (description.type !== 'offer') return");
    expect(hook).toContain("type: 'rollback'");
    expect(hook).not.toContain('const amCaller = session.callerId');
  });
  it('requires a real sender replacement, preserves audio and releases camera', () => {
    expect(hook).toContain('await sender.replaceTrack(replacement)');
    expect(hook).toContain("constraints.deviceId = { exact: target.deviceId }");
    expect(hook).toContain('old.stop(); released = true');
    expect(hook).toContain("track.enabled = false; track.stop(); stream.removeTrack(track)");
  });
  it('keeps live video muted with no native controls and audio independent', () => {
    expect(overlay).toContain('controls={false}');
    expect(overlay).toContain('webkit-media-controls-start-playback-button');
    expect(overlay).toContain('remoteStream && remoteVideoLive');
    expect(overlay).toContain('<RemoteAudio stream={remoteStream} audioRef={audioRef} />');
  });
});


describe('Video upgrade acceptance contract', () => {
  it('waits for a remote answer before announcing an upgraded call', () => {
    expect(hook).toContain('const accepted = await new Promise<boolean>');
    expect(hook).toContain('pending.finish(false), 12000');
    expect(hook).toContain('videoAnswerRef.current.finish(true)');
    expect(hook).toContain('videoAnswerRef.current?.finish(false)');
  });
});

describe('Video request privacy and independent camera controls', () => {
  it('requests server consent instead of capturing from voice mode', () => {
    expect(hook).toContain("if (session.type === 'voice') { requestVideoUpgrade(); return; }");
    expect(hook).toContain("session.type !== 'video' || !stream || !pc");
    expect(hook).toContain("call:video-upgrade-request");
    expect(hook).toContain("call:video-upgrade-resolve");
    expect(hook).not.toContain("socket.on('call_media_updated'");
  });
  it('requires an explicit local acceptance on the receiving device and never captures automatically', () => {
    const resolve = hook.slice(hook.indexOf('const onVideoUpgradeResolved'), hook.indexOf('const onUpgradeSocketDisconnect'));
    expect(resolve).toContain('prompt.requestId !== payload.requestId');
    expect(resolve).toContain('acceptedUpgradeRef.current !== payload.requestId');
    expect(resolve).toContain('setIsCamOn(false)');
    expect(resolve).not.toContain('requestCameraTrack');
    expect(resolve).not.toContain('enableVideo');
  });
  it('renders actionable request and decline controls and keeps audio mounted when minimized', () => {
    expect(overlay).toContain("onResolveVideoUpgrade('accept')");
    expect(overlay).toContain("onResolveVideoUpgrade('decline')");
    expect(overlay).toContain("onResolveVideoUpgrade('cancel')");
    expect(overlay.indexOf('<RemoteAudio')).toBeLessThan(overlay.indexOf('{minimized && connected'));
  });
});
