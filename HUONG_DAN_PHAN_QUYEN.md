# Hướng dẫn bật phân quyền app quản lý lớp học (làm 1 lần)

> Không gửi mật khẩu qua chat cho bất kỳ ai. Mật khẩu chỉ nhập trong Firebase Console và màn hình đăng nhập của app.

## Thứ tự an toàn (quan trọng, làm đúng thứ tự)
1. **Sao lưu trước:** Firebase Console → Realtime Database → Data → dấu ⋮ → Export JSON, lưu file dự phòng.
2. **Bật đăng nhập:** Authentication → Sign-in method → Email/Password → Enable → Save.
3. **Tạo tài khoản giáo viên:** Authentication → Users → Add user → email của cô + mật khẩu mạnh. Bấm vào user, **copy UID**.
4. **Khai báo giáo viên:** Realtime Database → Data → tạo node `teachers`, trong đó tạo con tên là UID vừa copy, giá trị `true` (kiểu boolean).
   - Từ thời điểm này app mới tự bật khoá cứng trên mọi máy (trước đó app ở giai đoạn chuyển tiếp, chưa khoá, để cô không bị tự khoá ngoài app).
5. **Deploy code mới** (push GitHub) rồi mở app giáo viên, đăng nhập bằng email/mật khẩu ở thanh trên cùng, kiểm tra cộng sao thử 1 lần.
6. **Tạo mã phụ huynh:** trong app giáo viên bấm nút 🔑 Mã phụ huynh → Tạo mã cho từng bé → Sao chép link, gửi Zalo **cá nhân** từng phụ huynh (không gửi nhóm lớp). Link chung cả lớp từ nay chỉ để xem.
7. **Publish rules sau cùng:** Realtime Database → Rules → xoá nội dung cũ, dán toàn bộ file `database.rules.json` → Publish.

## Kiểm tra 4 trường hợp sau khi publish
1. Mở link giáo viên ở trình duyệt ẩn danh (chưa đăng nhập): chỉ xem, nút ghi bị khoá.
2. Đăng nhập giáo viên: cộng sao/sửa được bình thường.
3. Mở link riêng của 1 phụ huynh: chỉ tương tác được trên tên con mình, nộp điểm báo "Đã gửi, cô sẽ ghi nhận"; mở app giáo viên thấy điểm được ghi nhận.
4. Mở link phụ huynh chung (không có mã): chỉ xem, nút nộp điểm/quay quà bị khoá; đổi tên bạn khác không nộp được.

## Trần điểm ở nhà (chống lạm dụng, cô chỉnh trong js/auth.js mục CAPS và database.rules.json)
- Mỗi lần gửi: đọc tối đa 5 lượt, viết tối đa 10 sao, sticker tối đa 2 cái, dặn dò 5 sao.
- Mỗi ngày mỗi bé: điểm ở nhà tối đa 30 sao, thả tim tối đa 20 lần.

## Khi mã phụ huynh bị lộ / chuyển tiếp nhầm
App giáo viên → 🔑 Mã phụ huynh → Đổi mã cho bé đó, gửi link mới. Mã cũ lập tức hết tác dụng.

## Rollback khẩn cấp
Nếu đăng nhập lỗi sau khi publish rules: vào Realtime Database → Rules, tạm dán lại rules cũ để mở app, sửa xong publish lại `database.rules.json`. Lưu ý rules cũ mở toàn bộ dữ liệu, chỉ dùng tạm thời ngắn.
