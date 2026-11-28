# ☕ Hệ Thống Chấm Công, Quản Lý Thu Nhập & Chat Nội Bộ Quán Cà Phê (PWA)

Ứng dụng web app PWA tối giản, viết bằng **HTML5 + CSS thuần + JavaScript ES6+** cho sinh viên dễ đọc hiểu, hoạt động mượt mà trên **mọi điện thoại (iPhone / Android)** và **máy tính (Admin Dashboard)**.

---

## 1. Cấu trúc mã nguồn tối giản

```text
d:\Hệ thống chấm công\
├── index.html                  # Trang chính PWA
├── sw.js                       # Service Worker hỗ trợ cài app & offline
├── public/manifest.webmanifest # Khai báo cài đặt PWA ra màn hình chính
├── firestore.rules             # Luật bảo mật phân quyền Firebase Firestore
├── src/
│   ├── css/
│   │   ├── main.css            # Hệ thống màu sắc & nút bấm chuẩn cảm ứng
│   │   └── calendar.css        # CSS Lịch 4 chấm màu, PIN, Admin PC/Mobile & Chat
│   └── js/
│       ├── config.js           # Cấu hình 4 ca (Sáng, Chiều, Tối, Khuya) & định dạng tiền
│       ├── shifts.js           # Bộ tính giờ & lương (kể cả ca khuya 23:30-07:00 qua đêm)
│       ├── storage.js          # Lưu trữ Dual-Mode (Firebase Firestore + LocalStorage)
│       ├── state.js            # Quản lý trạng thái đăng nhập PIN & phân quyền
│       ├── seed-data.js        # Dữ liệu mẫu: 1 Chủ quán (Admin) + 25 Nhân viên Part-time
│       ├── pwa.js              # Đăng ký Service Worker & banner cài đặt PWA
│       ├── calendar.js         # Giao diện Nhân viên: Lịch 4 chấm màu, chấm công 1 chạm, nhượng ca
│       ├── admin.js            # Giao diện Admin: Bảng rộng PC / Thẻ Mobile, Thưởng/Phạt, Chốt sổ
│       ├── chat.js             # Kênh Chat nhóm chung, gửi ảnh nén, nhận nhượng ca & Chat 1-1
│       └── app.js              # Điểm khởi chạy: Đăng nhập chọn tên + PIN 4 số & điều hướng
└── tests/                      # 331 bài kiểm thử tự động (4 tầng Tiers 1-4)
```

---

## 2. Tài khoản mẫu có sẵn để dùng thử ngay

* **Chủ quán (Admin):** Chọn `Nguyễn Quốc Huy` $\rightarrow$ Mã PIN: **`8888`** (hoặc `9999`)
* **25 Nhân viên Part-time:** Chọn bất kỳ nhân viên nào (VD: `Lê Hoàng Long`, `Trần Mai Phương`,...) $\rightarrow$ Mã PIN: **`1234`**

---

## 3. Cách chạy dự án trên máy tính

Mở PowerShell tại thư mục `d:\Hệ thống chấm công` và chạy:

```powershell
# 1. Chạy ứng dụng để dùng thử trực tiếp trên trình duyệt (PC & điện thoại cùng Wi-Fi)
npm.cmd run dev -- --host

# 2. Chạy toàn bộ 331 bài kiểm thử tự động
npm.cmd test

# 3. Đóng gói bản chính thức ra thư mục dist/
npm.cmd run build
```

---

## 4. Cách đưa lên Google Firebase Hosting (Miễn phí 0đ cho cả quán 25 người)

1. Tạo dự án miễn phí tại [Firebase Console](https://console.firebase.google.com/), bật **Cloud Firestore** và điền thông số dự án vào `src/js/firebase-config.js`.
2. Chạy 3 lệnh sau để phát hành lên link `https://`:
   ```powershell
   firebase.cmd login
   npm.cmd run build
   firebase.cmd deploy
   ```
3. Gửi link cho 25 nhân viên mở bằng **Safari (iPhone)** hoặc **Chrome (Android)** rồi bấm **"Thêm vào Màn hình chính"** để dùng như ứng dụng thật!
