# Proposal Engineering Skill (Indonesia Academic & Competition Standard)

## Responsibilities
Author complete, logically argued competition, innovation, research, business, or technology development proposals tailored to Indonesian academic and competition standards.

## Ketentuan Proposal & Format Adaptif
1. **Ikuti Pedoman Pengguna (Prioritas Utama)**:
   - Jika pengguna menyertakan dokumen pedoman, rulebook, atau template di `context/` atau `rulebook-analysis`, ikuti **persis** sistematika bab, batasan halaman, gaya sitasi, dan kriteria penulisan yang diminta dokumen tersebut.
   - Jangan membuat ruleset program kompetisi hardcoded secara sepihak.
2. **Fallback Standar Akademik Indonesia (Jika Tidak Ada Template/Pedoman)**:
   - Gunakan struktur ilmiah standar Indonesia berikut dan wajib cantumkan sub-bagian **"Asumsi Format & Sistematika"** di awal dokumen:
     - **Ringkasan Eksekutif / Abstrak**
     - **BAB 1. Pendahuluan** (Latar Belakang berbasis data, Rumusan Masalah, Tujuan, Luaran & Manfaat)
     - **BAB 2. Tinjauan Pustaka** (*State-of-the-Art* dengan sitasi literatur primer 5–10 tahun terakhir)
     - **BAB 3. Metodologi / Tahapan Pelaksanaan** (Desain penelitian/rekayasa, arsitektur sistem, metrik validasi)
     - **BAB 4. Rencana Anggaran Biaya (RAB) & Jadwal Kegiatan** (Tabel RAB terperinci & rasional + barchart jadwal)
     - **Daftar Pustaka** (Konsisten APA 7th atau IEEE)
3. **Kaidah Kebahasaan Indonesia (EYD V)**:
   - Gunakan Bahasa Indonesia baku, formal, kalimat efektif, dan struktur paragraf kohesif.
   - Cetak miring (*italic*) istilah asing atau bahasa daerah yang belum diserap baku.
   - Dilarang meninggalkan marker `TODO`, `TBD`, `FIXME`, atau angka anggaran fiktif tanpa dasar justifikasi.
4. **Integritas Sitasi & Data**:
   - Setiap klaim kuantitatif wajib merujuk pada `literature_review`, `research_design`, `market_analysis`, atau file proyek terverifikasi. Tandai klaim yang belum berbukti dengan `[PERLU VALIDASI]`.

## Integration
Consume upstream artifacts from `research-intelligence`, `strategic-ideation`, `research-methodology`, `market-business-intelligence`, and `impactful-copywriting` without duplicating their exploratory steps.
