'use client';

import React, { useState, useRef, useCallback, useEffect, forwardRef, useImperativeHandle } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Upload, Image, Video, X, FileWarning, CheckCircle2, Loader2, Camera, Pencil, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { useAuth } from '@/context/AuthContext';
import { apiUpload } from '@/lib/apiClient';
import { apiDelete } from '@/lib/apiClient';
import PostImageEditor from './PostImageEditor';
import VideoTrimModal from '@/components/video/VideoTrimModal';
import type { VideoTrimResult } from '@/components/video/VideoTrimEditor';

import { christmasFrameSrc, supportsChristmasFrame } from '@/lib/christmasFrame';

const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/tiff', 'image/heic', 'image/heif'];
const ACCEPTED_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v'];
const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100MB (matches backend)
const MAX_IMAGE_SIZE = 15 * 1024 * 1024; // 15MB

const IMAGE_EXT_RE = /\.(jpe?g|png|gif|webp|avif|bmp|tiff?|heic|heif)$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)$/i;

/**
 * Classify a picked file by its real MIME type, falling back to the extension
 * only when the platform reports a missing or generic type (several Android
 * providers return "" or "application/octet-stream"). Never trusts the
 * extension when a trustworthy MIME type is already present.
 */
function normalizeMediaFile(file: File, kind: 'image' | 'video'): File {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const types: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
    webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', tif: 'image/tiff',
    tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heif',
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/x-m4v',
  };
  const expected = types[ext];
  if (!expected || (kind === 'image' ? !expected.startsWith('image/') : !expected.startsWith('video/'))) return file;
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  if ([...ACCEPTED_IMAGE_TYPES, ...ACCEPTED_VIDEO_TYPES].includes(mime)) return file;
  return new File([file], file.name, { type: expected, lastModified: file.lastModified });
}

function resolveMediaKind(file: File): 'image' | 'video' | 'unknown' {
  const mime = (file.type || '').toLowerCase();
  if (ACCEPTED_IMAGE_TYPES.includes(file.type)) return 'image';
  if (ACCEPTED_VIDEO_TYPES.includes(file.type)) return 'video';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  const name = file.name || '';
  if (IMAGE_EXT_RE.test(name)) return 'image';
  if (VIDEO_EXT_RE.test(name)) return 'video';
  return 'unknown';
}

export interface MediaFile {
  id: string;
  file: File;
  type: 'image' | 'video';
  url: string;
  name: string;
  size: number;
  progress: number;
  uploading: boolean;
  altText?: string;
  uploadedUrl?: string;
  uploadedId?: string;
  error?: string;
}

export interface MediaUploaderHandle {
  /** Open the native file picker, optionally filtered to images or videos. */
  openPicker: (kind?: 'image' | 'video') => void;
  /** Capture a photo with the existing native camera input. */
  openCamera: () => void;
  /** Add confirmed in-app gallery files through the normal validation/upload path. */
  addFiles: (files: File[]) => void;
}

interface MediaUploaderProps {
  onMediaChange: (media: MediaFile[]) => void;
  maxFiles?: number;
  storyMode?: boolean;
  openPickerOnMount?: boolean;
  className?: string;
  /** Hide the desktop drag & drop zone (mobile composers provide their own toolbar entry points). */
  hideDropZone?: boolean;
  /** Reference-style post attachments; story and other upload surfaces are unchanged. */
  composerPreview?: boolean;
  christmasFrame?: boolean;
  onEditingChange?: (editing: boolean) => void;
  disabled?: boolean;
}

const MediaUploader = forwardRef<MediaUploaderHandle, MediaUploaderProps>(function MediaUploader({ onMediaChange, maxFiles = 10, storyMode = false, openPickerOnMount = false, className, hideDropZone = false, composerPreview = false, christmasFrame = false, onEditingChange, disabled = false }, ref) {
  const [mediaFiles, setMediaFiles] = useState<MediaFile[]>([]);
  const [altId, setAltId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingMedia = mediaFiles.find(item => item.id === editingId);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const { token } = useAuth();
  const filesRef = useRef<MediaFile[]>([]);
  const abortControllers = useRef(new Map<string, AbortController>());
  const pickerOpenedRef = useRef(false);
  const [pendingTrimQueue, setPendingTrimQueue] = useState<{ file: File; id: string }[]>([]);
  const pendingTrimFile = pendingTrimQueue[0]?.file ?? null;

  useEffect(() => {
    if (!openPickerOnMount || pickerOpenedRef.current) return;
    pickerOpenedRef.current = true;
    const frame = window.requestAnimationFrame(() => fileInputRef.current?.click());
    return () => window.cancelAnimationFrame(frame);
  }, [openPickerOnMount]);

  const updateFiles = useCallback((files: MediaFile[]) => {
    filesRef.current = files;
    setMediaFiles(files);
  }, []);

  useEffect(() => {
    filesRef.current = mediaFiles;
    onMediaChange(mediaFiles);
  }, [mediaFiles, onMediaChange]);

  useEffect(() => () => {
    abortControllers.current.forEach(controller => controller.abort());
    filesRef.current.forEach(file => {
      URL.revokeObjectURL(file.url);
      // An uploaded asset still present when the parent unmounts was committed by
      // the parent flow (post/story). Explicit remove handles abandoned assets.
    });
  }, []);

  const validateFile = (file: File): string | null => {
    // Trust the browser MIME type first; only fall back to the extension when a
    // platform reports an empty/incorrect type (some Android providers do).
    const kind = resolveMediaKind(file);
    if (kind === 'image') {
      if (file.size > MAX_IMAGE_SIZE) return `Image exceeds ${MAX_IMAGE_SIZE / 1024 / 1024}MB limit`;
    } else if (kind === 'video') {
      if (file.size > MAX_FILE_SIZE) return `Video exceeds ${MAX_FILE_SIZE / 1024 / 1024}MB limit`;
    } else {
      return 'Unsupported file type. Please upload images or videos.';
    }
    return null;
  };

  const uploadFileToServer = useCallback(
    async (mediaFile: MediaFile) => {
      const fd = new FormData();
      fd.append('file', mediaFile.file);
      fd.append('category', storyMode ? 'story' : mediaFile.type === 'video' ? 'post-video' : 'post-image');
      const controller = new AbortController();
      abortControllers.current.set(mediaFile.id, controller);

      setMediaFiles((prev) =>
        prev.map((f) =>
          f.id === mediaFile.id ? { ...f, uploading: true, progress: 0, error: undefined } : f
        )
      );

      try {
        const result = await apiUpload<{ id: string; url: string }>(
          '/api/upload',
          fd,
          token ?? undefined,
          'POST',
          (percent) => {
            if (controller.signal.aborted || abortControllers.current.get(mediaFile.id) !== controller) return;
            setMediaFiles((prev) =>
              prev.map((f) =>
                f.id === mediaFile.id ? { ...f, progress: percent } : f
              )
            );
          },
          controller.signal
        );
        if (controller.signal.aborted || abortControllers.current.get(mediaFile.id) !== controller) {
          if (result.id) void apiDelete(`/api/upload/files/${result.id}`, token ?? undefined).catch(() => {});
          return;
        }
        setMediaFiles((prev) =>
          prev.map((f) =>
            f.id === mediaFile.id
              ? { ...f, progress: 100, uploading: false, uploadedUrl: result.url, uploadedId: result.id }
              : f
          )
        );
        abortControllers.current.delete(mediaFile.id);
      } catch (err) {
        if (controller.signal.aborted || abortControllers.current.get(mediaFile.id) !== controller) return;
        setMediaFiles((prev) =>
          prev.map((f) =>
            f.id === mediaFile.id
              ? { ...f, uploading: false, error: err instanceof Error ? err.message : 'Upload failed' }
              : f
          )
        );
        abortControllers.current.delete(mediaFile.id);
      }
    },
    [token, storyMode]
  );

  const processFiles = useCallback((files: FileList | File[]) => {
    const newFiles: MediaFile[] = [];
    const existingCount = mediaFiles.length;
    const videosForTrim: { file: File; id: string }[] = [];

    for (let i = 0; i < files.length; i++) {
      if (existingCount + newFiles.length >= maxFiles) break;
      const selectedFile = files[i];
      const detectedKind = resolveMediaKind(selectedFile);
      if (detectedKind === 'unknown') continue;
      const type = detectedKind;
      const file = normalizeMediaFile(selectedFile, type);

      if (type === 'video') {
        const error = validateFile(file);
        if (error) {
          // Surface invalid videos immediately with a VANTA-style error badge.
          newFiles.push({
            id: `media_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
            file,
            type,
            url: URL.createObjectURL(file),
            name: file.name,
            size: file.size,
            progress: 0,
            uploading: false,
            error,
          });
        } else {
          // Valid videos go through the shared time-trimmer before publishing.
          const id = `media_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`;
          // Reserve the selected slot while trimming; it cannot be published yet.
          newFiles.push({ id, file, type, url: URL.createObjectURL(file), name: file.name,
            size: file.size, progress: 0, uploading: true });
          videosForTrim.push({ file, id });
        }
        continue;
      }

      const error = validateFile(file);
      newFiles.push({
        id: `media_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        type,
        url: URL.createObjectURL(file),
        name: file.name,
        size: file.size,
        progress: 0,
        uploading: false,
        error: error ?? undefined,
      });
    }

    const updated = [...mediaFiles, ...newFiles];
    updateFiles(updated);
    if (!composerPreview) newFiles.filter(file => !file.error && !file.uploading).forEach(file => void uploadFileToServer(file));

    if (videosForTrim.length > 0) {
      setPendingTrimQueue((queue) => [...queue, ...videosForTrim]);
    }
  }, [mediaFiles, maxFiles, updateFiles, uploadFileToServer, composerPreview]);

  const retryUpload = useCallback((id: string) => {
    const target = mediaFiles.find((f) => f.id === id);
    if (target) {
      uploadFileToServer(target);
    }
  }, [mediaFiles]);

  // ---- Shared video trimming -----------------------------------------------
  // Videos selected by the user aren't uploaded as-is: they pass through the
  // reusable <VideoTrimModal /> (which powers Reels, Posts, Stories and Chat
  // with the exact same trimmer UI + real re-encode engine).
  // Only the trimmed file is uploaded, so what is published actually contains
  // the selected time range — never timestamps over the full original.

  const handleTrimConfirm = useCallback(
    (result: VideoTrimResult) => {
      const target = pendingTrimQueue[0];
      if (!target) return;
      setPendingTrimQueue((queue) => queue.slice(1));
      const trimmed: MediaFile = {
        id: target.id,
        file: result.file,
        type: 'video',
        url: URL.createObjectURL(result.file),
        name: result.file.name,
        size: result.file.size,
        progress: 0,
        uploading: false,
      };
      const previous = filesRef.current.find(item => item.id === target.id);
      if (!previous) { URL.revokeObjectURL(trimmed.url); return; }
      URL.revokeObjectURL(previous.url);
      const error = validateFile(result.file);
      if (error) { trimmed.error = error; }
      setMediaFiles((prev) => {
        const next = prev.map(item => item.id === target.id ? trimmed : item);
        filesRef.current = next;
        return next;
      });
      if (!error && !composerPreview) void uploadFileToServer(trimmed);
    },
    [pendingTrimQueue, uploadFileToServer, composerPreview]
  );

  const handleTrimCancel = useCallback(() => {
    const target = pendingTrimQueue[0];
    if (!target) return;
    const previous = filesRef.current.find(item => item.id === target.id);
    if (previous) URL.revokeObjectURL(previous.url);
    setMediaFiles(prev => prev.filter(item => item.id !== target.id));
    setPendingTrimQueue(queue => queue.slice(1));
  }, [pendingTrimQueue]);

  const removeFile = useCallback((id: string) => {
    setPendingTrimQueue(queue => queue.filter(item => item.id !== id));
    abortControllers.current.get(id)?.abort();
    abortControllers.current.delete(id);
    setMediaFiles((prev) => {
      const file = prev.find((f) => f.id === id);
      if (file) {
        URL.revokeObjectURL(file.url);
        if (file.uploadedId) void apiDelete(`/api/upload/files/${file.uploadedId}`, token ?? undefined).catch(() => {});
      }
      const updated = prev.filter((f) => f.id !== id);
      return updated;
    });
  }, [token]);

  const closeEditor = useCallback(() => {
    setEditingId(null);
    onEditingChange?.(false);
  }, [onEditingChange]);

  const saveEditedImage = (file: File) => {
    const target = filesRef.current.find(item => item.id === editingId);
    if (!target || target.type !== 'image' || disabled) { closeEditor(); return; }
    if (file === target.file) { closeEditor(); return; }
    const error = validateFile(file);
    if (error) throw new Error(error);
    // A new identity prevents late callbacks from replacing the edited image.
    const replacement: MediaFile = {
      id: 'media_edit_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9),
      file, name: file.name, type: 'image', size: file.size, altText: target.altText,
      url: URL.createObjectURL(file), progress: 0, uploading: !composerPreview,
    };
    abortControllers.current.get(target.id)?.abort();
    abortControllers.current.delete(target.id);
    updateFiles(filesRef.current.map(item => item.id === target.id ? replacement : item));
    URL.revokeObjectURL(target.url);
    if (target.uploadedId) void apiDelete(`/api/upload/files/${target.uploadedId}`, token ?? undefined).catch(() => {});
    if (!composerPreview) void uploadFileToServer(replacement);
    closeEditor();
  };

  const moveAttachment = (id: string, delta: number) => {
    setMediaFiles(previous => {
      const index = previous.findIndex(item => item.id === id);
      const nextIndex = index + delta;
      if (index < 0 || nextIndex < 0 || nextIndex >= previous.length) return previous;
      const next = [...previous];
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      return next;
    });
  };

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files.length > 0) {
      processFiles(e.dataTransfer.files);
    }
  }, [processFiles]);

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      processFiles(e.target.files);
      e.target.value = '';
    }
  }, [processFiles]);

  const openPicker = useCallback((kind?: 'image' | 'video') => {
    const input = fileInputRef.current;
    if (!input) return;
    input.accept = kind === 'image'
      ? ACCEPTED_IMAGE_TYPES.join(',')
      : kind === 'video'
        ? ACCEPTED_VIDEO_TYPES.join(',')
        : [...ACCEPTED_IMAGE_TYPES, ...ACCEPTED_VIDEO_TYPES].join(',');
    input.click();
  }, []);

  /** Launch the device camera (mobile/PWA) and return the capture through the SAME
   *  upload/file pipeline as gallery selection. Falls back to the file picker on
   *  desktop browsers that lack camera capture support. */
  const openCamera = useCallback(() => {
    cameraInputRef.current?.click();
  }, []);

  const handleCameraCapture = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      processFiles(e.target.files);
    }
    e.target.value = '';
  }, [processFiles]);

  useImperativeHandle(ref, () => ({ openPicker, openCamera, addFiles: processFiles }), [openPicker, openCamera, processFiles]);

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  };

  // Single-file flows (the post composer) show one large featured preview
  // instead of the compact grid so the media itself is the visual focus.
  const featuredPreview = !storyMode && (maxFiles === 1 || (composerPreview && mediaFiles.length === 1));

  return (
    <div className={cn('space-y-3', className)}>
      <input
        ref={fileInputRef}
        type="file"
        accept={[...ACCEPTED_IMAGE_TYPES, ...ACCEPTED_VIDEO_TYPES].join(',')}
        multiple={!storyMode && maxFiles > 1}
        className="hidden"
        onChange={handleFileSelect}
        aria-hidden="true"
      />
      {/* Camera capture — opens the native device camera on mobile/PWA; the
          captured photo/video returns through the same pipeline as gallery media. */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*,video/*"
        capture="environment"
        className="hidden"
        onChange={handleCameraCapture}
        aria-hidden="true"
      />
      {/* Drop zone */}
      {!storyMode && !hideDropZone && <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={cn(
          'relative cursor-pointer rounded-2xl border-2 border-dashed p-8 text-center transition-all duration-200',
          isDragging
            ? 'border-theme-accent-classic bg-theme-accent-classic/5 shadow-[0_0_30px_rgba(255,0,127,0.1)]'
            : 'border-white/[0.08] hover:border-white/[0.15] hover:bg-white/[0.02]'
        )}
        role="button"
        tabIndex={0}
        aria-label="Upload media files"
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click(); }}
      >
        <div className="flex flex-col items-center gap-2">
          <div className={cn(
            'w-12 h-12 rounded-2xl flex items-center justify-center transition-all',
            isDragging ? 'bg-theme-accent-classic/20 scale-110' : 'bg-white/[0.05]'
          )}>
            <Upload size={22} className={isDragging ? 'text-theme-accent-classic' : 'text-gray-400'} />
          </div>
          <div>
            <p className="text-sm font-medium text-white">
              {isDragging ? 'Drop files here' : 'Drag & drop or click to upload'}
            </p>
            <p className="text-[11px] text-gray-500 mt-1">
              Images (jpg, png, webp) up to 15MB &bull; Videos (mp4, webm) up to 100MB
            </p>
          </div>
          <div className="flex items-center gap-3 mt-1">
            <button type="button" onClick={openCamera} aria-label="Open camera to capture media" className="flex items-center gap-1.5 text-[10px] text-theme-accent-classic bg-theme-accent-classic/10 px-2.5 py-1 rounded-full transition hover:bg-theme-accent-classic/20">
              <Camera size={11} /> Camera
            </button>
            <span className="flex items-center gap-1.5 text-[10px] text-gray-500 bg-white/[0.04] px-2.5 py-1 rounded-full">
              <Image size={11} /> Photo
            </span>
            <span className="flex items-center gap-1.5 text-[10px] text-gray-500 bg-white/[0.04] px-2.5 py-1 rounded-full">
              <Video size={11} /> Video
            </span>
          </div>
        </div>
      </div>}

      {storyMode && mediaFiles.length === 0 && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.04] px-4 py-2.5 text-xs font-medium text-white/70 transition hover:bg-white/[0.08] hover:text-white"
          >
            <Upload size={15} />
            Choose photo or video
          </button>
          <button
            type="button"
            onClick={openCamera}
            className="flex items-center gap-2 rounded-lg border border-theme-accent-classic/30 bg-theme-accent-classic/10 px-4 py-2.5 text-xs font-medium text-theme-accent-light transition hover:bg-theme-accent-classic/20"
          >
            <Camera size={15} />
            Camera
          </button>
        </div>
      )}

      {/* Media previews */}
      {mediaFiles.length > 0 && (
        <div className="grid grid-cols-2  gap-2">
          <AnimatePresence mode="popLayout">
            {mediaFiles.map((media, index) => (
               <motion.div
                key={media.id}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                layout
                className={cn(
                  'relative overflow-hidden border',
                  storyMode
                    ? 'mx-auto aspect-[9/16] w-full max-w-[240px] rounded-xl'
                    : featuredPreview
                      ? 'col-span-2 rounded-2xl bg-[var(--surface)]'
                      : 'aspect-square rounded-xl',
                  media.error ? 'border-red-500/30' : 'border-white/[0.06]'
                )}
              >
                {media.type === 'image' ? (
                  <div className={cn("relative grid w-full place-items-center", !featuredPreview && !storyMode && "h-full")}>
                    <img
                    src={resolveMediaUrl(media.url)}
                    alt={media.name}
                    loading="lazy"
                    className={cn(
                      storyMode || featuredPreview
                        ? 'max-h-[340px] w-full object-contain'
                        : 'h-full w-full object-contain'
                    )}
                  />
                    {christmasFrame && supportsChristmasFrame(media.file) && <img src={christmasFrameSrc} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />}
                  </div>
                ) : (
                  <video
                    src={resolveMediaUrl(media.url)}
                    className={cn(
                      storyMode || featuredPreview
                        ? 'max-h-[340px] w-full object-contain'
                        : 'h-full w-full object-contain'
                    )}
                    muted
                    playsInline
                    preload="metadata"
                  />
                )}

                {/* Overlay gradient */}
                {!composerPreview && <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/30" />}

                {composerPreview && media.type === 'image' && !media.error && /^(image\/jpeg|image\/png|image\/webp)$/.test(media.file.type) && (
                  <button type="button" disabled={disabled || Boolean(editingId)} onClick={() => { setEditingId(media.id); onEditingChange?.(true); }}
                    aria-label={`Edit ${media.name}`} className="absolute left-2 top-2 flex min-h-11 items-center gap-1.5 rounded-full bg-black/70 px-3 text-sm font-semibold text-white disabled:opacity-40">
                    <Pencil size={16} /> Edit
                  </button>
                )}

                {composerPreview && <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-1">
                  {media.type === 'image' ? <button type="button" disabled={disabled} onClick={() => setAltId(media.id)} aria-label={`Describe photo ${index + 1}`} className="min-h-10 rounded-full bg-black/75 px-3 text-xs font-bold text-white">ALT{media.altText ? ' ✓' : ''}</button> : <span className="rounded-full bg-black/75 px-2 py-1 text-xs text-white">Reel</span>}
                  <span className="rounded-full bg-black/75 px-2 py-1 text-xs text-white">{index + 1}/{mediaFiles.length}</span>
                </div>}

                {/* Error badge */}
                {media.error && (
                  <div className="absolute top-2 left-2 flex items-center gap-1 bg-red-500/80 text-white text-[9px] px-2 py-0.5 rounded-full">
                    <FileWarning size={10} />
                    Error
                  </div>
                )}

                {/* File type badge */}
                {!composerPreview && <div className="absolute top-2 right-2 bg-black/60 backdrop-blur-sm text-[10px] text-white px-2 py-0.5 rounded-full flex items-center gap-1">
                  {media.type === 'image' ? <Image size={10} /> : <Video size={10} />}
                  {media.type === 'image' ? 'Photo' : 'Video'}
                </div>}

                {/* Progress bar */}
                {media.uploading && (
                  <div role="progressbar" aria-label={`Uploading ${media.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={media.progress} className="absolute bottom-0 left-0 right-0 h-1 bg-white/[0.1]">
                    <motion.div
                      className="h-full bg-gradient-to-r from-theme-accent-classic to-[#c8c8cc]"
                      initial={{ width: 0 }}
                      animate={{ width: `${media.progress}%` }}
                      transition={{ duration: 0.3 }}
                    />
                  </div>
                )}

                {/* Completed indicator */}
                {!composerPreview && media.progress === 100 && !media.error && (
                  <div className="absolute bottom-2 left-2 flex items-center gap-1 bg-emerald-500/80 text-white text-[9px] px-2 py-0.5 rounded-full">
                    <CheckCircle2 size={10} />
                    Ready
                  </div>
                )}

                {/* Action buttons */}
                <div className={cn('absolute right-2 flex items-center gap-1.5', composerPreview ? 'top-2' : 'bottom-2')}>
                  {media.error && !composerPreview && (
                    <button
                      disabled={disabled || Boolean(editingId)}
                      onClick={(e) => { e.stopPropagation(); retryUpload(media.id); }}
                      className="bg-theme-accent-classic/80 backdrop-blur-sm rounded-lg px-2 py-1 text-[10px] font-medium text-white hover:bg-theme-accent-bright transition"
                    >
                      Retry
                    </button>
                  )}
                  <button
                    disabled={disabled || Boolean(editingId)}
                    onClick={(e) => { e.stopPropagation(); removeFile(media.id); }}
                    className={cn('grid place-items-center bg-black/60 text-white hover:bg-black/80 transition', composerPreview ? 'h-11 w-11 rounded-full' : 'rounded-lg p-1.5 backdrop-blur-sm')}
                    aria-label={`Remove ${media.name}`}
                  >
                    <X size={composerPreview ? 20 : 12} />
                  </button>
                </div>

                {/* File name */}
                {!composerPreview && <div className="absolute bottom-8 left-2 right-2">
                  <p className="text-[10px] text-white/70 truncate drop-shadow-lg">
                    {media.name}
                  </p>
                </div>}
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      {composerPreview && mediaFiles.length > 1 && <div className="space-y-1" aria-label="Attachment order">
        {mediaFiles.map((media, index) => <div key={media.id} className="flex min-w-0 items-center gap-1 rounded-lg border border-[var(--border)] px-2">
          <span className="min-w-0 flex-1 truncate text-xs">{index + 1}. {media.name}</span>
          <button type="button" disabled={disabled || index === 0} onClick={() => moveAttachment(media.id, -1)} aria-label={`Move attachment ${index + 1} earlier`} className="grid h-11 w-11 place-items-center text-theme-accent-base disabled:opacity-30"><ChevronLeft size={20} /></button>
          <button type="button" disabled={disabled || index === mediaFiles.length - 1} onClick={() => moveAttachment(media.id, 1)} aria-label={`Move attachment ${index + 1} later`} className="grid h-11 w-11 place-items-center text-theme-accent-base disabled:opacity-30"><ChevronRight size={20} /></button>
        </div>)}
      </div>}
      {composerPreview && altId && mediaFiles.some(media => media.id === altId) && <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3" aria-label="Photo description">
        <label className="block text-sm font-semibold" htmlFor="post-photo-alt">Describe this image</label>
        <p className="my-1 text-xs text-[var(--text-muted)]">Help people using screen readers understand the photo.</p>
        <textarea id="post-photo-alt" disabled={disabled} maxLength={1000} rows={4} value={mediaFiles.find(media => media.id === altId)?.altText || ''} onChange={event => { const value = event.target.value; setMediaFiles(previous => previous.map(media => media.id === altId ? { ...media, altText: value } : media)); }} className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-sm" />
        <div className="flex items-center justify-between"><span className="text-xs text-[var(--text-muted)]">{mediaFiles.find(media => media.id === altId)?.altText?.length || 0}/1000</span><button type="button" onClick={() => setAltId(null)} className="min-h-10 rounded-full bg-theme-accent-base px-4 text-sm font-bold text-black">Done</button></div>
      </section>}

      {/* Upload all complete message */}
      {!composerPreview && mediaFiles.length > 0 && mediaFiles.every((f) => f.progress === 100 && !f.error) && (
        <p className="text-[11px] text-emerald-400/80 text-center">
          {mediaFiles.length} file{mediaFiles.length !== 1 ? 's' : ''} uploaded successfully
        </p>
      )}

      {editingMedia && <PostImageEditor key={editingMedia.id} file={editingMedia.file} onCancel={closeEditor} onSave={saveEditedImage} />}

      {/* Shared video trimmer — same UI for Posts and Stories */}
      <VideoTrimModal
        maxDurationSeconds={storyMode ? 120 : undefined}
        open={pendingTrimQueue.length > 0}
        file={pendingTrimFile}
        onClose={handleTrimCancel}
        onConfirm={handleTrimConfirm}
        title={storyMode ? 'Trim Story Video' : 'Trim Video'}
        subtitle="Preview and trim the timeline before it's added"
        confirmLabel="Use this video"
        trimActionLabel="Trim & Preview"
      />
    </div>
  );
});

export default MediaUploader;
