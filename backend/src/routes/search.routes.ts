import { Router, Response } from "express";
import { AuthRequest } from "../middleware/auth.middleware";
import { composerHashtags, composerMentions } from "../services/composer-suggestions";
import { authenticateJWT } from "../middleware/auth.middleware";
import { search, getSuggestions, getTrending } from "../controllers/search.controller";

const router = Router();

router.get("/", authenticateJWT, search);
router.get("/suggestions", authenticateJWT, getSuggestions);
router.get("/trending", authenticateJWT, getTrending);

router.get("/composer", authenticateJWT, async (req: AuthRequest, res: Response) => {
  const userId = req.user?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }
  const kind = req.query.kind;
  const prefix = typeof req.query.q === "string" ? req.query.q.toLowerCase() : "";
  if ((kind !== "hashtag" && kind !== "mention") || !/^[a-z0-9_]{0,30}$/.test(prefix)) {
    res.status(400).json({ error: "Invalid suggestion query" }); return;
  }
  try {
    res.setHeader("Cache-Control", "private, no-store");
    res.json(kind === "hashtag" ? { hashtags: await composerHashtags(userId, prefix) } : { users: await composerMentions(userId, prefix) });
  } catch {
    res.status(503).json({ error: "Suggestions temporarily unavailable" });
  }
});

export default router;