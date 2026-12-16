# FORGE Engineering Skills — Panduan & Contoh Output

Paket `engineering` berisi 8 skill modular yang otomatis teraktivasi saat chatting (*progressive disclosure*) **dan** dapat dipanggil secara eksplisit via `forge skill run <skill>` atau workflow komposisi.

## 1. Aktivasi Otomatis saat Chat Interaktif
Saat mengetik prompt biasa di terminal atau Web UI, Forge otomatis mencocokkan skill relevan:
- *"Cari jurnal terbaru tentang smart grid micro-inverter 2022–2025"* → otomatis mengaktifkan `engineering/research-intelligence` (+ tool `internet_search` bila `external_network` diizinkan).
- *"Bantu brainstorming akar masalah dan pilih konsep solusi terbaik"* → otomatis mengaktifkan `engineering/strategic-ideation`.
- *"Susun proposal inovasi untuk kompetisi nasional sesuai pedoman"* → otomatis mengaktifkan `engineering/proposal-engineering`.
- *"Buat headline dan executive summary yang persuasif"* → otomatis mengaktifkan `engineering/impactful-copywriting`.
- *"Rancang kuesioner Likert dan panduan wawancara validasi pengguna"* → otomatis mengaktifkan `engineering/research-methodology`.
- *"Hitung TAM SAM SOM dan analisis kompetitor di Indonesia"* → otomatis mengaktifkan `engineering/market-business-intelligence`.
- *"Kritisi draf proposal ini dan cari kelemahan P0/P1-nya"* → otomatis mengaktifkan `engineering/critical-reviewer`.
- *"Susun pitch deck 10 slide dan simulasi pertanyaan sulit juri"* → otomatis mengaktifkan `engineering/pitch-presentation-engineering`.

## 2. Contoh Pemanggilan Mandiri (Standalone CLI)

```bash
# Aktifkan izin internet otomatis untuk agent pada project aktif (opsional; default = approval gate)
forge permission external_network allow --project <slug>

# Pencarian internet & jurnal langsung
forge search "offline-first telemetry disaster response" --project <slug>

# Menjalankan skill secara mandiri
forge skill run engineering/research-intelligence "Riset sistem triase puskesmas offline-first" --project <slug>
forge skill run engineering/strategic-ideation "Diagnosis kendala pelaporan klinik daerah 3T" --project <slug>
forge skill run engineering/research-methodology "Desain survei SUS & wawancara 15 tenaga medis" --project <slug>
forge skill run engineering/market-business-intelligence "Analisis pasar & unit economics node triase" --project <slug>
forge skill run engineering/impactful-copywriting "Tulis ringkasan eksekutif 200 kata" --project <slug>
forge skill run engineering/proposal-engineering "Susun draf proposal inovasi Indonesia" --project <slug>
forge skill run engineering/critical-reviewer "Audit kelemahan draf proposal" --project <slug>
forge skill run engineering/pitch-presentation-engineering "Buat pitch deck 10 menit + Q&A" --project <slug>

# Menjalankan workflow komposisi end-to-end
forge workflow run engineering/full-innovation-proposal --project <slug>
```

## 3. Contoh Output Tiap Skill
- **`research-intelligence`** → `artifacts/research/literature-review.md`: Matriks bukti terverifikasi + kesenjangan riset + daftar BibTeX.
- **`strategic-ideation`** → `artifacts/ideation/idea-candidates.md`: Pohon akar masalah 5-Whys + 3 kandidat solusi + matriks skor berbobot.
- **`proposal-engineering`** → `artifacts/proposal/proposal-draft.md`: Proposal EYD V mengikuti pedoman pengguna (atau struktur akademik Indonesia standar + bagian *Asumsi Format*).
- **`impactful-copywriting`** → `artifacts/copy/messaging-framework.md`: 3 opsi headline + *value proposition canvas* + *executive summary* ringkas.
- **`research-methodology`** → `artifacts/methodology/research-design.md`: Matriks desain studi + butir kuesioner bebas bias + skrip wawancara netral + uji validasi.
- **`market-business-intelligence`** → `artifacts/market/market-analysis.md`: Formula *bottom-up* TAM/SAM/SOM + matriks kompetitor + BMC & regulasi Indonesia.
- **`critical-reviewer`** → `artifacts/review/critical-review.md`: Vonis `GO`/`REVISE`/`NO-GO` + temuan `P0/P1/P2` + daftar perbaikan konkret.
- **`pitch-presentation-engineering`** → `artifacts/pitch/pitch-deck.md`: Blueprint 10–12 slide dengan *assertion headline*, *speaker notes* bertimer, dan bank Q&A sulit.

## 4. Keterbatasan
- Pencarian internet publik (`DuckDuckGo`, `OpenAlex`, `Crossref`, `arXiv`) bergantung pada konektivitas jaringan lokal dan batas *rate limit* penyedia publik.
- Saat dijalankan offline atau dengan `TestAIProvider` (tanpa `OMNIROUTE_API_KEY`), hasil skill berupa kerangka deterministik untuk pengujian alur kerja dan integrasi.
