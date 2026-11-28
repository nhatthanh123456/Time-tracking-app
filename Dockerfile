# ==============================================================================
# Multi-Stage Hardened Dockerfile — Hệ Thống Chấm Công Quán Cà Phê (PWA)
# - Stage 1: Biên dịch & nén gọn mã nguồn (không xuất source map)
# - Stage 2: Chạy bằng Nginx không quyền root (non-root), KHÔNG chứa src/ hay .env
# ==============================================================================

# --- Stage 1: Build ---
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Nhận cấu hình Firebase qua build-arg (không lưu file .env vào image cuối)
ARG VITE_FIREBASE_API_KEY
ARG VITE_FIREBASE_AUTH_DOMAIN
ARG VITE_FIREBASE_PROJECT_ID
ARG VITE_FIREBASE_STORAGE_BUCKET
ARG VITE_FIREBASE_MESSAGING_SENDER_ID
ARG VITE_FIREBASE_APP_ID

COPY index.html vite.config.js sw.js ./
COPY public ./public
COPY src ./src

RUN npm run build

# --- Stage 2: Production (Siêu nhẹ, bảo mật non-root, không chứa mã nguồn gốc) ---
FROM nginxinc/nginx-unprivileged:1.27-alpine AS production

# Copy cấu hình Nginx bảo mật
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Chỉ copy duy nhất thư mục dist/ đã biên dịch & nén gọn
COPY --from=builder --chown=nginx:nginx /app/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ >/dev/null 2>&1 || exit 1

USER nginx
CMD ["nginx", "-g", "daemon off;"]
