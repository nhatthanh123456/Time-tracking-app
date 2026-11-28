/**
 * Quản lý PWA (Progressive Web App) & Tự động cập nhật phiên bản mới
 * - Đăng ký Service Worker ngay lập tức (không bị lỡ sự kiện window.load)
 * - Kiểm tra bản cập nhật mỗi khi mở app, quay lại app hoặc mỗi 30 giây
 * - Tự động tải lại sang phiên bản mới nhất ngay khi có bản deploy mới
 */

let deferredInstallPrompt = null;

export function initPWA(onInstallAvailable) {
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    let refreshing = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    const registerSW = () => {
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
        // Kiểm tra cập nhật ngay lập tức
        reg.update().catch(() => {});

        // Kiểm tra cập nhật mỗi 30 giây
        setInterval(() => {
          reg.update().catch(() => {});
        }, 30000);

        // Kiểm tra cập nhật ngay khi người dùng mở lại app từ nền
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      }).catch((err) => {
        console.warn('Không thể đăng ký Service Worker:', err);
      });
    };

    if (document.readyState === 'complete') {
      registerSW();
    } else {
      window.addEventListener('load', registerSW);
    }
  }

  // Bắt sự kiện cài đặt PWA trên Android / Chrome / Edge
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (typeof onInstallAvailable === 'function') {
        onInstallAvailable(true);
      }
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      if (typeof onInstallAvailable === 'function') {
        onInstallAvailable(false);
      }
    });
  }
}

export async function triggerPWAInstall() {
  if (!deferredInstallPrompt) return false;
  deferredInstallPrompt.prompt();
  const choice = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  return choice && choice.outcome === 'accepted';
}
