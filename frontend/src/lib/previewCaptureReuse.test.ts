import { describe, expect, it, vi } from 'vitest';
import { cloneRequestedPreviewTracks, stopPreviewClones } from './previewCaptureReuse';

function fakeTrack(kind:'video'|'audio', enabled=true, readyState:'live'|'ended'='live') {
  const copy = {kind,enabled,readyState,stop:vi.fn()} as unknown as MediaStreamTrack;
  const original = {kind,enabled,readyState,stop:vi.fn(),clone:vi.fn(()=>copy)} as unknown as MediaStreamTrack;
  return {original,copy};
}
function stream(video:MediaStreamTrack[],audio:MediaStreamTrack[]) {
  return {getVideoTracks:()=>video,getAudioTracks:()=>audio} as unknown as MediaStream;
}

describe('verified preview capture reuse', () => {
  it('clones the requested camera and mic without stopping preview originals', () => {
    const v=fakeTrack('video'), a=fakeTrack('audio');
    const result=cloneRequestedPreviewTracks(stream([v.original],[a.original]),{camera:true,microphone:true});
    expect(result).toEqual([{source:'camera',track:v.copy},{source:'microphone',track:a.copy}]);
    expect(v.original.stop).not.toHaveBeenCalled();
    expect(a.original.stop).not.toHaveBeenCalled();
    stopPreviewClones(result);
    expect(v.copy.stop).toHaveBeenCalledOnce();
    expect(a.copy.stop).toHaveBeenCalledOnce();
  });
  it('does not clone a disabled or unrequested camera', () => {
    const v=fakeTrack('video',false), a=fakeTrack('audio');
    expect(cloneRequestedPreviewTracks(stream([v.original],[a.original]),{camera:false,microphone:true})).toEqual([{source:'microphone',track:a.copy}]);
    expect(v.original.clone).not.toHaveBeenCalled();
    expect(()=>cloneRequestedPreviewTracks(stream([v.original],[]),{camera:true,microphone:false})).toThrow();
  });
  it('releases a camera clone when the requested microphone has ended', () => {
    const v=fakeTrack('video'), a=fakeTrack('audio',true,'ended');
    expect(()=>cloneRequestedPreviewTracks(stream([v.original],[a.original]),{camera:true,microphone:true})).toThrow();
    expect(v.copy.stop).toHaveBeenCalledOnce();
    expect(v.original.stop).not.toHaveBeenCalled();
    expect(a.original.clone).not.toHaveBeenCalled();
  });
  it('rejects ambiguous, missing and wrong-kind capture tracks', () => {
    const v=fakeTrack('video'), a=fakeTrack('audio');
    for(const media of [undefined,stream([],[]),stream([v.original,v.original],[]),stream([a.original],[])]) {
      expect(()=>cloneRequestedPreviewTracks(media,{camera:true,microphone:false})).toThrow();
    }
    expect(v.original.clone).not.toHaveBeenCalled();
  });
  it('refuses an alias of the original and does not stop the original', () => {
    const v=fakeTrack('video');
    vi.mocked(v.original.clone).mockReturnValue(v.original);
    expect(()=>cloneRequestedPreviewTracks(stream([v.original],[]),{camera:true,microphone:false})).toThrow();
    expect(v.original.stop).not.toHaveBeenCalled();
  });
  it('cleans up a non-live clone and continues cleanup if a stop fails', () => {
    const v=fakeTrack('video'), a=fakeTrack('audio');
    Object.defineProperty(v.copy,'readyState',{value:'ended'});
    expect(()=>cloneRequestedPreviewTracks(stream([v.original],[]),{camera:true,microphone:false})).toThrow();
    expect(v.copy.stop).toHaveBeenCalledOnce();
    vi.mocked(v.copy.stop).mockImplementation(()=>{throw Error('stop failed');});
    stopPreviewClones([{source:'camera',track:v.copy},{source:'microphone',track:a.copy}]);
    expect(a.copy.stop).toHaveBeenCalledOnce();
  });
});
