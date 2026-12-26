import { profileReplies, replyAction, replyPoll, scheduledReplies } from "../controllers/reply-actions.controller";
import { Router } from "express";
import { offlinePostAction } from "../controllers/offline-action.controller";
import { authenticateJWT } from "../middleware/auth.middleware";
import {
  getFeed,
  getHomeFeed,
  getTrendingFeed,
  getExploreFeed,
  createPost,
  deletePost,
  likePost,
  commentOnPost,
  getPostComments,
  getReposters,
  updatePostComment,
  deletePostComment,
  likePostComment,
  getPostCommentReplies,
  reportPostComment,
  getFollowers,
  getFollowing,
} from "../controllers/feed.controller";
import {
  savePost,
  unsavePost,
  getSavedPosts,
  sharePost,
  repostPost,
  getPostById,
  viewPost,
} from "../controllers/post.controller";

const router = Router();

router.use(authenticateJWT);

router.get("/", getFeed);
router.get("/home", getHomeFeed);
router.get("/trending", getTrendingFeed);
router.get("/explore", getExploreFeed);
router.get("/saved", getSavedPosts);
router.get("/followers", getFollowers);
router.get("/following", getFollowing);
router.post("/", createPost);
router.delete("/:id", deletePost);
// PUT ensures the relationship exists, while legacy POST toggles it.
router.put("/:id/like", likePost);
router.put("/:id/save", savePost);
router.put("/:id/repost", repostPost);
router.put("/:id/offline-actions/:action", offlinePostAction);
router.post("/:id/like", likePost);
router.post("/:id/share", sharePost);
router.post("/:id/repost", repostPost);
router.post("/:id/views", viewPost);
router.post("/:id/save", savePost);
router.delete("/:id/save", unsavePost);
router.get("/:id/scheduled-replies", scheduledReplies);
router.post("/:id/scheduled-replies", scheduledReplies);
router.delete("/:id/scheduled-replies/:scheduleId", scheduledReplies);
router.get("/:id/comments/:commentId/poll", replyPoll);
router.put("/:id/comments/:commentId/poll", replyPoll);
router.post("/:id/comments", commentOnPost);
router.get("/:id/reposters", getReposters);
router.get("/:id/comments", getPostComments);
router.put("/:id/comments/:commentId", updatePostComment);
router.delete("/:id/comments/:commentId", deletePostComment);
router.post("/:id/comments/:commentId/like", likePostComment);
router.get("/:id/comments/:commentId/replies", getPostCommentReplies);
router.post("/:id/comments/:commentId/report", reportPostComment);
router.get("/profile-replies/:owner/:action", profileReplies);
router.get("/:id/comments/:commentId", replyAction);
router.put("/:id/comments/:commentId/actions/:action", replyAction);
router.delete("/:id/comments/:commentId/actions/:action", replyAction);
router.get("/:id", getPostById);

export default router;
