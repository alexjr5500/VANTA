import { downloadPreference, prepareDownload } from '../controllers/media-download.controller';
import { Router } from "express";
import { offlineReelAction } from "../controllers/offline-action.controller";
import { authenticateJWT, optionallyAuthenticateJWT } from "../middleware/auth.middleware";
import {
  getReels,
  getReelById,
  likeReel,
  commentOnReel,
  getReelComments,
  likeReelComment,
  saveReel,
  shareReel,
  repostReel,
  incrementReelViews,
  deleteReelComment,
  deleteReel,
  createReelDraft,
  setReelUploading,
  finalizeReel,
  failReel,
} from "../controllers/reel.controller";

const router = Router();
router.get("/downloads/preference", authenticateJWT, downloadPreference);
router.post("/downloads/preference", authenticateJWT, downloadPreference);
router.get("/downloads/:kind/:id", authenticateJWT, prepareDownload);

// Public routes
router.get("/", optionallyAuthenticateJWT, getReels);
router.get("/:id", optionallyAuthenticateJWT, getReelById);
router.get("/:id/comments", optionallyAuthenticateJWT, getReelComments);
router.post("/:id/views", authenticateJWT, incrementReelViews);

// Background-publish lifecycle (registered before the `/:id` routes so the
// literal `draft` id is never captured; `POST /` now creates a draft).
router.post("/", authenticateJWT, createReelDraft);
router.post("/:id/uploading", authenticateJWT, setReelUploading);
router.post("/:id/finalize", authenticateJWT, finalizeReel);
router.post("/:id/fail", authenticateJWT, failReel);

// Protected routes
router.put("/:id/offline-actions/:action", authenticateJWT, offlineReelAction);
router.post("/:id/like", authenticateJWT, likeReel);
router.post("/:id/save", authenticateJWT, saveReel);
router.post("/:id/share", authenticateJWT, shareReel);
router.post("/:id/repost", authenticateJWT, repostReel);
router.post("/:id/comments", authenticateJWT, commentOnReel);
router.post("/:id/comments/:commentId/like", authenticateJWT, likeReelComment);
router.delete("/:id/comments/:commentId", authenticateJWT, deleteReelComment);
router.delete("/:id", authenticateJWT, deleteReel);

export default router;