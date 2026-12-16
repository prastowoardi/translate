# Translate

Aplikasi floating translator lintas platform (**macOS & Windows**) untuk kebutuhan **baca & balas pesan sehari-hari** (WhatsApp, Slack, Telegram, WeChat, Discord, Email, dll).

## Fitur Utama
- **Menu Bar (macOS) & System Tray (Windows):** Jalan ringan di background tanpa memenuhi taskbar/dock.
- **Simpel & Auto-Detect Dua Arah (`ID⇄EN`):**
  - Ketik atau paste teks langsung auto-translate saat mengetik.
  - Bahasa Indonesia otomatis diterjemahkan ke Inggris, dan Bahasa Inggris (atau bahasa lain) otomatis ke Indonesia; untuk bahasa lain seperti Mandarin (`简中` / `繁中`) tinggal pilih manual lewat pill bahasa di atas.
  - Shortcut global `Cmd+Shift+E` (macOS) / `Ctrl+Shift+E` (Windows) untuk membuka popup & menerjemahkan teks yang diblok.
- **Mesin Gemini AI (Free Tier):**
  Pakai API key gratis dari [Google AI Studio](https://aistudio.google.com/apikey) (tanpa kartu kredit), mendukung auto-detect `ID⇄EN` dua arah serta pilihan gaya bahasa (*Natural / Santai / Sopan / Singkat*) dan *Nuansa*.
- **Bahasa Bawaan + Bisa Ditambah:** Indonesia, Inggris, Mandarin Sederhana (`zh-CN`), Mandarin Tradisional (`zh-TW`), serta daftar bahasa tambahan & input bahasa custom di Settings.

## Cara Menjalankan
```bash
npm install
# Jika binary Electron belum terunduh (misal pada npm 12+):
node node_modules/electron/install.js
npm start
# Khusus Linux (otomatis menangani chrome-sandbox jika diperlukan):
npm run start:linux
```

## Menjalankan Terus di Background (Auto-Start saat Login)
- **macOS (LaunchAgent):**
  ```bash
  bash scripts/install-mac-service.sh
  ```
  Untuk menghapus: `bash scripts/uninstall-mac-service.sh`
- **Windows (Startup Background tanpa jendela CMD):**
  1. Pastikan sudah menjalankan `npm install` di folder `Translate`.
  2. Klik dua kali `scripts/install-windows-startup.bat` (otomatis jalan sekarang dan tiap kali login Windows, tanpa perlu hak Admin).
  3. Untuk menjalankan manual tanpa CMD kapan saja: klik dua kali `scripts/start-windows-hidden.vbs`.
  4. Untuk menghapus dari startup: klik dua kali `scripts/uninstall-windows-startup.bat`.
- **Linux (Application Menu + Autostart `.desktop`):**
  ```bash
  bash scripts/install-linux-service.sh
  ```
  Untuk menghapus: `bash scripts/uninstall-linux-service.sh`

> Selain script di atas, Translate juga memiliki opsi **Jalankan otomatis saat login** di menu Settings (`app.setLoginItemSettings`) untuk Mac & Windows.

> Catatan macOS: Jika ingin fitur *auto-copy teks yang diblok* saat menekan shortcut bekerja di semua aplikasi, izinkan akses **Accessibility** untuk Electron/Translate di *System Settings → Privacy & Security → Accessibility*. Alternatif tanpa izin Accessibility: aktifkan mode **⚡ Auto-popup saat Copy** di titlebar/Settings, lalu cukup tekan `Cmd+C` (`Ctrl+C`) di Telegram, WhatsApp, atau aplikasi mana saja agar popup langsung muncul & menerjemahkan.

## Build Installer (.dmg Mac / .exe Windows / .AppImage & .deb Linux)
Install `electron-builder` sebagai devDependency (`npm install -D electron-builder`), lalu jalankan:
- **macOS:** `npm run build:mac`
- **Windows:** `npm run build:win`
- **Linux:** `npm run build:linux`
