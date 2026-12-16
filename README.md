# FORGE — Local-First AI Workflow Orchestration Workspace

**FORGE** adalah workspace AI engineering berbasis **CLI + OpenTUI** (serta Web Terminal opsional di port `3000`) untuk mengelola lifecycle proyek secara terisolasi di Linux—mulai dari inisiasi proyek, ingest rulebook/brief, brainstorming dengan OmniRoute gateway, workflow deterministik dengan *approval gate*, hingga penyusunan dan ekspor proposal **LaTeX / PDF / DOCX**.

---

## 1. Prasyarat Sistem (Linux)

- **Bun** `>= 1.2` (wajib untuk menjalankan CLI & OpenTUI)
- **Node.js** `>= 22.0` (untuk Web Terminal server via `node:sqlite` dan `tsx`)
- **OmniRoute** (atau gateway OpenAI-compatible lain) + API key — *opsional jika hanya ingin mencoba mode Test Adapter offline*
- **TeX Live & Pandoc** (`xelatex`, `lualatex`, `pandoc`) — *opsional, hanya dibutuhkan saat compile PDF atau ekspor DOCX*

---

## 2. Instalasi Setelah `git clone`

Masuk ke folder hasil clone, lalu install dependency JavaScript/TypeScript dan (opsional) dependensi sistem Linux:

```bash
cd <folder-forge>
bun install
```

Jika ingin mengaktifkan ekspor **PDF (`xelatex` / `lualatex`)** dan **DOCX (`pandoc`)** di Linux (`apt`, `pacman`, atau `dnf`):

```bash
chmod +x scripts/install-linux-deps.sh
./scripts/install-linux-deps.sh
```

Jika ingin memanggil perintah `forge` secara global dari mana saja di terminal:

```bash
bun link
```

*(Jika tidak memakai `bun link`, Anda tetap bisa menjalankan semua perintah lewat `bun run forge ...` dari folder repo.)*

---

## 3. Konfigurasi `.env`

Salin `.env.example` menjadi `.env`:

```bash
cp .env.example .env
```

Isi konfigurasi sesuai kebutuhan:

```dotenv
# Gateway AI OmniRoute (wajib untuk AI live; hanya dibaca oleh server/CLI)
OMNIROUTE_BASE_URL="http://127.0.0.1:20128/v1"
OMNIROUTE_API_KEY="isi-api-key-omniroute-anda"

# Lokasi data & workspace (KOSONGKAN untuk memakai default aman di luar folder repo)
FORGE_HOME=""
FORGE_WORKSPACE_ROOT=""

# Model default opsional (bisa dikosongkan lalu dipilih manual lewat /model)
FORGE_DEFAULT_MODEL=""

# Set "true" hanya jika ingin memakai AI dummy/offline tanpa OmniRoute API key
FORGE_USE_TEST_ADAPTER="false"
```

### Penjelasan Penting Lokasi Folder
- **`FORGE_HOME=""` (disarankan kosong):** otomatis menggunakan `~/.forge/` untuk database SQLite (`data/forge.sqlite`), konfigurasi (`config/settings.yaml`, `config/models.yaml`), log, dan package skill (`packages/`).
- **`FORGE_WORKSPACE_ROOT=""` (disarankan kosong):** otomatis menggunakan `~/forge-workspaces/<project-slug>/` sehingga seluruh proyek Anda aman di luar folder repo dan tidak bentrok dengan `git pull`.
- Jika tetap ingin menyimpan data di dalam folder clone, isi misalnya `./.forge-home` dan `./workspaces`, lalu pastikan keduanya masuk ke `.gitignore`.

---

## 4. Verifikasi Awal (`forge doctor`)

Cek kesiapan runtime, SQLite, OmniRoute gateway, dan binary LaTeX/Pandoc:

```bash
bun run forge doctor
```

Anda juga dapat mengecek binding OpenTUI dan inisialisasi core engine lewat:

```bash
bun run forge:spike
```

---

## 5. Cara Menggunakan FORGE

FORGE bisa dipakai melalui **Terminal CLI / OpenTUI** maupun **Web Terminal UI**.

### A. Mode Interaktif Terminal (OpenTUI)

Jalankan mode interaktif:

```bash
bun run forge
# atau jika sudah bun link:
forge
```

Di dalam sesi interaktif:
- Ketik teks biasa untuk berdiskusi dengan AI dalam konteks proyek aktif (streaming).
- Tekan `Ctrl+C` untuk membatalkan streaming aktif atau keluar sesi.
- Gunakan slash command berikut:
  - `/help` — Tampilkan daftar command
  - `/status` — Ringkasan proyek aktif, model, workflow, dan pending approval
  - `/model` — Lihat daftar model dari OmniRoute
  - `/model <model-id>` — Pilih model secara manual untuk proyek aktif (tidak ada auto-routing)
  - `/skills` — Lihat daftar skill package (`engineering` + `proposal`) dan workflow yang termuat
  - `/search [--scholarly|--web] <query>` — Pencarian internet & jurnal akademik (`OpenAlex`, `Crossref`, `arXiv`)
  - `/context` — Inspeksi 6 layer context yang dikirim ke prompt
  - `/workflow` — Cek status langkah workflow terbaru
  - `/approve [id]` / `/reject [id] [alasan]` — Setujui atau tolak approval gate
  - `/clear` — Bersihkan tampilan log terminal
  - `/exit` — Keluar dari sesi

> **Auto-Activation & Internet Search:** Saat Anda menulis prompt natural di chat interaktif, FORGE otomatis mendeteksi skill yang relevan dari paket `engineering` / `proposal` (atau gunakan `@nama-skill`). Jika izin `external_network` di `forge.yaml` bernilai `approval` (default), agent akan meminta `/approve` sebelum mencari ke internet; aktifkan mode otomatis per proyek via `forge permission external_network allow`.

### B. Perintah Eksplisit CLI (`forge ...`)

Seluruh workflow, 8 engineering skill mandiri, dan pencarian internet juga bisa dijalankan langsung via CLI:

```bash
# 1. Buat proyek baru yang terisolasi di ~/forge-workspaces/lomba-ai-2027
bun run forge new lomba-ai-2027 "Proposal Smart Grid"

# 2. (Opsional) Pilih proyek lain yang sudah ada
bun run forge open lomba-ai-2027
bun run forge list

# 3. Pilih model secara manual (discover terlebih dahulu)
bun run forge model
bun run forge model <model-id-pilihan-anda>

# 4. Masukkan rulebook/brief (PDF, MD, atau TXT) ke konteks proyek
bun run forge context add ./path/ke/rulebook.pdf --project lomba-ai-2027
bun run forge context inspect --project lomba-ai-2027

# 5. Jalankan Engineering Skill secara mandiri atau cari literatur internet
bun run forge skill list
bun run forge skill run strategic-ideation "Evaluasi 3 konsep smart grid desa" --project lomba-ai-2027
bun run forge search --scholarly "microgrid rural indonesia" --project lomba-ai-2027
bun run forge permission external_network allow --project lomba-ai-2027

# 6. Jalankan workflow komposabel (Engineering atau Proposal)
bun run forge workflow list
bun run forge workflow run engineering/full-innovation-proposal --project lomba-ai-2027
bun run forge proposal init --project lomba-ai-2027
bun run forge proposal run --project lomba-ai-2027

# 7. Saat workflow berhenti di Approval Gate (ideation / final_approval / latex_compile):
bun run forge proposal status --project lomba-ai-2027
bun run forge approve <approval-id> --project lomba-ai-2027
# atau tolak tanpa mengubah file kanonik:
bun run forge reject <approval-id> "Perlu revisi arsitektur" --project lomba-ai-2027

# 8. Lanjutkan workflow atau rerun langkah tertentu:
bun run forge proposal resume --project lomba-ai-2027
bun run forge proposal rerun ideation --project lomba-ai-2027

# 9. Jalankan pre-export quality check & minta approval ekspor PDF/DOCX:
bun run forge proposal review --project lomba-ai-2027
bun run forge proposal export --format pdf --project lomba-ai-2027
bun run forge proposal export --format docx --project lomba-ai-2027

# 10. Lihat artefak & audit trail proyek:
bun run forge artifacts --project lomba-ai-2027
bun run forge history --project lomba-ai-2027
```

> **Catatan:** Output modular LaTeX ditulis ke `~/forge-workspaces/<slug>/artifacts/proposal/proposal/` (`main.tex`, `preamble.tex`, `metadata.tex`, `references.bib`, dan `chapters/01-*.tex` sampai `05-*.tex`). Mutasi file kanonik dan ekspor shell command selalu melalui staging + approval gate.

### C. Mode Web Terminal UI (Opsional)

Jika ingin menggunakan antarmuka browser (Terminal, Workflows & Approval Diff, Artifacts Viewer, Settings & Doctor):

```bash
npm run dev
```

Lalu buka **`http://localhost:3000`** di browser Anda.

Untuk production build:

```bash
npm run build
npm run start
```

---

## 6. Menjalankan Pengujian & Validasi

```bash
# Type-checking TypeScript
npm run lint

# Unit & integration tests (isolasi proyek, redaksi secret, workflow gate, pipeline LaTeX)
npm test
```
