export class AppError extends Error {
  constructor(public status: number, message: string, public code = 'ERROR', public details?: unknown) { super(message); }
}
export const badRequest = (m: string, d?: unknown) => new AppError(400, m, 'BAD_REQUEST', d);
export const unauthorized = (m = 'Authentication required') => new AppError(401, m, 'UNAUTHORIZED');
export const forbidden = (m = 'You do not have permission for this action') => new AppError(403, m, 'FORBIDDEN');
export const notFound = (m = 'Record not found') => new AppError(404, m, 'NOT_FOUND');
export const conflict = (m: string, d?: unknown) => new AppError(409, m, 'CONFLICT', d);
