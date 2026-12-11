import type { App } from './lib/roles';
import type { Matrix } from '../../src/lib/access-config';

declare global {
  namespace Express {
    interface Request {
      user: { id: number; name: string; email: string; username: string | null; role: string; executiveNo: number | null; mustChangePassword: boolean };
      appName?: App;
      /** "demo" | "live" — every business query filters by this, exactly like the Next.js app. */
      ws: 'demo' | 'live';
      /** md / nitija / staff: their Roles & Access matrix (null for the CRM / ERP-only roles). Set by attachMatrix. */
      matrix?: Matrix | null;
    }
  }
}
export {};
