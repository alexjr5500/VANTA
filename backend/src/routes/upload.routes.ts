import { NextFunction, Request, Response, Router } from "express";
import { authenticateJWT } from "../middleware/auth.middleware";
import { sendError } from "../utils/api-error";
import {
  upload,
  uploadImage,
  uploadVideo,
  uploadAvatarMulter,
  uploadBannerMulter,
  uploadPersonalAvatar,
  uploadPersonalBanner,
  uploadThumbnail,
  uploadChunk,
} from "../services";
import {
  uploadFile,
  uploadMultipleFiles,
  uploadAvatar,
  uploadBanner,
  uploadProfileMedia,
  uploadStreamThumbnail,
  uploadGroupAvatar,
  uploadChannelAvatar,
  uploadCommunityAvatar,
  uploadCommunityBanner,
  uploadEntityAvatar,
  linkUploadedFile,
  uploadMessageAttachment,
  deleteUploadedFile,
  getUserFiles,
  uploadReel,
  uploadReelWithThumbnail,
} from "../controllers/upload.controller";
import {
  initChunkUpload,
  uploadChunkPart,
  getChunkUploadState,
  completeChunkUpload,
  abortChunkUpload,
  failChunkUpload,
} from "../controllers/upload-chunk.controller";

const router = Router();

const handleUploadError = (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  // Route-level upload failures go through the same normalized error layer as
  // the rest of the API so clients always see { error, code }.
  sendError(res, err, { diagnostic: { action: "upload" } });
};

router.use(authenticateJWT);

// ============================================================================
// GENERIC UPLOADS
// ============================================================================

// Single file upload (images, videos, audio, documents)
router.post("/", upload.single("file"), uploadFile);

// Multiple file upload (max 10 files)
router.post("/multiple", upload.array("files", 10), uploadMultipleFiles);

// ============================================================================
// PROFILE UPLOADS
// ============================================================================

// Personal avatar upload (5MB max; images or short clips)
router.post("/avatar", uploadPersonalAvatar.single("avatar"), uploadAvatar);

// Personal banner upload (10MB max; images or short clips)
router.post("/banner", uploadPersonalBanner.single("banner"), uploadBanner);

// Profile media upload
router.post("/profile-media", uploadImage.single("media"), uploadProfileMedia);

// ============================================================================
// TEMPORARY ENTITY AVATAR (CREATE GROUP / CREATE CHANNEL)
// ============================================================================

// Temporary Group/Channel photo while the create modal is open. NEVER touches
// the user's profile picture — it is an isolated, non-profile asset that is
// either linked to the created Group/Channel (POST /link) or deleted on cancel.
router.post("/entity-avatar", uploadAvatarMulter.single("avatar"), uploadEntityAvatar);

// Bind a temporary entity avatar to the Group/Channel it was created for.
router.post("/link", linkUploadedFile);

// ============================================================================
// LIVE STREAM UPLOADS
// ============================================================================

// Live stream thumbnail (5MB max, images only)
router.post("/thumbnail", uploadThumbnail.single("thumbnail"), uploadStreamThumbnail);

// ============================================================================
// GROUP / CHANNEL / COMMUNITY UPLOADS
// ============================================================================

// Group avatar
router.post("/groups/:id/avatar", uploadAvatarMulter.single("avatar"), uploadGroupAvatar);

// Channel avatar
router.post("/channels/:id/avatar", uploadAvatarMulter.single("avatar"), uploadChannelAvatar);

// Community avatar
router.post("/communities/:id/avatar", uploadAvatarMulter.single("avatar"), uploadCommunityAvatar);

// Community banner
router.post("/communities/:id/banner", uploadBannerMulter.single("banner"), uploadCommunityBanner);

// ============================================================================
// VERIFICATION DOCUMENTS
// ============================================================================

// Verification submission is under maintenance; reject before multipart storage.
router.post("/verification", (_req, res) => {
  res.status(503).json({
    code: "VERIFICATION_UNDER_MAINTENANCE",
    error: "Verification is temporarily under maintenance. Please try again later.",
  });
});

// ============================================================================
// MESSAGE ATTACHMENTS
// ============================================================================

// Message attachment upload
router.post("/message", upload.single("file"), uploadMessageAttachment);

// ============================================================================
// RESUMABLE / CHUNKED UPLOADS (large Stories, Reels, attachments)
// ============================================================================

// Create a resumable upload session. Declared sizes/types are validated here so
// oversized or disallowed files fail fast before any bytes are transferred.
router.post("/chunk/init", initChunkUpload);

// Stream one part of the file. The chunk multer stages the part at
// `.chunks/<sessionId>/<index>.part` without a MIME filter (parts are opaque
// byte slices); bounds/sizes are validated per-session in the controller.
router.post("/chunk/part", uploadChunk.single("chunk"), uploadChunkPart);

// Report which parts have already arrived — used by the client to resume an
// interrupted transfer instead of restarting from zero.
router.get("/chunk/:sessionId", getChunkUploadState);

// Reassemble + persist through the existing upload pipeline, then finalize.
router.post("/chunk/complete", completeChunkUpload);

// Abort/cancel an active session (removes staged parts).
router.post("/chunk/:sessionId/abort", abortChunkUpload);

// Mark a session FAILED when a workflow error prevented completion.
router.post("/chunk/:sessionId/fail", failChunkUpload);

// ============================================================================
// REELS
// ============================================================================

// Reel upload (video only, 100MB max)
router.post("/reel", uploadVideo.single("video"), uploadReel);

// Reel upload with thumbnail (multipart: video + thumbnail)
router.post(
  "/reel/with-thumbnail",
  upload.fields([
    { name: "video", maxCount: 1 },
    { name: "thumbnail", maxCount: 1 },
  ]),
  uploadReelWithThumbnail
);

// ============================================================================
// FILE MANAGEMENT
// ============================================================================

// Get user's uploaded files
router.get("/files", getUserFiles);

// Delete a file
router.delete("/files/:fileId", deleteUploadedFile);

// Multer forwards parsing/limit/filter failures here. Without this middleware,
// clients receive an HTML 500 response and cannot present a useful retry error.
router.use(handleUploadError);

export default router;