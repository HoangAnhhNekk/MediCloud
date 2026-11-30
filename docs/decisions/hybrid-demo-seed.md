# Khởi tạo dữ liệu demo cho Hybrid Cloud

Phạm vi theo yêu cầu của chủ dự án gồm dữ liệu giả lập, tài khoản trình diễn, chuẩn bị cơ sở dữ liệu sau migration và kiểm thử hai portal. Clinical API chịu trách nhiệm khởi tạo dữ liệu. CI kiểm tra trên PostgreSQL riêng. CD qua `MediCloud-Deploy` dùng cấu hình OpenStack tương ứng với image đã build.

- `db-migrate` chạy Prisma migration, rồi chạy seed khi `MEDICLOUD_SEED_DEMO=true` và `MEDICLOUD_ENV` là `demo` hoặc `development`. AWS EC2 tiếp tục phục vụ hai portal qua WireGuard tới Clinical API trên OpenStack.
- Seed dùng các định danh dành riêng cho demo, chỉ tạo bản ghi còn thiếu và giữ các thay đổi sau khi sử dụng. Mật khẩu từ môi trường chỉ được dùng để tạo tài khoản mới. Hồ sơ khám mẫu là dữ liệu giả lập và không sinh thêm thông điệp outbox.
- Tài khoản quản trị demo sử dụng quyền cơ sở của `RECEPTIONIST`. Tài khoản `AUDITOR` chỉ có số liệu tổng hợp và nhật ký. Xác thực người dùng và kiểm tra cơ sở vẫn được thực thi phía máy chủ.
- Kiểm thử bao gồm seed lặp và đồng thời, bảo toàn trạng thái đã thay đổi, đăng ký, đặt/đổi/hủy lịch, luồng từ tiếp nhận đến hoàn tất khám, ủy quyền, quản trị và truy cập trái vai trò hoặc trái cơ sở.

Việc phát hành image và kích hoạt môi trường demo thuộc quy trình triển khai của `MediCloud-Deploy`.
