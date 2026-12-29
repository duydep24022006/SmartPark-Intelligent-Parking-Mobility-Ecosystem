# SmartPark Agent Contract (V4.2 — Dual Skills Ecosystem)

## 1. Mandatory Startup & Precedence

1. Read `Docs/agent/STATE.md` and `Docs/agent/WORKFLOW.md` before any work.
2. Follow all workspace rules in `.agents/rules/` (`01-architecture-and-srs.md` through `05-security-git-memory-tokens.md`) and `Docs/agent/QUALITY_GATES.md`.
3. Use **progressive skill loading**: load only the relevant skills for the current phase (see `Docs/agent/SKILL_MANIFEST.json`: **16** SmartPark domain skills + **12** Matt Pocock skills + **3** Vercel skills in `.agents/skills/`, plus **15** Superpowers skills via the official Antigravity Marketplace plugin `antigravity-plugins-partners/plugin/superpowers`).
4. **Conflict Resolution Order (Highest → Lowest):**
   1. Direct explicit instruction from the user in the active session (within safety/security bounds).
   2. Original **SmartPark SRS V4.2** (`SmartPark_SRS_V4.2_Hop_nhat.docx`, including tables and diagrams) & PO-approved decisions (`Docs/agent/DECISIONS.md`) — single source of truth for business rules.
   3. Security, repository safety, and Design Baseline V22 rules (`.agents/rules/01..05`, `Design/baseline/` & verified `Design/repaired/`).
   4. **SmartPark Domain Skills** (`smartpark-00..15`).
   5. **Phase-Owned External Skills:** **Matt Pocock** (Analysis, Clarification, Spec, Tickets, Domain Modeling, Architecture Review, Retro) → **Superpowers** (Brainstorming, Plans, Implementation, Subagents, TDD, Debugging, Code Review, Verification) → **Vercel** (React/Next.js/Web UI).
   6. If a conflict cannot be resolved unambiguously, STOP, report it, and ask the user.
5. The Excel plan (`SmartPark_Ke_hoach_V4.1_Giu_form_cu.xlsx`) guides sequencing only, never business rules. Never treat chat summaries as SRS evidence.

## 2. Dual Skills Responsibility Separation (Single Owner Per Step)

| System & Location | Role | Owned Phases / Skills | Explicitly Superseded / Guardrailed |
| --- | --- | --- | --- |
| **Matt Pocock Skills** (`.agents/skills/` — 12 skills) | **Engineering & Analysis Toolkit** | Requirement analysis & research (`wayfinder`, `research`), clarification (`grill-me`, `grilling`, `to-questionnaire`), specification (`to-spec`), ticket slicing (`to-tickets`), domain & deep-module design (`domain-modeling`, `codebase-design`, `improve-codebase-architecture`), workflow retrospective (`retro`, `writing-for-agents`) | Excluded to prevent overlap: `tdd`, `diagnosing-bugs`, `code-review`, `implement`, `implement-spec`, `pr`, `handoff`, `setup-matt-pocock-skills`, `in-progress/*`, `misc/*` |
| **Superpowers** (Antigravity Plugin — 15 skills) | **Development Workflow Engine** | Technical design when not fixed by SRS/Stitch (`brainstorming`), implementation planning (`writing-plans`), execution & subagent coordination (`executing-plans`, `subagent-driven-development`, `dispatching-parallel-agents`, `using-git-worktrees`), TDD (`test-driven-development`), debugging (`systematic-debugging`), code review (`requesting-code-review`, `receiving-code-review`), verification (`verification-before-completion`) | `using-superpowers` never overrides this contract or SRS V4.2; `finishing-a-development-branch` never auto-commits, auto-merges, pushes, or deletes branches without explicit user approval |
| **SmartPark Domain + Vercel** (`.agents/skills/` — 19 skills) | **Domain & UI Fidelity Guard** | SRS traceability, Stitch V22 fidelity, Spring Boot/Postgres/Next.js invariants, security, QA (`smartpark-00..15`), React/Next.js/a11y best practices (`vercel-*`, `web-design-guidelines`) | Never overridden by external skills |

**Local Tracker & Doc Convention for Matt Pocock Skills:** Do not scaffold a duplicate `docs/agents/` directory. Store approved policy/architecture decisions in `Docs/agent/DECISIONS.md`, optional local specs in `Docs/specs/`, optional local tickets in `Docs/tickets/`, and domain glossary updates in `Docs/agent/GLOSSARY.md` (created only when requested).

## 3. Adaptive Unified Workflow

For large or ambiguous features, follow the ordered stages below; for small, well-specified tasks or bug fixes already defined in SRS V4.2, skip unnecessary upstream stages and **never re-brainstorm approved SRS business rules**:

1. **Requirement Analysis** (`smartpark-02-requirements`, `research` / `wayfinder`)
2. **Requirement Clarification** (`grill-me` / `grilling`, `to-questionnaire` for open PO policies)
3. **Specification** (`to-spec` — single spec per task)
4. **Ticket Breakdown** (`to-tickets` — single ticket graph per spec)
5. **Technical Brainstorming** (`brainstorming` — only when technical/UI design is not already locked by SRS/Stitch)
6. **Implementation Plan** (`writing-plans` — single plan per task, approved for complex work)
7. **Implementation & Subagents** (`executing-plans`, `subagent-driven-development`, `using-git-worktrees` when isolation is needed)
8. **TDD** (`test-driven-development`)
9. **Debugging** (`systematic-debugging` when failures occur; 3-attempt circuit breaker → record `BLOCKED`)
10. **Code Review** (`requesting-code-review`, `receiving-code-review`, `smartpark-14-git-review`)
11. **Verification & Quality Gates** (`verification-before-completion`, `smartpark-11-qa`, `Docs/agent/QUALITY_GATES.md`)
12. **Human Acceptance** (explicit user approval required before `Accepted`)
13. **Git Commit** (only when explicitly authorized by the user)
14. **Retrospective** (`retro` — optional post-session workflow tuning)

If a skill does not exist or does not apply to a task, skip it honestly — never claim a skill was executed if it was not.

## 4. Conflict Prevention & Mandatory Project Rules

- **Single Owner:** Never assign two skills to the same step; never create duplicate specs or duplicate implementation plans for the same task; never let two subagents edit the same file concurrently.
- **Scope & Requirements:** Never write code before understanding requirements and acceptance criteria; never modify files outside task scope; never skip acceptance criteria; never alter SRS V4.2 or invent unresolved financial policies (`D01..D13`, `D-V3-01..08`).
- **Evidence-First Verification:** Strictly distinguish `Code Written`, `Build Passed`, `Unit Tests Passed`, `Integration Tests Passed`, `UI Verified`, `Regression Tested`, and `Accepted` (see `Docs/agent/QUALITY_GATES.md`). Never claim tests passed or UI verified without running actual commands/checks and reporting real output.
- **Code & Design Integrity:** Never weaken tests, disable ESLint/TypeScript, use unsafe type assertions, remove existing functionality, change approved architecture, or delete/regenerate original Stitch V22 screens without authorization.
- **Git & Security Safety:** Always review `git diff` before finishing any task. Never expose credentials, tokens, cookies, or signed URLs. Never run `git reset --hard`, `git push --force`, delete branches, auto-commit, auto-merge into `main`, push, or deploy to production without explicit permission.

## 5. Communication, Language & Session Handoff

- **Ngôn ngữ bắt buộc (Tiếng Việt):** Toàn bộ nội dung trao đổi với người dùng — bao gồm báo cáo, giải thích, câu hỏi làm rõ, nút chọn (`ask_question`), thông báo xác nhận trước khi thực hiện lệnh và **lời hỏi xác nhận trước khi commit / push / submit** — phải viết bằng **tiếng Việt** rõ ràng, dễ hiểu.
- **Session Handoff:** Use synthetic data only. Report actual commands, results, source IDs, and evidence paths. Update `Docs/agent/STATE.md` before ending every session.

## 6. Hard Engineering Invariants (Bắt buộc cho mọi thay đổi Code)

### A. Cấu trúc & Trình bày (Ưu tiên số 1)

- **Backend (Modular Monolith):** Tổ chức code trong `Server/src/main/java/com/smartpark/modules/<ten-module>/{controller,service,dto,repository,entity}`. Cấu hình ở `config/`, dùng chung ở `common/`. Thư mục `src/test/` phải phản chiếu đúng `src/main/`.
- **Frontend (Feature-based / bulletproof-react):** Đồng bộ tên feature khớp 1–1 với module Backend trong `Client/apps/<app>/src/features/<ten-feature>/{api,components,hooks,types,pages,__tests__}`. Mọi route `src/app/**/page.tsx` của Next.js App Router chỉ đóng vai trò **thin wrapper** (3–5 dòng import/render từ `features/<ten-feature>/pages/`).
- **Định dạng báo cáo cuối mỗi lô/task:** Luôn trình bày ngắn gọn theo 4 mục: (1) Danh sách file đã tạo/sửa/di chuyển, (2) File bị ảnh hưởng ngoài phạm vi (nếu có), (3) Kết quả chạy lệnh kiểm thử/build thực tế, (4) Hash commit (nếu được phép commit) hoặc nguyên nhân lỗi.

### B. Bảo mật Backend & API

- **Secrets & Sandbox:** Cấm hardcode secret, API key, JWT secret, mật khẩu DB hay commit `.env`. Các tính năng sandbox/test (nạp tiền giả lập, 2FA dev `123456`, tài khoản mẫu) chỉ được bật ở `@Profile("dev")` / `@Profile("test")` và khóa chặt ở production.
- **SQL & JSONB:** Bắt buộc dùng parameterized query (`?` / `:param`), cấm nối chuỗi với input. Dữ liệu JSON/JSONB phải serialize bằng `ObjectMapper`.
- **Auth & Tenant Isolation (IDOR):** Mọi endpoint đọc/ghi dữ liệu cá nhân/bãi đỗ phải đi qua `tenantAuthorizationService`, lấy `userId` từ `SmartParkPrincipal`.
- **Validation & Headers:** Mọi `@RequestBody` bắt buộc có `@Valid` kèm constraint (`@Size`, `@NotBlank`, `@Min/@Max`). Giữ Security Headers (`CSP`, `HSTS`, `Referrer-Policy`) và kiểm tra `Origin` chống CSRF tại `/api/v1/auth/refresh`.
- **Error Handling:** Cấm trả stack trace, câu lệnh SQL hoặc thông tin nội bộ (tên bảng, class, port) ra response.

### C. Chống lộ thông tin Frontend

- **Env & Bundle Isolation:** Không đưa secret vào `NEXT_PUBLIC_*`. Cấm để tài khoản mẫu, mật khẩu mặc định, hay endpoint `/api/v1/super-admin/**` lọt vào bundle của `go` hoặc `partner`.
- **Dev Accounts & Login:** Tài khoản mẫu và auto-login chỉ tồn tại khi `NODE_ENV === "development"`; ở production phải khởi tạo form rỗng `useState("")` và ẩn toàn bộ danh sách tài khoản mẫu.
- **Proxy & API Routes:** Các route `/api/backend/[...path]` phải chặn path traversal (`..`, `%2e%2e`), áp dụng prefix allowlist riêng từng app, giới hạn body và dùng `getSetCookie()`. Route `/api/alpr` phải kiểm tra auth và giới hạn body.
- **Session, PII & Headers:** Không lưu JWT access token trong `localStorage`/`document.cookie`. Xóa sạch dữ liệu tạm/PII trong `localStorage` khi đăng xuất. Giữ `poweredByHeader: false`, `productionBrowserSourceMaps: false` và đầy đủ `headers()` trong `next.config.ts`. Không để lại `console.log` in token/response body.

### D. Hiệu năng & Giảm độ trễ

- **Database & N+1:** Tuyệt đối tránh N+1 query (không gọi DB trong vòng lặp); dùng batch query (`ANY(?)` / `GROUP BY`), `JOIN FETCH` hoặc DTO projection. Đánh index cho cột `WHERE`, `JOIN`, `ORDER BY` và dùng `batchUpdate` khi insert nhiều dòng.
- **Pagination & SQL KPI:** Mọi API danh sách phải có phân trang/`LIMIT` mặc định. Phép thống kê `SUM`/`COUNT` phải tính dưới SQL, không load toàn bảng vào JVM.
- **Backend Latency:** Dùng `@Transactional(readOnly = true)` cho hàm chỉ đọc; không gọi HTTP bên thứ 3 trong `@Transactional`. Giữ bật nén Gzip (`server.compression.enabled: true`) và `@Cacheable` + `@CacheEvict` cho dữ liệu ít thay đổi.
- **Frontend Speed:** Gộp request độc lập vào `Promise.all()`, tránh waterfall và double-fetch khi mount. Sau mutation chỉ refetch đúng domain bị ảnh hưởng và bọc Context value trong `useMemo`. Dùng `next/dynamic(..., { ssr: false })` cho component nặng và debounce/useDeferredValue cho ô tìm kiếm.
