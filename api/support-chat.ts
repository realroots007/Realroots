import type { Request, Response } from 'express';
import { supportChat } from '../server/support-chat.ts';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return;
  }

  await supportChat(req, res);
}
