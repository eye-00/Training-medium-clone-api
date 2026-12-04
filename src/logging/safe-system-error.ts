const SAFE_SYSTEM_ERROR_CODES = new Set([
    'EACCES', 'EPERM', 'ENOENT', 'EIO', 'ENOSPC', 'EMFILE', 'ENFILE',
    'EBUSY', 'EROFS', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT',
    'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE',
    'ECONNABORTED', 'WRONGPASS', 'NOAUTH', 'OOM',
]);

function safeSystemErrorCode(error: unknown): string | undefined {
    try {
        if (typeof error !== 'object' || error === null || !('code' in error)) {
            return undefined;
        }
        const code = error.code;
        return typeof code === 'string' && SAFE_SYSTEM_ERROR_CODES.has(code)
            ? code
            : undefined;
    } catch {
        return undefined;
    }
}

function readErrorMessage(error: unknown): string {
    if (typeof error === 'string') return error;
    try {
        if (typeof error === 'object' && error !== null && 'message' in error) {
            const message = error.message;
            if (typeof message === 'string') return message;
        }
    } catch {
        // Error-like objects can have getters that throw.
    }
    return '';
}

const SECRET_FIELD = /(\b(?:(?:redis[_-]?)?(?:password|passwd|pwd)|(?:access|refresh|auth|id)[_-]?token|token|(?:api|app|jwt|client)[_-]?(?:key|secret)|secret(?:[_-]?key)?|credentials?|authorization)\b["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:(?:bearer|basic)[ \t]+)?[^\s,;"'&}\])]+)/gi;

/** Extract bounded diagnostics and redact recognizable secret formats. */
export function safeSystemErrorDetails(error: unknown, storageKey?: string): string | undefined {
    const code = safeSystemErrorCode(error);
    let message = readErrorMessage(error)
        .replace(/(\b[a-z][a-z\d+.-]*:\/\/)[^/\s<>"']+@/gi, '$1[redacted]@')
        .replace(SECRET_FIELD, '$1[redacted]')
        .replace(/\b(Bearer)[ \t]+[^\s,"';()]+/gi, '$1 [redacted]')
        .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, '[redacted]');

    if (storageKey) {
        // Filesystem errors quote paths, which may contain spaces.
        message = message
            .replace(/(['"])(?:[a-z]:[\\/]|[\\/]{1,2})[^'"\r\n]+\1/gi, '[redacted path]')
            .replaceAll(storageKey, '[redacted key]')
            .replaceAll(storageKey.replaceAll('/', '\\'), '[redacted key]');
    }

    message = message.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();
    const details = code && message && !message.startsWith(code) ? `${code}: ${message}` : message || code;
    return details?.slice(0, 400);
}
