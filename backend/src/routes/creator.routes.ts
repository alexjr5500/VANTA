import { Router } from 'express';
import { authenticateJWT } from '../middleware/auth.middleware';
import {
  getCreatorStats,
  getCreatorContent,
  getCreatorAccess,
} from '../controllers/creator.controller';

import { streamVAi, streamVAiDocument } from '../controllers/v-ai-chat.controller';
import { getVAiAccess } from '../controllers/v-ai.controller';

import { listVAiChats, getVAiChat, createVAiChat, saveVAiChat, updateVAiChat, deleteVAiChat, clearVAiChats, getVAiMemory, setVAiMemory, addVAiMemory, deleteVAiMemory } from '../controllers/v-ai-history.controller';
import { createVAiImage } from '../controllers/v-ai-image.controller';
import { extractDocument } from '../controllers/v-ai-extraction.controller';
import { runVAiResearch } from '../controllers/v-ai-research.controller';
import { voiceTurn } from '../controllers/v-ai-voice.controller';
const router = Router();

// Every Creator Studio route requires an authenticated session. The controller
// then scopes all data to that session's own userId.
router.use(authenticateJWT);

// Authenticated creator's aggregated overview metrics (real data).
router.get('/stats', getCreatorStats);

// Authenticated creator's recent content with per-item performance.
router.get('/content', getCreatorContent);

// Whether the authenticated user may access Creator Studio.
router.get('/access', getCreatorAccess);

// V-Ai is independently fail-closed; do not rely on the Studio UI gate.
router.get('/v-ai/access', getVAiAccess);
router.post('/v-ai/chat', streamVAi);
router.post('/v-ai/research', runVAiResearch);
router.post('/v-ai/voice/turn', voiceTurn);
router.post('/v-ai/documents/analyze', streamVAiDocument);
router.post('/v-ai/documents/extract', extractDocument);
router.post('/v-ai/images', createVAiImage);

router.get('/v-ai/conversations', listVAiChats);
router.post('/v-ai/conversations', createVAiChat);
router.delete('/v-ai/conversations', clearVAiChats);
router.get('/v-ai/conversations/:id', getVAiChat);
router.put('/v-ai/conversations/:id', saveVAiChat);
router.patch('/v-ai/conversations/:id', updateVAiChat);
router.delete('/v-ai/conversations/:id', deleteVAiChat);
router.get('/v-ai/memory', getVAiMemory);
router.put('/v-ai/memory', setVAiMemory);
router.post('/v-ai/memory', addVAiMemory);
router.delete('/v-ai/memory/:id', deleteVAiMemory);
export default router;
