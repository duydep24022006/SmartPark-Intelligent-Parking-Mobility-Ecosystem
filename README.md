# SmartPark V4.2 — Intelligent Parking & Mobility Ecosystem

Hệ sinh thái quản lý bãi đỗ xe thông minh theo mô hình sức chứa tổng (`available = capacity - present - held`), vận hành đồng bộ 3 cổng ứng dụng độc lập kết nối chung một Backend Spring Boot Modular Monolith, PostgreSQL 14 và dịch vụ AI ALPR cục bộ.

## 1. Kiến trúc hệ thống

| Thành phần | Công nghệ | Cổng local | Vai trò |
|---|---|---|---|
| **Backend API (`Server/`)** | Java 21, Spring Boot 3, Flyway (`V001–V010`), PostgreSQL 14 | `:8080` | Xác thực JWT + HttpOnly Cookie, RBAC & cô lập theo `lot_id`, 12 module Control, 6 module Partner, Go Customer APIs, sổ cái ví append-only |
| **SmartPark Control (`Client/apps/control/`)** | Next.js 15 App Router, TypeScript, Tailwind CSS | `:3001` | 13 trung tâm quản trị nền tảng (`SYS_ADMIN`, `SYS_ACCOUNTANT`, `SYS_SUPPORT`), 2FA bắt buộc |
| **SmartPark Partner (`Client/apps/partner/`)** | Next.js 15 App Router, `@smartpark/ui` | `:3002` | Vận hành bãi xe (`OWNER`, `MANAGER`, `GUARD`), cô lập 1–1 mặc định (đa bãi có điều kiện cùng Chủ bãi), Trạm Cổng G01 & Kiosk G02 đồng bộ realtime |
| **SmartPark Go (`Client/apps/go/`)** | Next.js 15 App Router, mobile-first | `:3003` | Ứng dụng tài xế (`DRIVER`), SmartPass QR ISO/IEC 18004 động 60s, ví điện tử, đặt chỗ, khóa chống trộm, Find My Car |
| **AI ALPR Service (`AlprService/`)** | Python 3.12, FastAPI, `fast-alpr` (YOLO-v9 + CCT ONNX) | `:8090` | Phát hiện & đọc biển số xe Việt Nam cục bộ trên CPU (~100ms/ảnh, vẽ khung xanh lá) |

## 2. Hướng dẫn khởi chạy nhanh (Local Development)

### Bước 1: Hạ tầng PostgreSQL 14 (+ Redis tùy chọn)
```bash
cp .env.example .env
docker compose up -d
```

### Bước 2: Chạy Backend Spring Boot (`:8080`)
```bash
cd Server
SPRING_PROFILES_ACTIVE=dev ./mvnw spring-boot:run
```
Chạy toàn bộ bộ kiểm thử tự động (73 Unit + Real PostgreSQL 14 Integration Tests):
```bash
cd Server
./mvnw test
```

### Bước 3: Chạy 3 cổng Frontend (`:3001`, `:3002`, `:3003`)
```bash
cd Client
pnpm install
pnpm --filter @smartpark/control dev -p 3001
pnpm --filter @smartpark/partner dev -p 3002
pnpm --filter @smartpark/go dev -p 3003
```

### Bước 4: Chạy dịch vụ AI ALPR đọc biển số (`:8090`, tùy chọn — có fallback nhập tay)
```bash
cd AlprService
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt
.venv/Scripts/python -m uvicorn app:app --host 127.0.0.1 --port 8090
```

## 3. Tài khoản kiểm thử dữ liệu mẫu (Mật khẩu chung: `SmartPark@2026`, TOTP Control: `123456`)

- **Control (`:3001`):** `admin.dev@smartpark.local` (`SYS_ADMIN`), `accountant.dev@smartpark.local` (`SYS_ACCOUNTANT`), `support.dev@smartpark.local` (`SYS_SUPPORT`)
- **Partner (`:3002` — cô lập 1–1 mặc định từng bãi):**
  - *SmartPark Cầu Giấy:* `owner.alpha@smartpark.local`, `manager.alpha@smartpark.local`, `guard.alpha@smartpark.local`
  - *Chung cư Mini An Phát:* `owner.beta@smartpark.local`, `guard.beta@smartpark.local`
  - *4 bãi độc lập khác:* `owner.horizon@smartpark.local`, `owner.nghiado@smartpark.local`, `owner.sunrise@smartpark.local`, `owner.ngo68@smartpark.local`
- **Go (`:3003`):** `driver.dev@smartpark.local`, `driver.lan@smartpark.local`, `driver.binh@smartpark.local`, `driver.tuan@smartpark.local`

## 4. Tài liệu kỹ thuật & Kiểm thử
- Đặc tả nghiệp vụ SRS: `SmartPark_SRS_V4.2_Hop_nhat.docx`
- Kế hoạch triển khai: `SmartPark_Ke_hoach_V4.1_Giu_form_cu.xlsx`
- Đặc tả OpenAPI 3.0.3: `Docs/api/openapi-v4.2.yaml`
- Hướng dẫn kiểm thử Postman toàn bộ API: `Docs/postman/POSTMAN_BACKEND_TEST_GUIDE.md`
- Báo cáo kiểm toán Backend: `Docs/audit/control-backend-audit-v4.2.md`
