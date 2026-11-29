# PR6 · Kết quả xử lý Code Review

Báo cáo đối chiếu working tree trên nhánh `refactor/backend-hardening` với HEAD
`6714cbe`, source và assertions hiện tại, kết quả kiểm thử đã ghi nhận sau khi
triển khai RV-02 đến RV-05 và file tổng hợp coverage V8 còn lưu. Các kết quả
kiểm thử dưới đây là kết quả của lần triển khai. Lần bổ sung báo cáo chỉ đọc
source, diff và kết quả hiện có. [PR6](https://github.com/eye-00/Training-medium-clone-api/pull/6)

## Đối chiếu review

| Review | Yêu cầu | Cách sửa | Bằng chứng kiểm thử đã có | Trạng thái |
| --- | --- | --- | --- | --- |
| RV-02 | Chấp nhận bài viết Unicode tại giới hạn DTO | Tăng parser JSON dùng chung từ 100 KiB lên 2 MiB | Bốn ca E2E về kích thước và lỗi parse đạt. Body 100.000 ký tự tiếng Việt được xác minh trong response và MySQL. | Đã xử lý |
| RV-03 | Đưa kiểm tra code point về DTO | Dùng `MaxCodePoints` cho username, title và từng tag. DTO và service dùng chung chuẩn hóa tag. | Unit và E2E đạt với emoji, variation selector, lowercase expansion, lỗi validation và kiểm tra dữ liệu sau request bị từ chối. | Đã xử lý |
| RV-04 | Giữ chẩn đoán lỗi Redis và avatar, che dữ liệu nhạy cảm | Dùng `safeSystemErrorDetails` để lấy thông báo và mã an toàn, rồi che các mẫu đã xác định | Unit assertions đạt cho `WRONGPASS`, `NOAUTH`, `OOM`, lỗi lạ, URL, token, đường dẫn và HTTP 503 chung. | Đã xử lý |
| RV-05 | Bỏ kiểm tra dư khi lấy Bearer token | Lấy nhóm thứ nhất bằng `match?.[1]` với regex hiện có | Hai guard suite đạt. Các ca header sai xác nhận JWT verifier và Redis chưa được gọi. | Đã xử lý |

## RV-02 · JSON parser

| Trước | Sau |
| --- | --- |
| `app.useBodyParser('json')` dùng mặc định **100 KiB** (102.400 byte). | `app.useBodyParser('json', { limit: JSON_BODY_LIMIT_BYTES })` dùng **2 MiB** (2.097.152 byte). |

`JSON_BODY_LIMIT_BYTES` là `2 * 1024 * 1024`. Bootstrap và helper khởi tạo E2E
đều gọi `configureBodyParser`. Parser URL-encoded vẫn có giới hạn 100 KiB,
được kiểm tra bằng request 102.401 byte. Upload avatar multipart dùng giới hạn
riêng 2 MiB cho một file. [Body parser](../src/config/body-parser.ts) · [Bootstrap](../src/main.ts) · [E2E app helper](../test/helpers/test-app.helper.ts) · [README](../README.md)

Chọn 2 MiB để đủ cho payload article hợp lệ có Unicode được biểu diễn bằng
JSON escape. Một supplementary code point dùng hai escape surrogate,
tổng 12 byte. Bộ đếm của `@MaxLength` có thể tính một supplementary character
kèm variation selector là một đơn vị, tối đa 18 byte cho `body` và `description`.
Với JSON compact, field đã trim và tên property viết trực tiếp, phép tính là
`(100.000 + 1.000) × 18 + (255 + 10 × 100) × 12 + 93 = 1.833.153 byte`.
Phép kiểm DTO ở lần triển khai xác nhận payload đúng 1.833.153 byte, nằm dưới
giới hạn và có 0 lỗi validation. Cột MySQL `body` đã là `LONGTEXT`.
[README](../README.md) · [Article entity](../src/articles/entities/article.entity.ts)

| Ca E2E trên `POST /api/articles` | Kết quả đã ghi nhận |
| --- | --- |
| `'ệ'.repeat(100_000)`, riêng body có 300.000 byte UTF-8 | `201`. Response và giá trị đọc từ MySQL đều bằng toàn bộ body gửi lên. |
| `'ệ'.repeat(100_001)`, request vẫn dưới 2 MiB | `400` với `["article.body must be shorter than or equal to 100000 characters"]`. Không tạo article. |
| JSON hợp lệ có tổng kích thước 2.097.153 byte | `413` từ parser. Không tạo article. |
| JSON có token không hợp lệ | `400` với `{"statusCode":400,"message":"Invalid JSON payload","error":"Bad Request"}`. Response không chứa nội dung đầu vào. Không tạo article. |

Các assertions ở [Article Create E2E](../test/article-create.e2e-spec.ts).
[JSON parser HTTP spec](../src/config/json-parser.http.spec.ts) đạt **9/9** ca
trong full runner, gồm malformed JSON, `413`, lỗi ứng dụng và parser
URL-encoded. [E2E app helper spec](../test/helpers/test-app.helper.spec.ts)
kiểm tra helper truyền đúng giới hạn JSON.

README ghi giới hạn theo từng loại request và cách tính kích thước payload.
Source OpenAPI của `POST /api/articles` và `PUT /api/articles/:slug` thêm response
`413` với mô tả `JSON request body exceeds 2 MiB.`
[README](../README.md) · [ArticlesController](../src/articles/articles.controller.ts)

## RV-03 · Validation decorators

Source hiện tại của [MaxCodePoints](../src/validation/max-code-points.ts).

```ts
import { registerDecorator, type ValidationOptions } from 'class-validator';

export function MaxCodePoints(
    max: number,
    options?: ValidationOptions,
    normalize?: (value: string) => string,
): PropertyDecorator {
    return (target, propertyName) => {
        registerDecorator({
            name: 'maxCodePoints',
            target: target.constructor,
            propertyName: String(propertyName),
            options,
            validator: {
                validate(value: unknown): boolean {
                    return typeof value === 'string' &&
                        Array.from(normalize ? normalize(value) : value).length <= max;
                },
                defaultMessage(): string {
                    const property = options?.each ? '$property values' : '$property';
                    const suffix = normalize ? ' after normalization' : '';
                    return `${property} must contain at most ${max} Unicode code points${suffix}`;
                },
            },
        });
    };
}
```

Source helper dùng chung cho DTO và service.
[normalize-tag-name.ts](../src/articles/normalize-tag-name.ts)

```ts
export function normalizeTagName(name: string): string {
    return name.trim().toLowerCase();
}
```

| DTO | Field và quy tắc |
| --- | --- |
| `RegisterUserDto`, `UpdateUserDto` | Trim username, áp dụng `@MinLength(3)`, `@MaxLength(100)` và `@MaxCodePoints(100)`. |
| `CreateArticleFieldsDto` trong `CreateArticleDto` và `UpdateArticleFieldsDto` trong `UpdateArticleDto` | Trim title và áp dụng tối đa 255 code point. Trim từng tag, tối đa 10 phần tử, rồi kiểm tối đa 100 code point trên mỗi giá trị sau khi lowercase. Decorator dùng `{ each: true }`. |

`Array.from` đếm code point. Một emoji supplementary chiếm một code point,
còn `✈️` gồm hai code point do có variation selector. Với tag, `İ` chuyển thành
`i\u0307` khi lowercase. 50 ký tự `İ` thành 100 code point và hợp lệ. 51 ký tự
thành 102 và bị từ chối. E2E còn kiểm tra tag đúng 100 code point đầu vào
nhưng thành 101 sau lowercase. [Register DTO](../src/users/dto/register-user.dto.ts) · [Update user DTO](../src/users/dto/update-user.dto.ts) · [Create article DTO](../src/articles/dto/create-article.dto.ts) · [Update article DTO](../src/articles/dto/update-article.dto.ts) · [Article storage E2E](../test/article-storage-validation.e2e-spec.ts)

- `UsersService` bỏ helper `normalizeUsername` chứa kiểm tra kiểu, `length(username, 3, 100)`
  và đếm code point. Service vẫn trim username khi lưu.
  [UsersService](../src/users/users.service.ts)
- `ArticlesService` bỏ `assertTitleFitsStorage` và kiểm tra tag quá 100 code
  point trong `normalizeTagNames`. Service gọi helper chuẩn hóa chung,
  loại trùng bằng `Set` và sắp xếp tag khi lưu.
  [ArticlesService](../src/articles/articles.service.ts)

Các trường hợp quá giới hạn code point từng lọt qua `@MaxLength` nhận
`400` với `message` dạng chuỗi từ service trước khi sửa. Sau khi sửa,
`ValidationPipe` trả `400` với mảng `message`. Những giá trị vi phạm nhiều
decorator có thể nhận nhiều thông báo. Với các field username hoặc article
được phép bỏ qua, DTO tiếp tục bỏ qua `undefined` và từ chối `null`. Khi update,
bỏ `tagList` giữ liên kết hiện có, còn `tagList: []` xóa liên kết tag.
[UsersService test](../src/users/users.service.spec.ts) · [Article storage validation test](../src/articles/articles-storage-validation.spec.ts)

| Update article | Trước | Sau |
| --- | --- | --- |
| Thiếu token với payload Unicode sai | `401` | `401` |
| Đã xác thực và là tác giả, payload vi phạm giới hạn code point mới kiểm ở DTO | `400` với thông báo service | `400` với mảng validation |
| Đã xác thực và không phải tác giả, payload vi phạm giới hạn code point mới kiểm ở DTO | `403` sau tra quyền sở hữu | `400` trước khi tra quyền sở hữu |
| Đã xác thực và không phải tác giả, payload hợp lệ | `403` | `403` |
| Slug không tồn tại, payload hợp lệ và đã xác thực | `404` | `404` |

Unit tests đi qua `ValidationPipe` trước khi gọi service và xác nhận
request lỗi không ghi dữ liệu. `articles-storage-validation.spec.ts` đạt
**13/13**. Username E2E đạt **8/8**, gồm 100 emoji, 50 chuỗi có variation
selector và update từ chối 102 code point. Article storage E2E đạt **3/3**,
gồm title 255/256, tag vượt 100, lowercase expansion và đối chiếu article,
tag, liên kết trong MySQL sau request bị từ chối.
[UsersService test](../src/users/users.service.spec.ts) · [Article storage unit test](../src/articles/articles-storage-validation.spec.ts) · [Username E2E](../test/username-validation.e2e-spec.ts) · [Article storage E2E](../test/article-storage-validation.e2e-spec.ts)

## RV-04 · Diagnostic logging

Source dùng chung sau chỉnh sửa.
[safe-system-error.ts](../src/logging/safe-system-error.ts)

```ts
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
```

`RedisService` dùng helper ở listener lỗi client, khi lookup token revocation
thất bại và khi ghi revocation thất bại. Cả hai thao tác vẫn fail-closed với
`503` và message `Authentication service temporarily unavailable`. Avatar
cleanup truyền thêm `storageKey` để che khóa và đường dẫn. Cleanup vẫn
best-effort, giữ lỗi giao dịch gốc nếu thao tác xóa file cũng lỗi.
[RedisService](../src/redis/redis.service.ts) · [AvatarService](../src/attachments/avatar.service.ts)

Các dòng sau là giá trị `Logger.error` được unit test xác minh với fixture
giả lập. [Redis log assertions](../src/redis/redis.service.spec.ts)

```text
Redis client error: WRONGPASS invalid username-password pair or user is disabled.
Redis client error: NOAUTH Authentication required.
Redis client error: OOM command not allowed when used memory > maxmemory.
Redis token revocation lookup failed: NOAUTH Authentication required.
Redis token revocation write failed: OOM command not allowed when used memory > maxmemory. secret=[redacted]
```

| Error message đầu vào giả lập | Giá trị `Logger.error` được assertion kiểm tra |
| --- | --- |
| `connect refused at rediss://demo-user:demo%40password@redis.example:6380` với code `ECONNREFUSED` | `Redis client error: ECONNREFUSED: connect refused at rediss://[redacted]@redis.example:6380` |
| `Handshake failed\npassword="demo pass" accessToken=demo-token JWT_SECRET=demo-secret` với code lạ | `Redis client error: Handshake failed password=[redacted] accessToken=[redacted] JWT_SECRET=[redacted]` |
| Chuỗi bị ném `Handshake failed (Bearer demo-token)` | `Redis client error: Handshake failed (Bearer [redacted])` |
| `EACCES: permission denied, unlink 'D:\private avatars\avatars/22222222-2222-4222-8222-222222222222.webp'` | `Avatar file cleanup failed: EACCES: permission denied, unlink [redacted path]` |
| `Storage unavailable for avatars/22222222-2222-4222-8222-222222222222.webp, secret=demo-value` với code lạ | `Avatar file cleanup failed: Storage unavailable for [redacted key], secret=[redacted]` |

Unit tests cũng xác nhận object có `message` kiểu object chỉ tạo log chung.
Avatar tests kiểm tra getter lỗi và getter đổi giá trị. Helper đọc chuỗi hoặc
`message` kiểu chuỗi, lấy `code` trong allowlist, thay ký tự điều khiển
và giới hạn phần chi tiết còn 400 đơn vị UTF-16 sau redaction.
[Redis assertions](../src/redis/redis.service.spec.ts) · [Avatar assertions](../src/attachments/avatar.service.spec.ts)

## RV-05 · JWT regex

Trước, theo HEAD `6714cbe`.

```ts
const match = typeof authorization === 'string'
    ? /^Bearer +([^\s]+)$/i.exec(authorization)
    : null;

const token = match && match[0] === authorization
    ? match[1]
    : undefined;
```

Sau, theo working tree. [JwtAuthGuard](../src/auth/guards/jwt-auth.guard.ts)

```ts
const match = typeof authorization === 'string'
    ? /^Bearer +([^\s]+)$/i.exec(authorization)
    : null;

const token = match?.[1];
```

Trong JavaScript, với regex này không có cờ `m`, `^` và `$` neo ở đầu và cuối
chuỗi. `[^\s]+` yêu cầu token có ít nhất một ký tự và loại khoảng trắng.
Do đó, nếu match tồn tại thì `match[0]` đã là toàn bộ header. Cờ `i` cho phép
scheme không phân biệt hoa thường và ` +` chấp nhận một hoặc nhiều dấu
cách ASCII giữa scheme và token. Header thiếu token, dùng dấu tab giữa
scheme và token, dư khoảng trắng hoặc kết thúc bằng LF, CR, CRLF, U+2028 hay
U+2029 vẫn bị từ chối. Optional guard cho phép truy cập công khai khi header
vắng và gọi cùng guard khi header được gửi. [JwtAuthGuard](../src/auth/guards/jwt-auth.guard.ts) · [OptionalJwtAuthGuard](../src/auth/guards/optional-jwt-auth.guard.ts)

| Suite | Kết quả từ full runner | Assertions tiêu biểu |
| --- | ---: | --- |
| `JwtAuthGuard` | **41/41** | Header hợp lệ, sai định dạng và line terminator. JWT HS256 hợp lệ, chữ ký sai, JWT hết hạn hoặc dùng HS384, claims sai, token bị thu hồi và Redis unavailable. |
| `OptionalJwtAuthGuard` | **16/16** | Header vắng, hợp lệ, sai định dạng hoặc có line terminator. Chữ ký sai, JWT hết hạn, token bị thu hồi và Redis unavailable. |

Số ca được đối chiếu từ `it` và `it.each` trong hai file đã đạt ở full runner.
Các ca header sai xác nhận chưa gọi JWT verifier và Redis.
[JwtAuthGuard spec](../src/auth/guards/jwt-auth.guard.spec.ts) · [OptionalJwtAuthGuard spec](../src/auth/guards/optional-jwt-auth.guard.spec.ts)

## Regression và coverage

| Kiểm tra đã chạy sau khi triển khai | Kết quả |
| --- | --- |
| `pnpm run build` | PASS |
| `pnpm run typecheck:test` | PASS |
| `pnpm run lint --max-warnings=0` | PASS |
| `pnpm run test --reporter=dot` | **395/395**, 29 file, 15,59 giây |
| `pnpm run test:e2e --reporter=dot` | **233/233**, 21 suite, 341,00 giây, dùng schema E2E chuyên dụng |
| Authentication E2E với V8 coverage theo phạm vi README | **10/10**, 1 suite, 13,26 giây |
| Oxlint scoped cho bốn file test thay đổi dưới `test/` | PASS với `--max-warnings=0` |
| `git diff --check` | PASS, exit code `0` |

Coverage V8 từ `coverage/e2e-auth/coverage-summary.json` của lượt auth E2E.

| Phạm vi | Statement | Branch | Function | Line |
| --- | ---: | ---: | ---: | ---: |
| `AuthController` | 100% (3/3) | 0/0 | 100% (2/2) | 100% (3/3) |
| `AuthService` | 100% (15/15) | 90% (9/10) | 100% (2/2) | 100% (15/15) |
| `JwtAuthGuard` | 96,55% (28/29) | 95,65% (22/23) | 100% (3/3) | 96,55% (28/29) |
| `LogoutController` | 80% (4/5) | 50% (1/2) | 100% (2/2) | 80% (4/5) |
| **Tổng** | **96,15% (50/52)** | **91,42% (32/35)** | **100% (9/9)** | **96,15% (50/52)** |

RV-05 giảm số nhánh V8 ghi nhận cho guard từ 27 xuống 23. Các điều kiện
L1–L4 trong ma trận C2 của login đều có bằng chứng cho cả hai giá trị.
[Ma trận C2 và kết quả V8](pr6-e2e-coverage.md)

## Tệp và snapshot Git

- **Modified** — 25 file tracked, liệt kê theo `M` trong `git status` và trong
  `git diff --stat` bên dưới, gồm 24 file code, test hoặc README và báo cáo
  coverage hiện có.
- **New của review fixes** — `src/articles/normalize-tag-name.ts` và
  `src/validation/max-code-points.ts`, đều là untracked.
- **New của lần bổ sung tài liệu** — `docs/pr6-code-review-results.md`. Mười
  file untracked có từ trước xuất hiện cùng ba file mới trong `git status`.
- **Deleted** — 0 file. Git index sạch khi chụp snapshot.

`git diff --stat` so sánh tracked working tree với index nên ba file mới
xuất hiện ở `git status`. Các cảnh báo Git về chuẩn hóa CRLF sang LF
được ghi cùng kết quả lệnh bên dưới.

### `git status --short --untracked-files=all`

Exit code `0`.

```text
 M README.md
 M docs/pr6-e2e-coverage.md
 M src/articles/articles-storage-validation.spec.ts
 M src/articles/articles.controller.ts
 M src/articles/articles.service.ts
 M src/articles/dto/create-article.dto.ts
 M src/articles/dto/update-article.dto.ts
 M src/attachments/avatar.service.spec.ts
 M src/attachments/avatar.service.ts
 M src/auth/guards/jwt-auth.guard.spec.ts
 M src/auth/guards/jwt-auth.guard.ts
 M src/auth/guards/optional-jwt-auth.guard.spec.ts
 M src/config/body-parser.ts
 M src/config/json-parser.http.spec.ts
 M src/logging/safe-system-error.ts
 M src/redis/redis.service.spec.ts
 M src/redis/redis.service.ts
 M src/users/dto/register-user.dto.ts
 M src/users/dto/update-user.dto.ts
 M src/users/users.service.spec.ts
 M src/users/users.service.ts
 M test/article-create.e2e-spec.ts
 M test/article-storage-validation.e2e-spec.ts
 M test/helpers/test-app.helper.spec.ts
 M test/username-validation.e2e-spec.ts
?? .gitattributes
?? .prettierrc
?? AGENTS.md
?? article-favorite.entity.ts
?? article-tag.entity.ts
?? docs/pr6-code-review-results.md
?? package.backup.json
?? package.backup2.json
?? "pnpm-lock copy.yaml"
?? src/articles/normalize-tag-name.ts
?? src/validation/max-code-points.ts
?? test/app.e2e-spec.ts
?? tsconfig.build.json.backup
```

### `git diff --stat`

Exit code `0`.

```text
warning: in the working copy of 'README.md', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/articles/articles.controller.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/articles/articles.service.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/articles/dto/create-article.dto.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/articles/dto/update-article.dto.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/attachments/avatar.service.spec.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/attachments/avatar.service.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/auth/guards/jwt-auth.guard.spec.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/auth/guards/jwt-auth.guard.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/redis/redis.service.spec.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/redis/redis.service.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/users/dto/register-user.dto.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/users/dto/update-user.dto.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/users/users.service.spec.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/users/users.service.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'test/helpers/test-app.helper.spec.ts', CRLF will be replaced by LF the next time Git touches it
 README.md                                        |  23 ++++--
 docs/pr6-e2e-coverage.md                         |  12 ++-
 src/articles/articles-storage-validation.spec.ts |  51 ++++++++----
 src/articles/articles.controller.ts              |   3 +
 src/articles/articles.service.ts                 |  17 +---
 src/articles/dto/create-article.dto.ts           |   4 +
 src/articles/dto/update-article.dto.ts           |   4 +
 src/attachments/avatar.service.spec.ts           |  23 +++---
 src/attachments/avatar.service.ts                |   8 +-
 src/auth/guards/jwt-auth.guard.spec.ts           |   4 +
 src/auth/guards/jwt-auth.guard.ts                |   4 +-
 src/auth/guards/optional-jwt-auth.guard.spec.ts  |   3 +-
 src/config/body-parser.ts                        |   4 +-
 src/config/json-parser.http.spec.ts              |  13 ++-
 src/logging/safe-system-error.ts                 |  42 +++++++++-
 src/redis/redis.service.spec.ts                  | 100 +++++++++++++++--------
 src/redis/redis.service.ts                       |  18 ++--
 src/users/dto/register-user.dto.ts               |   2 +
 src/users/dto/update-user.dto.ts                 |   2 +
 src/users/users.service.spec.ts                  |  32 ++++++--
 src/users/users.service.ts                       |  18 +---
 test/article-create.e2e-spec.ts                  |  49 +++++++++++
 test/article-storage-validation.e2e-spec.ts      |  19 ++++-
 test/helpers/test-app.helper.spec.ts             |   2 +-
 test/username-validation.e2e-spec.ts             |   2 +
 25 files changed, 320 insertions(+), 139 deletions(-)
```

### `git diff --check`

Exit code `0`.

```text
warning: in the working copy of 'README.md', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/articles/articles.controller.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/articles/articles.service.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/articles/dto/create-article.dto.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/articles/dto/update-article.dto.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/attachments/avatar.service.spec.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/attachments/avatar.service.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/auth/guards/jwt-auth.guard.spec.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/auth/guards/jwt-auth.guard.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/redis/redis.service.spec.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/redis/redis.service.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/users/dto/register-user.dto.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/users/dto/update-user.dto.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/users/users.service.spec.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'src/users/users.service.ts', CRLF will be replaced by LF the next time Git touches it
warning: in the working copy of 'test/helpers/test-app.helper.spec.ts', CRLF will be replaced by LF the next time Git touches it
```

## Giới hạn còn lại

- Giới hạn 2 MiB tính theo toàn request. Công thức 1.833.153 byte áp dụng
  cho payload compact theo các giả định đã nêu. JSON định dạng thêm hoặc
  giá trị có whitespace trước khi trim vẫn tính vào giới hạn.
- Redaction dựa trên mẫu nhận diện. Secret không có nhãn, cách biểu diễn
  khác với mẫu đã triển khai hoặc đường dẫn ngoài các mẫu avatar có thể
  xuất hiện trong message. Bằng chứng về WRONGPASS, NOAUTH và OOM là unit
  assertions từ fixture, còn auth E2E dùng MySQL và Redis local.
- Coverage V8 tổng hợp bốn file auth. Các ca line terminator chạy ở unit
  guard với giá trị header truyền trực tiếp. Các chỉ số coverage được lấy
  từ lượt test đã có trước khi bổ sung báo cáo.

## Phản hồi đề xuất cho reviewer

- **RV-02** — Raised the shared JSON parser limit to 2 MiB. E2E verifies
  that a 100,000-character Vietnamese article body round-trips through
  MySQL and covers the DTO limit, parser limit, and malformed JSON.
  [Review comment](https://github.com/eye-00/Training-medium-clone-api/pull/6#discussion_r4716454327)
- **RV-03** — Moved code-point limits into DTO validation and shared tag
  normalization with persistence. Tests cover Unicode boundaries,
  lowercase expansion, and rejected updates leaving stored data intact.
  [Review comment](https://github.com/eye-00/Training-medium-clone-api/pull/6#discussion_r4716454333)
- **RV-04** — Redis and avatar cleanup logs retain diagnostic messages
  with recognizable secrets and storage details redacted. Unit tests
  verify the Redis error reasons and the generic HTTP 503 response.
  [Review comment](https://github.com/eye-00/Training-medium-clone-api/pull/6#discussion_r4716454337)
- **RV-05** — Simplified token extraction to `match?.[1]`. Both guard
  suites pass with cases for malformed whitespace and line terminators.
  [Review comment](https://github.com/eye-00/Training-medium-clone-api/pull/6#discussion_r4716454340)
