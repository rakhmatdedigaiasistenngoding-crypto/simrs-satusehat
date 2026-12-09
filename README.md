# simrs-satusehat — Portal Kesiapan, Roadmap, & Progres SATUSEHAT RSJD Provinsi Lampung

Portal statis mandiri (`0 PII`, tanpa koneksi database produksi) untuk memantau kesiapan, roadmap implementasi, matriks 6 modul & 10+1 resource FHIR, spesifikasi teknis, referensi regulasi nasional & internal, serta lampiran audit SATUSEHAT **SIMRS Jasmine**.

- **URL Online (GitHub Pages):** `https://rakhmatdedigaiasistenngoding-crypto.github.io/simrs-satusehat/`
- **URL Lokal (XAMPP):** `http://localhost/simrs-satusehat/`
- **Integrasi Portal Terpadu (`test_simrs_rdg`):**
  - Mode langsung tanpa PIN (dapat diakses langsung oleh tim internal / direksi), dan
  - Mode *embedded* terintegrasi di dalam **Menu 6 Portal Terpadu (`?embed=1`)** dengan opsi bagikan memakai atau tanpa PIN 6 digit.
- **Privasi & Keamanan:**
  - `0 PII` (seluruh sampel bebas NIK, nomor RM, nama pasien, IP internal, dan kredensial; dilindungi pemindai anti-bocor sebelum tulis JSON).
  - Dilengkapi `<meta name="robots" content="noindex, nofollow">` serta `robots.txt` agar tidak terindeks mesin pencari publik.
- **Regenerasi Data Deterministik (0% AI):**
  ```powershell
  php c:\xampp\htdocs\sim-rsj-new\ai_simrs\tools\sync_simrs_satusehat.php
  ```
