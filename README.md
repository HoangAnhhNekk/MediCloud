# MediCloud — Nền tảng Y tế Số Đa Cơ sở

MediCloud là hệ thống quản lý khám chữa bệnh và cổng thông tin y tế số theo kiến trúc **Modular Monolith + BFF**, phân tách rõ hai cổng giao diện theo vai trò (**Cổng Bệnh nhân** và **Cổng Nhân viên y tế**), sử dụng **PostgreSQL** (kèm Row-Level Security), **Prisma**, **Next.js 15**, **Outbox Event Relay**, **Redis** và **Caddy HTTPS**.

---

## 1. Các chức năng chính

### Xác thực & Bảo mật tài khoản
- Đăng ký & đăng nhập bằng **Email + Mật khẩu** lưu trên PostgreSQL (`scrypt` + salt ngẫu nhiên).
- Xác minh email, **Quên mật khẩu / Đặt lại mật khẩu** qua mã token có thời hạn, và **Đổi mật khẩu**.
- Quản lý phiên đăng nhập phía server (`user_sessions`): tự động thu hồi phiên khi đăng xuất hoặc đổi/đặt lại mật khẩu.
- Hỗ trợ xác thực `OIDC client_credentials` giữa BFF và Clinical API khi bật chế độ `MEDICLOUD_ENV=production`.

### Cổng Bệnh nhân (`http://localhost:3000`)
- **Tổng quan**: Thống kê lịch hẹn sắp tới, ca khám hoàn tất, chỉ số sinh hiệu, khung giờ đang mở và đội ngũ bác sĩ theo cơ sở y tế.
- **Đặt lịch khám 3 bước**: Chọn bác sĩ/chuyên khoa → chọn ngày & khung giờ còn trống → nhập hình thức khám, lý do và ghi chú. Người bệnh có thể đổi hoặc hủy lịch. Nhân viên tiếp nhận và check-in trên Staff Portal.
- **Hồ sơ & Kết quả**: Tra cứu lịch sử ca khám đã hoàn tất và nhận xét của bác sĩ.
- **Chỉ số sinh hiệu**: Theo dõi lịch sử đo và biểu đồ diễn biến huyết áp, nhịp tim, thân nhiệt.
- **Hồ sơ & Bảo mật**: Tự cập nhật họ tên, nhóm máu, tiền sử dị ứng, ghi chú điều trị (`PatientProfile`), ủy quyền/thu hồi quyền cho người thân (`GuardianDelegation`), xác minh email và đổi mật khẩu.
- **Nhật ký hoạt động**: Theo dõi lịch sử thao tác tài khoản.

### Cổng Nhân viên y tế (`http://localhost:3001`)
- **Hàng đợi phòng khám**: Tiếp nhận, gọi bệnh nhân (`CALLED`), bắt đầu ca khám (`IN_PROGRESS`), ghi nhận nhiều chỉ số sinh hiệu liên tiếp, đính chính chỉ số có lưu vết phiên bản (`AMENDED`), và xác nhận hoàn tất ca khám (`COMPLETED`).
- **Lịch hẹn cơ sở & Hồ sơ**: Quản lý lịch hẹn toàn cơ sở, xử lý vắng mặt (`NO_SHOW`), kiểm tra hồ sơ bệnh án và nhật ký kiểm toán (`AuditEvent`).
- **Quản trị cơ sở**: Tạo khoa/phòng khám mới, cấp tài khoản nhân viên y tế (`PHYSICIAN`, `RECEPTIONIST`, `NURSE`, `AUDITOR`) và công bố khung giờ khám cho bác sĩ.

### Kiến trúc & An toàn dữ liệu
- **Contract & Validation**: OpenAPI `1.1.0` (`packages/contracts/openapi.json`) kết hợp AJV validation tại HTTP boundary.
- **Cô lập dữ liệu đa cơ sở (Multi-tenant)**: PostgreSQL Row-Level Security (`medicloud_runtime`) theo transaction context, trigger chống `UPDATE`/`DELETE`/`TRUNCATE` trên bảng `audit_events`.
- **Chống đặt trùng / vượt capacity**: Transaction + unique constraint cho slot và booking đồng thời.
- **Tích hợp & Giám sát**: Worker Outbox Relay (`apps/event-relay`), adapter chuẩn hóa FHIR R4 (`LOINC`/`UCUM`), rate limit phân tán qua Redis và metrics Prometheus tại `GET /v1/metrics`.

---

## 2. Cấu trúc thư mục

```text
MediCloud/
├── apps/
│   ├── clinical-api/        # Backend API, Prisma schema/migrations, domain services
│   ├── event-relay/         # Outbox worker gửi sự kiện lâm sàng bất đồng bộ
│   └── patient-portal/      # Next.js 15 App Router + BFF cho Patient (:3000) & Staff (:3001)
├── packages/
│   └── contracts/           # OpenAPI 1.1.0, JSON Schemas & data classification
├── tools/
│   └── perf/                # Kiểm tra query plan PostgreSQL & benchmark tải (Node + k6)
├── tests/                   # Unit, HTTP contract & PostgreSQL integration tests (Vitest)
├── Caddyfile                # Reverse proxy HTTPS/TLS cho môi trường container
├── docker-compose.yml       # Dựng toàn bộ stack (DB, API, Relay, Redis, Portals, Caddy, Backup)
└── .env.example             # Mẫu cấu hình biến môi trường
```

---

## 3. Hướng dẫn cài đặt và chạy dự án

### Cách 1: Chạy trọn bộ bằng Docker Compose (Khuyến nghị)

**Yêu cầu:** Đã cài đặt **Docker** và **Docker Compose**.

1. Clone repository và tạo tệp cấu hình môi trường:
   ```bash
   git clone https://github.com/nekooo2404/MediCloud.git
   cd MediCloud
   cp .env.example .env
   ```
2. Trong `.env` của môi trường local demo, đặt `MEDICLOUD_ENV=development`, `MEDICLOUD_SEED_DEMO=true` và cấp `DEMO_ACCOUNT_PASSWORD` qua cấu hình riêng. Giá trị phải có từ 12 đến 128 ký tự.
3. Build và khởi chạy toàn bộ hệ thống chỉ với 1 lệnh:
   ```bash
   docker compose up -d --build
   ```
   `db-migrate` chạy `prisma migrate deploy` rồi nạp dữ liệu mẫu trước khi Clinical API khởi động. Để bổ sung lịch còn thiếu cho một môi trường demo đang chạy, chạy lại cùng bước chuẩn bị:
   ```bash
   docker compose run --rm db-migrate
   ```

---

### Cách 2: Chạy trực tiếp trên máy local (Không dùng Docker)

**Yêu cầu:** **Node.js >= 22**, **pnpm 10** (`corepack enable`), và **PostgreSQL 15/16+**.

1. Clone repo và cài đặt thư viện:
   ```bash
   git clone https://github.com/nekooo2404/MediCloud.git
   cd MediCloud
   corepack enable
   pnpm install --frozen-lockfile
   ```

2. Tạo `.env` từ mẫu, cấu hình `DATABASE_URL` của PostgreSQL local và bật demo như ở phần Docker Compose:
   ```bash
   cp .env.example .env
   ```

3. Sinh Prisma Client, build backend rồi chạy migration và seed:
   ```bash
   pnpm exec prisma generate --schema apps/clinical-api/prisma/schema.prisma
   pnpm run build:api
   pnpm run db:prepare
   ```

4. Build và khởi chạy các dịch vụ trên 3 terminal riêng biệt:
   - **Terminal 1 — Clinical API (`:4000`)**:
     ```bash
     node --env-file=.env apps/clinical-api/dist/server.js
     ```
     *(Hoặc chạy chế độ dev reload: `pnpm run dev:api`)*
   - **Terminal 2 — Patient Portal (`:3000`)**:
     ```bash
     pnpm run build
     node --env-file=.env node_modules/next/dist/bin/next start apps/patient-portal -p 3000
     ```
     *(Hoặc chế độ dev: `pnpm run dev:patient`)*
   - **Terminal 3 — Staff Portal (`:3001`)**:
     ```bash
     node --env-file=.env node_modules/next/dist/bin/next start apps/patient-portal -p 3001
     ```
     *(Hoặc chế độ dev: `NEXT_PUBLIC_PORTAL_ROLE=staff CLINICAL_API_BASE_URL=http://127.0.0.1:4000 pnpm run dev:staff`)*

---

## 4. Địa chỉ truy cập sau khi chạy

- **Cổng Bệnh nhân (Patient Portal)**: `http://localhost:3000` (hoặc `https://localhost` qua Caddy)
- **Cổng Nhân viên y tế (Staff Portal)**: `http://localhost:3001` (hoặc `https://localhost:8443` qua Caddy)
- **Clinical API Health & Metrics**: `http://localhost:4000/v1/health` · `http://localhost:4000/v1/metrics`

---

## 5. Tài khoản và kịch bản demo

Các tài khoản dùng mật khẩu `DEMO_ACCOUNT_PASSWORD` lúc được tạo. Cấp mật khẩu qua kênh riêng cho người trình diễn. Seed chạy lại giữ nguyên mật khẩu, quyền đã bị thu hồi và thay đổi nghiệp vụ.

| Cổng | Email | Vai trò và chức năng có thể trình diễn |
| --- | --- | --- |
| Patient A | `demo.patient@example.test` | Đặt, đổi và hủy lịch. Xem kết quả khám, sinh hiệu và hồ sơ cá nhân |
| Patient A | `demo.guardian@example.test` | Xem lịch và kết quả người bệnh đã ủy quyền |
| Patient B | `demo.patient-b@example.test` | Xem hồ sơ của cơ sở B để kiểm tra cách ly giữa hai cơ sở |
| Staff A | `demo.receptionist@example.test` | Check-in, điều phối lượt khám, xử lý lịch hẹn |
| Staff A | `demo.physician@example.test` | Khám ca được phân công, ghi và hiệu chỉnh sinh hiệu, hoàn tất hồ sơ |
| Staff A | `demo.nurse@example.test` | Tiếp nhận và ghi sinh hiệu cho ca được phân công tại khu điều dưỡng |
| Staff A | `demo.auditor@example.test` | Xem số liệu tổng hợp và nhật ký kiểm toán |
| Staff A | `demo.admin@example.test` | Tạo khoa, cấp tài khoản nhân viên và công bố lịch. Tài khoản dùng vai trò `RECEPTIONIST` hiện hữu |

Để trình diễn liền mạch, đăng nhập người bệnh và đặt lịch với bác sĩ Phạm Minh Khang. Mở Staff Portal trong một phiên trình duyệt riêng để lễ tân check-in và gọi bệnh nhân. Đăng nhập bác sĩ để bắt đầu khám, lưu sinh hiệu và hoàn tất ca. Quay về Patient Portal để mở **Hồ sơ & Kết quả** và **Chỉ số sinh hiệu**. Có sẵn các ca đã hoàn tất và hàng đợi `DEMO-WAITING-PHYSICIAN`, `DEMO-WAITING-NURSE` để vào thẳng phần khám. Sau khi xử lý các lượt mẫu này, đặt lịch mới để trình diễn lại.

Seed tạo lịch còn thiếu trong 14 ngày theo giờ Việt Nam. Chạy lại với `pnpm run db:seed` sau `pnpm run build:api`, hoặc chạy lại `db-migrate` trong Docker để nối dài lịch. Tài khoản, lịch đã đặt, hồ sơ và nhật ký hiện có được giữ lại.

### Triển khai Hybrid Cloud

GitHub Actions build image Clinical API và Portal. CD ở `MediCloud-Deploy` dùng digest của các image đó, với Portal trên AWS EC2 và Clinical API/PostgreSQL trên OpenStack nối qua WireGuard. Cấu hình `db-migrate` bên OpenStack lấy từ `compose.openstack.yml` của phiên bản ứng dụng đã chọn. Entrypoint `node apps/clinical-api/dist/demo/prepare-database.js` chạy migration trước, sau đó seed khi đủ điều kiện. Clinical API chờ `db-migrate` thành công.

Đặt `MEDICLOUD_ENV=demo` hoặc `development` và `MEDICLOUD_SEED_DEMO=true` trong cấu hình OpenStack của môi trường demo. Cấp `DEMO_ACCOUNT_PASSWORD` qua tệp môi trường bảo vệ trên máy OpenStack hoặc cơ chế secret hiện có của CD. Chỉ container `db-migrate` nhận mật khẩu demo. Với `MEDICLOUD_ENV=production`, bước chuẩn bị chỉ chạy migration. AWS dùng địa chỉ Clinical API qua WireGuard để phục vụ cả hai portal.

## 6. Kiểm thử & Đánh giá hiệu năng

```bash
# Chạy toàn bộ 11 cổng kiểm tra CI (contracts, secret scan, lint, typecheck, test, build, astryx doctor)
pnpm run ci:dry-run

# Chạy bộ unit + integration test với PostgreSQL (cần biến môi trường DATABASE_URL)
pnpm test

# Sau khi build API/Portal và chạy db:prepare trên PostgreSQL local dành riêng cho kiểm thử
pnpm exec playwright install chromium
MEDICLOUD_TEST_DEMO=true pnpm run test:e2e

# Kiểm tra query plan PostgreSQL dưới RLS và benchmark tải đồng thời
pnpm run perf:explain
pnpm run perf:smoke
```
