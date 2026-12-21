// Ortak hata biçimi: { "error": { "code": "...", "message": "...", "details": ... } }
export class ApiError extends Error {
  constructor(public status: number, public code: string, message?: string, public details?: unknown) {
    super(message ?? code);
  }
}
export const notFound = (what = 'resource') => new ApiError(404, 'not_found', `${what} bulunamadı`);
export const forbidden = (code = 'forbidden') => new ApiError(403, code, 'Bu işlem için yetkiniz yok');
export const conflict = (current: unknown) => new ApiError(409, 'version_conflict', 'Kayıt siz düzenlerken başka biri tarafından değiştirildi. Güncel hali yükleyip tekrar deneyin.', { current });
export const invalid = (details: unknown) => new ApiError(422, 'validation_failed', 'Gönderilen veriler geçersiz', details);
