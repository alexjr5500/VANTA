import { Router } from 'express';
import {
  getActiveStreams,
  getCategories,
  getDiscoveryStreams,
  getStream,
  getStreamChat,
  startStream,
  joinStream,
  leaveStream,
  sendMessage,
  followStreamer,
  endStream,
  getFollowingStreams,
  getStreamHistory,
  getHostStats,
  getViewerToken,
  getHostToken,
  likeStream,
  updateStream,
  deleteStream,
  getTrendingStreams,
  getRecentlyEnded,
  getPopularCreators,
  getStreamAnalytics,
  reportStream,
  getStreamReplay,
  getStreamShare,
  getStreamModeration,
  getStreamBlocked,
  getStreamFollowing,
  getGuests,
  getGuestToken,
  heartbeatStream,
  getScheduledStreams,
  createScheduledStream,
  updateScheduledStream,
  deleteScheduledStream,
} from '../controllers/live.controller';
import { authenticateJWT, optionallyAuthenticateJWT } from '../middleware/auth.middleware';

const router = Router();

// Static routes must be registered before /:streamId.
router.get('/categories', getCategories);
router.get('/discover', optionallyAuthenticateJWT, getDiscoveryStreams);
router.get('/trending', optionallyAuthenticateJWT, getTrendingStreams);
router.get('/recently-ended', getRecentlyEnded);
router.get('/popular-creators', getPopularCreators);
router.get('/history', authenticateJWT, getStreamHistory);
router.get('/scheduled', authenticateJWT, getScheduledStreams);
router.get('/stats', authenticateJWT, getHostStats);
router.get('/following', authenticateJWT, getFollowingStreams);
router.get('/', optionallyAuthenticateJWT, getActiveStreams);
router.get('/:streamId/chat', optionallyAuthenticateJWT, getStreamChat);
router.get('/:streamId/viewer-token', authenticateJWT, getViewerToken);
router.get('/:streamId/host-token', authenticateJWT, getHostToken);
router.get('/:streamId/analytics', authenticateJWT, getStreamAnalytics);
router.get('/:streamId/replay', authenticateJWT, getStreamReplay);
router.get('/:streamId/share', optionallyAuthenticateJWT, getStreamShare);
router.get('/:streamId/moderation', authenticateJWT, getStreamModeration);
router.get('/:streamId/blocked', authenticateJWT, getStreamBlocked);
router.get('/:streamId/following', authenticateJWT, getStreamFollowing);
router.get('/:streamId/guests', authenticateJWT, getGuests);
router.get('/:streamId/guest-token', authenticateJWT, getGuestToken);
router.get('/:streamId', optionallyAuthenticateJWT, getStream);

router.use(authenticateJWT);

router.post('/start', startStream);
router.post('/scheduled', createScheduledStream);
router.patch('/:streamId/schedule', updateScheduledStream);
router.delete('/:streamId/schedule', deleteScheduledStream);
router.post('/:streamId/join', joinStream);
router.post('/:streamId/leave', leaveStream);
router.post('/:streamId/message', sendMessage);
router.post('/:streamId/follow', followStreamer);
router.post('/:streamId/like', likeStream);
router.post('/:streamId/report', reportStream);
router.post('/:streamId/end', endStream);
router.put('/:streamId/end', endStream);
router.post('/:streamId/heartbeat', heartbeatStream);
router.patch('/:streamId', updateStream);
router.delete('/:streamId', deleteStream);

export default router;
