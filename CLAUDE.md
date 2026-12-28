# CLAUDE.md

## Stack
- Android: Kotlin 1.9.0, AGP 8.2.0, Gradle 8.2 (wrapper), Groovy DSL, minSdk 26, compileSdk/targetSdk 34, viewBinding. Build butuh JDK 17.
- Web: `docs/index.html` + modul ES di `docs/lib/`, HTML/CSS/JS statis tanpa dependency (chat untuk API NusaGate, format OpenAI).
  - `lib/extract.js`: ambil teks dari PDF/DOCX/XLSX/PPTX/teks di browser (parser sendiri, `DecompressionStream`).
  - `lib/redact.js`: sensor nomor ≥9 digit, email, dan daftar nama → `[NAMA_1]` dsb. sebelum dikirim; dikembalikan saat tampil.
  - `lib/vault.js`: arsip chat terenkripsi di IndexedDB (PBKDF2 600k + AES-GCM); kunci hanya di memori tab.
  - Gambar dikirim sebagai `image_url` data URL (maks 2048 px) dan tidak disensor.

## Command
Jalankan dari `FocusLock_with_workflow/FocusLock/`. Butuh JDK 17 dan Android SDK (`ANDROID_HOME` atau `local.properties`).
- Build: `./gradlew assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`
- Lint: `./gradlew lint` (lint bawaan AGP, belum ada konfigurasi khusus)
- Test: belum ada test (tidak ada `src/test` atau `src/androidTest`)
- Web: tidak ada build. Modul ES butuh server HTTP (bukan `file://`), mis. `python3 -m http.server -d docs`; uji dengan Playwright

## Struktur kunci
- `FocusLock_with_workflow/FocusLock/app/src/main/java/com/focuslock/`: `MainActivity` (set timer), `LockActivity` (layar kunci), `FocusService` (foreground service)
- `FocusLock_with_workflow/FocusLock/app/src/main/`: `AndroidManifest.xml` dan `res/` (layout, tema, ikon)
- `.github/workflows/android-build.yml` (CI) · `docs/` (web chat)

## Konvensi
- Commit: Conventional Commits, `type(scope): ringkasan` (feat, fix, build, ci, docs, refactor, test, chore).
- Jangan tambah dependency di `app/build.gradle` tanpa persetujuan.
- Repo ini publik: jangan commit API key atau secret.

## Catatan
- Sudah ada: Gradle wrapper 8.2, `app/proguard-rules.pro`, `gradle.properties` (`android.useAndroidX=true`), ikon launcher, dan CI.
- CI jalan saat push dan pull request ke `main`, lalu upload APK debug sebagai artifact `focuslock-debug-apk`.
- Environment cloud Claude Code bawaan hanya punya JDK 21 dan tidak punya Android SDK. Gradle 8.2 tidak jalan di JDK 21, jadi build Android diverifikasi lewat CI.
