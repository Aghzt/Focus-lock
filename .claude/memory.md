# Memory

## 2026-12-28: infra build Android, peta alur data, review

### Lesson Learned
1. Yang bikin lambat: environment cloud bawaan hanya punya JDK 21, tanpa Android SDK, dan
   `services.gradle.org` dialihkan ke `downloads.gradle.org` yang diblokir. Akibatnya `./gradlew`
   tidak bisa dijalankan, dan build Android cuma bisa diverifikasi lewat CI. Ada juga dua salah langkah
   kecil: flag actionlint yang salah (`-color=never`; yang benar `-no-color`) dan regex cek resource
   yang ikut mencocokkan `android.R.drawable`.
2. Aturan tetap: sebelum menyatakan build Android "beres", cek statis prasyarat yang tidak terlihat:
   `android.useAndroidX=true` di gradle.properties, semua `@mipmap/@drawable/@string` di manifest dan
   layout benar-benar ada, atribut `package` di manifest dihapus (AGP 8 pakai `namespace`), dan file
   yang dirujuk `proguardFiles` ada. Di GitHub Actions, `defaults.run.working-directory` tidak berlaku
   untuk step `uses:`, jadi path upload-artifact harus dari root repo.
3. Snippet:
   - Wrapper tanpa mengonfigurasi project: di folder kosong, `: > settings.gradle && gradle wrapper --gradle-version 8.2 --distribution-type bin --offline`, lalu salin `gradlew gradlew.bat gradle/`.
   - Pastikan executable masuk git: `git ls-files -s FocusLock_with_workflow/FocusLock/gradlew` harus diawali `100755`.
   - Lint workflow: unduh `actionlint_1.7.7_linux_amd64.tar.gz` dari GitHub releases, cocokkan dengan `actionlint_1.7.7_checksums.txt`, lalu jalankan `actionlint -no-color` dari root repo.
