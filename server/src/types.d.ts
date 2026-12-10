import type { App } from './lib/roles';

declare global {
  namespace Express {
    interface Request {
      user: { id: number; name: string; email: string; username: string | null; role: string; executiveNo: number | null; mustChangePassword: boolean };
      appName?: App;
      /** "demo" | "live" — every business query filters by this, exactly like the Next.js app. */
      ws: 'demo' | 'live';
    }
  }
}
export {};
