import type { NextFunction, Request, Response } from 'express';

/** Authentication responses carry credentials or identity and are never cached. */
export function noStore(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  next();
}
