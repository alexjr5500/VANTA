import type { RequestHandler } from "express";

/** Private draft and legacy resumable parts must never be static media. */
export const privateChunkStaticGuard: RequestHandler = (req, res, next) => {
  try {
    if (decodeURIComponent(req.path).split(/[\\/]/).includes(".chunks")) {
      res.status(404).end();
      return;
    }
    next();
  } catch {
    res.status(404).end();
  }
};
