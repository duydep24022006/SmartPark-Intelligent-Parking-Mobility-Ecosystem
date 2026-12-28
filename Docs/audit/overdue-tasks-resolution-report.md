# Báo Cáo Rà Soát & Xử Lý Các Hạng Mục Quá Hạn (SmartPark V4.2)

- **Ngày kiểm toán:** `2026-12-16`
- **Tài liệu nguồn:** `SmartPark_Ke_hoach_V4.1_Giu_form_cu.xlsx` (sheet `Task theo tuần` & `Nhật ký làm việc`)
- **Kết quả tổng quan:**
  - Tổng số task quá hạn phát hiện trước khi xử lý (hạn `2026-12-15`): **24 task**
  - **Đã thay thế (bỏ hạng mục cũ):** **1 task** (`UI-01`)
  - **Còn thiếu thật sự → Đã triển khai mới & kiểm chứng:** **3 task** (`T005` bổ sung Docker Compose, `T006` CI/Secrets/README, `T008` OpenAPI 3.0.3)
  - **Đã hoàn thành thật từ trước (nâng cấp vượt yêu cầu mock → live PostgreSQL) → Đã đồng bộ trạng thái & bằng chứng:** **20 task**
  - Tổng số task quá hạn còn lại sau xử lý: **`0 / 78` (`OVERDUE_COUNT=0`)**

---

## 1. Nhóm Hạng Mục Đã Được Thay Thế (Bỏ Artifact Cũ — 1 Task)

| Mã Task | Tên gốc trong kế hoạch | Lý do thay thế & phương án mới | Trạng thái cập nhật |
|---|---|---|---|
| **UI-01** | Xuất HTML tham chiếu 3 portal (artifact cũ) | Artifact ZIP HTML tĩnh cũ không còn giá trị sử dụng; đã được thay thế hoàn toàn bằng **3 ứng dụng Next.js 15 App Router thật** (`Client/apps/control`, `Client/apps/partner`, `Client/apps/go`) kết nối live PostgreSQL và đối chiếu chuẩn Stitch V22 (`Design/baseline/`, `Design/repaired/`). | `[ĐÃ THAY THẾ]` (đóng khỏi danh sách quá hạn) |

---

## 2. Nhóm Hạng Mục Còn Thiếu Thật Sự → Đã Triển Khai Bổ Sung & Kiểm Chứng (3 Task)

| Mã Task | Hạng mục còn thiếu | Sản phẩm đã tạo mới | Bằng chứng kiểm chứng |
|---|---|---|---|
| **T005** *(bổ sung)* | Thiếu cấu hình Docker Compose cho PostgreSQL 14 & Redis 7 | `docker-compose.yml` (PostgreSQL 14.15 + Redis 7 + healthcheck + volume bền vững) | `yaml.safe_load` hợp lệ (`services`, `volumes`); Flyway `V001–V010` + `DevSeedRunner` (18 users, 6 bãi đủ 6 loại hình gồm `MINI_APARTMENT MANUAL`). |
| **T006** | Thiếu CI build/test, mẫu cấu hình secrets và README dự án | `.github/workflows/ci.yml` (3 jobs: Backend Java 21 Maven test, Frontend pnpm typecheck/build 3 apps, Python `py_compile AlprService`), `.env.example` (không chứa secret thật), `README.md` | `yaml.safe_load` hợp lệ cho `ci.yml`; `py_compile` `AlprService/app.py` PASS; `README.md` đầy đủ lệnh chạy 4 thành phần & danh sách tài khoản test. |
| **T008** | Thiếu đặc tả OpenAPI 3.0 cốt lõi | `Docs/api/openapi-v4.2.yaml` (OpenAPI 3.0.3: Health, Public, Auth đa cổng, Control, Partner, Go, AI ALPR, `If-Match`/`ETag`, `Idempotency-Key`, bảng mã lỗi `401/403/404/409/422/429`) | `yaml.safe_load` hợp lệ (`openapi`, `info`, `servers`, `components`, `paths`); khớp 100% với `Docs/postman/POSTMAN_BACKEND_TEST_GUIDE.md`. |

---

## 3. Nhóm Hạng Mục Đã Hoàn Thành & Kiểm Chứng Thực Tế Trước Đó (20 Task)

| Nhóm | Mã Task | Bằng chứng xác nhận thực tế |
|---|---|---|
| **Phân tích & Thiết kế** | `T001`, `T002`, `T007`, `V3-UI-01` | `SmartPark_SRS_V4.2_Hop_nhat.docx` (đã cập nhật Phụ lục V4.2.1 `C.1–C.6`), `Docs/agent/DECISIONS.md`, `Docs/audit/traceability.csv`, `ControlShell.tsx` & `PartnerShell.tsx` split-pane Sidebar cố định. |
| **Database & Backend Nền tảng** | `T003`, `BE-00`, `T012` | Flyway `V001–V010` trên PostgreSQL 14 thực; `mvn test` đạt **73/73 PASS** (`0` fail, `0` error), bao gồm vá triệt để 3 lỗi bảo mật `AuthService` (`FR-M1-04`, `FR-M1-06`, `BE-03`). |
| **Frontend Monorepo & Control 13 Trung tâm** | `FE-00`, `FE-01/02`, `FE-03`, `FE-05`, `FE-06`, `FE-07`, `V3-FE-01` | `tsc --noEmit` 0 lỗi, `next lint` 0 lỗi, `next build` PASS cả 3 cổng (`Control 17/17`, `Partner 16/16`, `Go 13/13`); nâng cấp toàn bộ các màn hình từ mock sang **100% live PostgreSQL** (xóa sạch dữ liệu giả). |
| **Quản trị Nghiệp vụ Control & Governance** | `V31-01`, `T018`, `T020`, `T024`, `T026`, `T108` | 12 module Package-by-Feature (`PartnerManagementService`, `CapacityManagementService`, `CustomerManagementService`, `ControlStaffService`, `SecuritySessionService`, `LotCapabilityGovernanceService`, `AuditService`); `ControlCenterAuditIntegrationTest` 8/8 PASS, `LotCapabilityGovernanceIntegrationTest` 2/2 PASS. |

---

## 4. Xác Nhận Toàn Vẹn Tài Liệu Kế Hoạch
- File `SmartPark_Ke_hoach_V4.1_Giu_form_cu.xlsx`: `25/25` tệp XML/rels hợp lệ, toàn bộ công thức tự động giữ nguyên, kết quả kiểm tra lại bằng script: **`OVERDUE_COUNT = 0 / 78`**.
- Các hạng mục Tuần 2–4 chưa đến hạn tiếp tục giữ nguyên tiến độ theo kế hoạch hiện hành.
