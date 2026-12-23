# Faedah Shop — Aplikasi Mobile

Branch `mobile` berisi aplikasi **Faedah Shop untuk Android dan iOS** yang dibangun dengan React Native dan Expo. Aplikasi terhubung ke backend REST API Express dan database PostgreSQL yang sama dengan versi web.

## Pratinjau Mobile

![Tampilan katalog aplikasi Faedah Shop mobile](mobile/assets/mobile-catalog-preview.png)

## Fitur

### Pelanggan
- Jelajahi katalog produk dengan filter kategori dan pencarian.
- Kustomisasi bouquet, ukuran, aksesori, pesan kartu, dan catatan pesanan.
- Buat pesanan dengan transfer atau COD; unggah foto referensi dan bukti pembayaran dari galeri atau kamera.
- Lihat pesanan dan pantau statusnya.
- Tetap masuk setelah aplikasi ditutup selama sesi masih berlaku.

### Admin dan owner
- Lihat dashboard statistik.
- Kelola produk dan perbarui status pesanan.
- Atur metode pembayaran dan akun admin melalui versi web.

## Teknologi

- **Aplikasi:** React Native 0.88, Expo SDK 58, TypeScript, React Navigation 7, NativeWind 4.
- **Backend:** Node.js, Express.js, PostgreSQL.
- **Unggah gambar:** `multipart/form-data`; file disimpan di `server/uploads/`.
- **Sesi:** JWT disimpan menggunakan AsyncStorage.

## Menjalankan aplikasi

### Prasyarat

- Node.js 20 atau 22 LTS.
- PostgreSQL 14 atau lebih baru.
- Expo Go versi terbaru yang mendukung SDK 58 untuk menjalankan aplikasi di HP.
- HP dan komputer harus terhubung ke jaringan yang sama. Android Studio atau Xcode bersifat opsional untuk emulator/simulator.

### 1. Siapkan backend

Buat database `faedah_shop`, lalu salin `server/.env.example` menjadi `server/.env` dan sesuaikan konfigurasi database serta JWT:

```env
DATABASE_URL=postgresql://USERNAME:PASSWORD@localhost:5432/faedah_shop
JWT_SECRET=ganti-dengan-string-acak-panjang
PORT=3001
UPLOAD_DIR=./uploads
```

Jalankan server:

```bash
cd server
npm install
npm run dev
```

Server menyiapkan tabel dan data awal secara otomatis. API berjalan di `http://localhost:3001`; uji dengan membuka `http://localhost:3001/api/products`.

### 2. Siapkan dan jalankan aplikasi

Buka terminal baru dari root repository:

```bash
cd mobile
npm install
cp .env.example .env
```

Untuk HP fisik, isi `mobile/.env` dengan alamat IP lokal komputer yang menjalankan backend:

```env
EXPO_PUBLIC_API_URL=http://192.168.1.10:3001/api
```

Ganti `192.168.1.10` dengan IP komputer Anda. Pengaturan alamat API ini opsional untuk emulator: Android menggunakan `10.0.2.2`, sedangkan iOS menggunakan `localhost` sebagai alamat fallback.

Jalankan Expo:

```bash
npx expo start
```

Pindai QR code melalui Expo Go di Android atau aplikasi Kamera di iPhone. Untuk membuka emulator Android, tekan `a` di terminal. Jika alamat `.env` diubah, mulai ulang Expo dengan cache bersih:

```bash
npx expo start -c
```

## Akun

- Buat akun pelanggan melalui menu **Daftar** di aplikasi.
- Owner pertama perlu dibuat melalui endpoint `POST /api/bootstrap/owner`; langkah lengkapnya tersedia di [panduan uji dan setup mobile](mobile/PANDUAN_TEST_RUN_DAN_PUSH.md).
- Akun admin dan pengaturan metode pembayaran dikelola melalui versi web.

## Struktur repository

```text
mobile/                 Aplikasi Expo React Native
├── src/
│   ├── api/             HTTP client dan layanan endpoint
│   ├── components/      Komponen UI
│   ├── context/         State autentikasi dan toko
│   ├── navigation/      Navigasi pelanggan dan admin
│   └── screens/         Layar aplikasi
├── LAPORAN_CPMK.md      Arsitektur dan analisis CPMK
└── PANDUAN_TEST_RUN_DAN_PUSH.md
server/                  Backend Express dan PostgreSQL
```

Lihat [panduan uji mobile](mobile/PANDUAN_TEST_RUN_DAN_PUSH.md) untuk checklist fitur, troubleshooting jaringan, dan instruksi lengkap menyiapkan akun owner.

> **Keamanan:** Jangan commit file `.env` atau memasukkan kredensial ke source code. Gunakan `JWT_SECRET` baru yang acak untuk instalasi Anda.
