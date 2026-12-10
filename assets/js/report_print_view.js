/**
 * SIMRS SATUSEHAT Portal — Mode Cetak Format Laporan (Versi 2 dari Standar Dual-View)
 * Menyediakan 2 preset baku sesuai STANDAR_FORMAT_LAPORAN_DAN_TEMPLATE.md:
 *  - Format B: Diskusi Internal (Default — Tanpa Kop, Metadata Ringkas, Hanging Indent, Penutup Lugas)
 *  - Format A: Formal Kedinasan (Kop Surat Pemprov/RSJD, Metadata Surat Resmi, Lembar TTD Pengesahan)
 * Serta Cakupan Laporan (Utama, Lengkap + Lampiran L2-L5, Semua + #1-#50, Ringkas Eksekutif),
 * Paginasi Baku (1 Item = Halaman Baru vs Padat Mengalir), & Dukungan Stabilo/Catatan/SS (0 PII).
 */
(function (global) {
    'use strict';

    class SimrsSatusehatReportView {
        constructor(opts) {
            this.opts = Object.assign({
                containerId: 'reportPrintRoot',
                pageStyleId: 'rptPageStyle',
                getData: () => null,
                getState: () => ({}),
                setAudMode: () => {},
                loadComments: () => [],
                loadHighlights: () => [],
                hlAdapter: null,
                openImgLightbox: () => {},
                onAfterExit: () => {}
            }, opts || {});

            this.webTitle = document.title;
            this.isActive = false;
            this.autoTriggeredByCtrlP = false;
            this.highlighter = null;

            const qp = new URLSearchParams(global.location.search);
            this.preset = (qp.get('preset') === 'formal') ? 'formal' : 'diskusi';
            const scParam = (qp.get('scope') || '').toLowerCase();
            this.scope = ['ringkas', 'utama', 'lengkap', 'semua'].includes(scParam) ? scParam : 'utama';
            this.paginate = (qp.get('flow') === '1') ? 'flow' : 'item';
            this.showHl = true;
            this.showNotes = true;
            this.showSs = true;
        }

        esc(s) {
            return String(s == null ? '' : s)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        escCode(s) {
            return this.esc(s)
                .replace(/`([^`]+)`/g, '<code>$1</code>')
                .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
        }

        fmtNum(n) {
            return Number(n || 0).toLocaleString('id-ID');
        }

        pctClass(pct) {
            if (pct >= 85) return 'ok';
            if (pct >= 30) return 'warn';
            return 'fail';
        }

        badgeClassFor(pct, explicitCls) {
            if (explicitCls === 'ok' || pct >= 85) return 'ok';
            if (explicitCls === 'warn' || pct >= 30) return 'warn';
            return 'fail';
        }

        slugifyKey(s) {
            return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        }

        /**
         * Bersihkan HTML konten agar bebas tombol web interaktif/iframe & tabel tetap fit A4 portrait.
         */
        cleanReportHtml(html) {
            if (!html) return '';
            const wrap = document.createElement('div');
            wrap.innerHTML = String(html);

            wrap.querySelectorAll('.no-print, [data-phase-toggle], [data-phases-toggle], [data-jump-tech], [data-open-pdf], [data-bib-pdf-toggle], iframe').forEach((el) => {
                el.remove();
            });

            wrap.querySelectorAll('button.cite-pill, button.code-jump-pill, button[data-cite-doc], button[data-lamp-anchor]').forEach((btn) => {
                const sp = document.createElement('span');
                const txt = (btn.textContent || '').replace(/[\u{1F300}-\u{1FAFF}\u2197\u{1F4CE}\u{1F517}]/gu, '').trim();
                sp.className = 'rpt-ref-inline';
                sp.textContent = '[' + txt + ']';
                btn.replaceWith(sp);
            });

            wrap.querySelectorAll('a[href^="assets/docs/"]').forEach((a) => {
                const sp = document.createElement('span');
                sp.className = 'rpt-code-file';
                sp.textContent = a.textContent.trim();
                a.replaceWith(sp);
            });

            wrap.querySelectorAll('table').forEach((tbl) => {
                tbl.classList.add('detail-table');
            });

            return wrap.innerHTML;
        }

        formatPlainChips(html) {
            return this.cleanReportHtml(html);
        }

        nowStampInfo() {
            const d = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            const y = d.getFullYear();
            const m = pad(d.getMonth() + 1);
            const day = pad(d.getDate());
            const hh = pad(d.getHours());
            const mm = pad(d.getMinutes());
            const monthsId = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
            return {
                human: day + ' ' + monthsId[d.getMonth()] + ' ' + y + ' ' + hh + ':' + mm + ' WIB',
                dateOnly: day + ' ' + monthsId[d.getMonth()] + ' ' + y,
                fileStamp: `${y}${m}${day}_${hh}${mm}`
            };
        }

        scopeLabel() {
            const map = {
                ringkas: 'Ringkasan Eksekutif & Matriks',
                utama: 'Laporan Utama (Bab 1-4 & Rujukan)',
                lengkap: 'Laporan Lengkap (+ Lampiran L2-L5)',
                semua: 'Semua Utuh (+ Temuan #1-#50 & Pustaka)'
            };
            return map[this.scope] || map.utama;
        }

        formatLabel() {
            return this.preset === 'formal' ? 'Formal Kedinasan' : 'Diskusi Internal';
        }

        audLabel(audMode) {
            if (audMode === 'nonteknis') return 'Khusus Manajemen (Non-Teknis)';
            if (audMode === 'teknis') return 'Khusus Tim IT (Teknis)';
            return 'Semua (Manajemen + Tim IT)';
        }

        syncDynamicPageStyle(stamp) {
            const stEl = document.getElementById(this.opts.pageStyleId);
            if (!stEl) return;
            const isFormal = (this.preset === 'formal');
            const leftFooter = isFormal
                ? ''
                : 'Dokumen Internal \u2014 Bahan Koordinasi Implementasi SATUSEHAT\\A SIMRS Jasmine RSJD Provinsi Lampung.';
            const escCssStr = (v) => String(v || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
            const centerFooter = escCssStr('v1.0 | ' + this.formatLabel() + ' | ' + this.scopeLabel()) + '\\A ' + escCssStr('Dibuat: ' + stamp.human);
            stEl.textContent =
                '@page {\n' +
                '  size: A4 portrait;\n' +
                '  margin: 12mm 13mm 17mm 13mm;\n' +
                '  @bottom-left {\n' +
                '    content: "' + leftFooter + '";\n' +
                '    font-family: Arial, Helvetica, sans-serif; font-size: 6.75pt; line-height: 1.35;\n' +
                '    white-space: pre-line; color: #64748b; border-top: 1px solid #94a3b8;\n' +
                '    padding-top: 4px; margin-top: 3mm; vertical-align: top;\n' +
                '  }\n' +
                '  @bottom-center {\n' +
                '    content: "' + centerFooter + '";\n' +
                '    font-family: Arial, Helvetica, sans-serif; font-size: 6.5pt; line-height: 1.35;\n' +
                '    white-space: pre-line; color: #64748b; border-top: 1px solid #94a3b8;\n' +
                '    padding-top: 4px; margin-top: 3mm; vertical-align: top; text-align: center;\n' +
                '  }\n' +
                '  @bottom-right {\n' +
                '    content: "Halaman " counter(page) " / " counter(pages);\n' +
                '    font-family: Arial, Helvetica, sans-serif; font-size: 7pt; font-weight: bold;\n' +
                '    color: #475569; border-top: 1px solid #94a3b8;\n' +
                '    padding-top: 4px; margin-top: 3mm; vertical-align: top;\n' +
                '  }\n' +
                '}';
        }

        updatePdfTitle(stamp) {
            const safeScope = this.scopeLabel().replace(/[:\/\\*?<>|]/g, '-');
            document.title = `Laporan SATUSEHAT SIMRS - ${this.formatLabel()} - ${safeScope} - v1.0 - ${stamp.fileStamp}`;
        }

        enter(fromCtrlP) {
            const d = this.opts.getData();
            if (!d) return;
            const ws = this.opts.getState() || {};
            if (!this.isActive) {
                this.showHl = ws.showHl !== false;
                this.showSs = ws.showLampiran !== false;
                this.showNotes = true;
            }
            this.autoTriggeredByCtrlP = Boolean(fromCtrlP);
            this.isActive = true;
            document.body.classList.add('is-report-mode');
            this.render();
            if (!fromCtrlP) {
                global.scrollTo({ top: 0, behavior: 'instant' });
            }
        }

        exit() {
            this.isActive = false;
            this.autoTriggeredByCtrlP = false;
            if (this.highlighter && typeof this.highlighter.destroy === 'function') {
                this.highlighter.destroy();
                this.highlighter = null;
            }
            const root = document.getElementById(this.opts.containerId);
            if (root) {
                root.classList.add('hidden');
                root.innerHTML = '';
            }
            document.body.classList.remove('is-report-mode', 'rpt-hl-hidden', 'rpt-notes-hidden', 'rpt-ss-hidden');
            document.title = this.webTitle;
            this.opts.onAfterExit();
        }

        renderCommentsFooterHtml(scopeCode) {
            const all = this.opts.loadComments() || [];
            const scopes = Array.isArray(scopeCode) ? scopeCode.map(String) : [String(scopeCode)];
            const list = all.filter((c) => scopes.includes(String(c.scope_code)));
            let cmtHtml = '';
            if (list.length) {
                cmtHtml = '<div class="rpt-comments-box"><div class="rpt-comments-title">Catatan / Komentar Rapat (' + list.length + ')</div>' +
                    list.map((c) => {
                        const nm = String(c.participant_name || '').trim();
                        const un = String(c.participant_unit || '').trim();
                        const lbl = (nm && un) ? (nm + ' (' + un + ')') : (c.author_label || nm || 'Peninjau Lokal (RSJD Lampung)');
                        return '<div class="rpt-cmt-item"><b>' + this.esc(lbl) + '</b> (' + this.esc(c.created_at || '') + '): ' + this.esc(c.note_text || '') + '</div>';
                    }).join('') +
                '</div>';
            }
            return '<div data-hl-notes-slot="' + this.esc(scopes[0]) + '"></div>' + cmtHtml;
        }

        renderSsGalleryHtml(imgKeys, d) {
            if (!Array.isArray(imgKeys) || !imgKeys.length) return '';
            const gallery = (d.appendices && d.appendices.media_gallery) || {};
            if (!this.renderedImgKeys) this.renderedImgKeys = new Set();
            const items = imgKeys
                .filter((k) => !this.renderedImgKeys.has(k))
                .map((k) => Object.assign({ key: k }, gallery[k] || null))
                .filter((x) => x && x.file);
            if (!items.length) return '';
            items.forEach((m) => this.renderedImgKeys.add(m.key));
            return '<div class="ss-gallery">' +
                '<div class="ss-gallery-title">Lampiran Visual Pendukung (0 PII)</div>' +
                items.map((m) =>
                    '<figure class="ss-figure">' +
                        '<img class="ss-img" src="' + this.esc(m.file) + '" alt="' + this.esc(m.judul) + '">' +
                        '<figcaption class="ss-caption"><b>' + this.esc(m.judul) + '</b>' + (m.ket ? ' &mdash; ' + this.esc(m.ket) : '') + '</figcaption>' +
                    '</figure>'
                ).join('') +
            '</div>';
        }

        buildToolbarHtml(ws) {
            const revNm = (ws.reviewer && String(ws.reviewer.name || '').trim()) || 'Peninjau Lokal';
            const revUn = (ws.reviewer && String(ws.reviewer.unit || '').trim()) || 'RSJD Lampung';
            const reviewerTxt = revNm + ' (' + revUn + ')';
            const audMode = ws.audMode || 'all';
            const isFormal = (this.preset === 'formal');

            return '<div class="rpt-toolbar no-print">' +
                '<div class="rpt-tb-row">' +
                    '<div class="rpt-tb-title"><b>Pratinjau Cetak Laporan SATUSEHAT &mdash; Format Baku SIMRS</b> <span class="rpt-ver-pill">0 PII</span></div>' +
                    '<div class="rpt-tb-actions">' +
                        '<button type="button" class="rpt-btn-mode' + (!isFormal ? ' active' : '') + '" data-rpt-preset="diskusi">Format B: Diskusi Internal</button>' +
                        '<button type="button" class="rpt-btn-mode' + (isFormal ? ' active' : '') + '" data-rpt-preset="formal">Format A: Formal Kedinasan</button>' +
                        '<span class="rpt-sep"></span>' +
                        '<label class="rpt-lbl-sel">Cakupan: <select id="selRptScope" class="rpt-select">' +
                            '<option value="utama"' + (this.scope === 'utama' ? ' selected' : '') + '>Laporan Utama (Bab 1-4 + Rujukan)</option>' +
                            '<option value="lengkap"' + (this.scope === 'lengkap' ? ' selected' : '') + '>Lengkap (+ Lampiran L2-L5)</option>' +
                            '<option value="semua"' + (this.scope === 'semua' ? ' selected' : '') + '>Semua Utuh (+ L6 Temuan #1-#50)</option>' +
                            '<option value="ringkas"' + (this.scope === 'ringkas' ? ' selected' : '') + '>Ringkasan Eksekutif &amp; Matriks</option>' +
                        '</select></label>' +
                        '<button type="button" id="btnRptPaginate" class="rpt-btn-mode' + (this.paginate === 'item' ? ' active' : '') + '" title="Standar SIMRS: 1 Item = Halaman Baru agar tidak ada pemotongan di tengah kartu">' +
                            (this.paginate === 'item' ? 'Paginasi: 1 Poin/Hal (Standar)' : 'Paginasi: Padat Mengalir') +
                        '</button>' +
                        '<span class="rpt-sep"></span>' +
                        '<button type="button" id="btnRptDoPrint" class="rpt-btn-print">&#128424; Cetak / Simpan PDF</button>' +
                        '<button type="button" id="btnRptExit" class="rpt-btn-back">&larr; Kembali ke Tampilan Web</button>' +
                    '</div>' +
                '</div>' +
                '<div class="rpt-tb-sub">' +
                    '<button type="button" id="btnRptShowHl" class="rpt-btn-mode' + (this.showHl ? ' active' : '') + '">' + (this.showHl ? 'Highlight: Tampil' : 'Highlight: Sembunyi') + '</button>' +
                    '<button type="button" id="btnRptShowNotes" class="rpt-btn-mode' + (this.showNotes ? ' active' : '') + '">' + (this.showNotes ? 'Catatan: Tampil' : 'Catatan: Sembunyi') + '</button>' +
                    '<button type="button" id="btnRptShowSs" class="rpt-btn-mode' + (this.showSs ? ' active' : '') + '">' + (this.showSs ? 'Gambar SS: Tampil' : 'Gambar SS: Sembunyi') + '</button>' +
                    '<span id="rptHlBadge" class="rpt-hl-pill">Memuat stabilo...</span>' +
                    '<span class="rpt-sep"></span>' +
                    '<button type="button" class="rpt-btn-mode' + (audMode === 'all' ? ' active' : '') + '" data-rpt-aud="all">Semua (Manajemen + IT)</button>' +
                    '<button type="button" class="rpt-btn-mode' + (audMode === 'nonteknis' ? ' active' : '') + '" data-rpt-aud="nonteknis">Khusus Manajemen</button>' +
                    '<button type="button" class="rpt-btn-mode' + (audMode === 'teknis' ? ' active' : '') + '" data-rpt-aud="teknis">Khusus Tim IT</button>' +
                    '<span class="rpt-reviewer-note">Penyusun/Pencatat: <b>' + this.esc(reviewerTxt) + '</b></span>' +
                '</div>' +
            '</div>';
        }

        buildHeaderHtml(d, ws, stamp) {
            const m = d.meta || {};
            const isFormal = (this.preset === 'formal');
            const audLbl = this.audLabel(ws.audMode || 'all');

            if (isFormal) {
                return '<div class="kop-surat">' +
                        '<h2>PEMERINTAH PROVINSI LAMPUNG &mdash; RUMAH SAKIT JIWA DAERAH</h2>' +
                        '<p>Jl. Gedong Tataan Km. 13, Kurungan Nyawa, Pesawaran, Lampung &bull; Instalasi SIMRS Jasmine (Kode Fasyankes ' + this.esc(m.fasyankes_code || '1000266393') + ')</p>' +
                    '</div>' +
                    '<table class="rpt-meta-formal">' +
                        '<colgroup><col style="width:15%;"><col style="width:35%;"><col style="width:16%;"><col style="width:34%;"></colgroup>' +
                        '<tr><td><b>Nomor</b></td><td>: IT-RSJD/SATUSEHAT/XII/2026</td><td><b>Klasifikasi</b></td><td>: <span class="rpt-badge-urgent">PRIORITAS / PERALIHAN 2027</span></td></tr>' +
                        '<tr><td><b>Tanggal Cetak</b></td><td>: ' + this.esc(stamp.human) + '</td><td><b>Cakupan</b></td><td>: ' + this.esc(this.scopeLabel()) + '</td></tr>' +
                        '<tr><td><b>Dari</b></td><td>: Tim IT &amp; Analis SIMRS (Rakhmat Dedi Gunawan)</td><td><b>Sifat / Privasi</b></td><td>: Internal RS (0 PII Terverifikasi)</td></tr>' +
                        '<tr><td><b>Data Mutakhir</b></td><td>: ' + this.esc(m.generated_at || '-') + '</td><td><b>Tampilan Audiens</b></td><td>: ' + this.esc(audLbl) + '</td></tr>' +
                        '<tr><td><b>Kepada Yth.</b></td><td colspan="3">: <b>Direksi / Ketua Tim IT / Kepala Instalasi SIMRS RSJD Provinsi Lampung</b></td></tr>' +
                        '<tr><td><b>Perihal</b></td><td colspan="3">: <b>Laporan Kesiapan, Audit Celah, &amp; Roadmap Implementasi RME Terintegrasi SATUSEHAT (SE RS.01.04/D/8399/2026)</b></td></tr>' +
                    '</table>';
            }

            return '<div class="doc-header">' +
                    '<h1>Laporan Kesiapan, Audit Celah, &amp; Roadmap Implementasi SATUSEHAT &mdash; SIMRS Jasmine</h1>' +
                    '<table class="rpt-meta-diskusi">' +
                        '<colgroup><col style="width:16%;"><col style="width:36%;"><col style="width:16%;"><col style="width:32%;"></colgroup>' +
                        '<tr><td><b>Nama Sistem</b></td><td>: SIMRS Jasmine RSJD Provinsi Lampung (' + this.esc(m.fasyankes_code || '1000266393') + ')</td><td><b>Tanggal Cetak</b></td><td>: ' + this.esc(stamp.human) + '</td></tr>' +
                        '<tr><td><b>Pembuat</b></td><td>: Rakhmat Dedi Gunawan (Tim IT RSJD)</td><td><b>Data Mutakhir</b></td><td>: ' + this.esc(m.generated_at || '-') + '</td></tr>' +
                        '<tr><td><b>Format / Cakupan</b></td><td>: <b>' + this.esc(this.formatLabel()) + '</b> &bull; ' + this.esc(this.scopeLabel()) + '</td><td><b>Audiens &amp; Privasi</b></td><td>: ' + this.esc(audLbl) + ' &bull; <b>0 PII</b></td></tr>' +
                    '</table>' +
                '</div>';
        }

        buildBab1Html(d) {
            const m = d.meta || {};
            const ls = d.live_summary || {};
            const ms = ls.master || {};
            const enc = ls.encounter || {};
            const rm = ls.resource_metrics || {};
            const px = ms.pasien_2026_ihs || {};
            const dr = ms.dokter_ihs || {};
            const rg = ms.ruangan_ihs || {};
            const ob = ms.obat_kfa || {};
            const rj = enc.rajal || {};
            const igd = enc.igd || {};
            const ri = enc.ranap || {};
            const prgs = (d.appendices && d.appendices.progres_kerja) || [];
            const fmtPct = (a, b) => (b > 0 ? ((a / b) * 100).toFixed(1).replace('.', ',') + '%' : '0%');
            const pageAfterCls = (this.paginate === 'item') ? ' page-after' : '';

            // 1.1 & 1.2 dalam bentuk Laporan Hanging Indent baku
            const introAndSe = '<div class="temuan-item rpt-section-hl' + pageAfterCls + '" data-hl-scope="BAB1-SE-INTISARI">' +
                '<div class="item-head"><div class="item-title"><span class="kode-pill">BAB 1</span> 1.1 &amp; 1.2 Dasar Regulasi &amp; Pokok Permintaan Surat Edaran</div><span class="badge-status-rpt">SE RS.01.04/D/8399/2026</span></div>' +
                '<div class="intisari-box" data-hl-scope="BAB1-SE-INTISARI" data-hl-section="intisari">' +
                    '<div class="intisari-title">Intisari Surat Edaran Dirjen Keslan Kemenkes RI No. RS.01.04/D/8399/2026 (4 Des 2026)</div>' +
                    'Masa peralihan berakhir <b>31 Desember 2026</b> dan berlaku penuh per <b>1 Januari 2027</b>. Setiap rumah sakit diwajibkan menyelenggarakan RME yang terisi lengkap tepat waktu (hari pelayanan sama; DPJP maks. 1x24 jam RJ/IGD &amp; 2x24 jam Ranap), mengintegrasikan penuh <b>6 modul utama RS</b> dan <b>10 Resource FHIR SATUSEHAT hingga 100%</b>, serta menjamin <b>100% kesesuaian data</b> antara RME, SATUSEHAT, dan E-Klaim JKN sebagai syarat mutu dan Akreditasi Paripurna.' +
                '</div>' +
                '<table class="item-row" cellpadding="0" cellspacing="0">' +
                    '<tr><td class="num-col">1. Kelengkapan RME (Angka 1.a-c):</td><td class="text-col">Setiap kunjungan wajib dicatat secara elektronik pada hari pelayanan sama; DPJP wajib melengkapi resume/diagnosis maks. <code>1x24 jam</code> (Rajal/IGD) dan <code>2x24 jam</code> (Ranap) sesuai ICD-10 &amp; ICD-9-CM (R11, PMK 24/2022).</td></tr>' +
                    '<tr><td class="num-col">2. Kelompok 6 Modul (Angka 2.a.1):</td><td class="text-col">Integrasi langsung pada 6 modul inti SIMRS: <b>M1</b> Pendaftaran &amp; Master Data, <b>M2</b> Rawat Jalan, <b>M3</b> Rawat Inap, <b>M4</b> IGD, <b>M5</b> Farmasi &amp; E-Resep, serta <b>M6</b> Penunjang Lab &amp; Radiologi.</td></tr>' +
                    '<tr><td class="num-col">3. Kelompok 10 FHIR (Angka 2.a.2):</td><td class="text-col">Kirim minimal 10 Resource FHIR hingga <b>100%</b>: <code>Encounter</code> (R1), <code>Condition</code> (R2), <code>Observation</code> (R3), <code>Procedure</code> (R4), <code>Medication</code> &amp; <code>MedicationRequest</code> (R5), <code>MedicationDispense</code> (R6), <code>ServiceRequest</code> (R7), <code>Specimen</code> (R8), <code>ImagingStudy</code> (R9), <code>DiagnosticReport</code> (R10), serta <code>AllergyIntolerance</code> (R11).</td></tr>' +
                    '<tr><td class="num-col">4. E-Klaim &amp; Mutu (Angka 3.c, 5, 6):</td><td class="text-col">Sinkronisasi <b>100%</b> RME klinis, payload SATUSEHAT, dan klaim BPJS/E-Klaim JKN serta ekosistem SIRS/rujukan sebagai instrumen Akreditasi Paripurna mulai 1 Januari 2027 (R12, PMK 3/2023).</td></tr>' +
                '</table>' +
                this.renderCommentsFooterHtml(['BAB1-SE-INTISARI', 'BAB1-1', 'BAB1-2']) +
            '</div>';

            // 1.3 Tabel 22 Indikator DB & Rapor Nov 2026 (Fixed A4 portrait layout)
            const rowsInd = [
                { grp: 'A. Kesiapan Master Data & Registrasi Kunjungan (Prasyarat Integrasi)' },
                { no: 1, name: 'Pasien Unik 2026 Ber-IHS (pasien.ihs_number)', real: this.fmtNum(px.ber_ihs) + ' / ' + this.fmtNum(px.total) + ' pasien', pct: fmtPct(px.ber_ihs, px.total), cls: 'warn', tgt: '100% pasien ber-IHS (M1, T1)' },
                { no: 2, name: 'Dokter Ber-IHS (practitioner_ihs_number)', real: this.fmtNum(dr.ber_ihs) + ' / ' + this.fmtNum(dr.total) + ' dokter', pct: fmtPct(dr.ber_ihs, dr.total), cls: 'warn', tgt: '100% DPJP/Dokter Jaga, sisa 15 dokter (T1)' },
                { no: 3, name: 'Master Ruangan Ber-ID (master_ruangan.ss_id)', real: this.fmtNum(rg.ber_ihs) + ' / ' + this.fmtNum(rg.total) + ' ruangan', pct: fmtPct(rg.ber_ihs, rg.total), cls: 'fail', tgt: '100% Lokasi/Poli, sisa 13 ruangan NULL (L2A)' },
                { no: 4, name: 'Master Obat KFA (kode_kfa)', real: this.fmtNum(ob.ber_kfa) + ' / ' + this.fmtNum(ob.total) + ' item', pct: fmtPct(ob.ber_kfa, ob.total), cls: 'ok', tgt: '100% KFA, sisa ' + this.fmtNum((ob.total || 0) - (ob.ber_kfa || 0)) + ' item (T1)' },
                { no: 5, name: 'Encounter Rawat Jalan 2026 (Rapor Nov: 75%)', real: this.fmtNum(rj.sent) + ' / ' + this.fmtNum(rj.total) + ' kunj.', pct: fmtPct(rj.sent, rj.total), cls: 'warn', tgt: '100% (' + this.fmtNum(rj.no_tgl_keluar) + ' belum isi tgl_keluar) -> T2' },
                { no: 6, name: 'Encounter IGD 2026 (Rapor Nov: 2,2%)', real: this.fmtNum(igd.sent) + ' / ' + this.fmtNum(igd.total) + ' kunj.', pct: fmtPct(igd.sent, igd.total), cls: 'fail', tgt: '100% Bridge IGD EMER -> M4, T3' },
                { no: 7, name: 'Encounter Rawat Inap 2026', real: this.fmtNum(ri.sent) + ' / ' + this.fmtNum(ri.total) + ' kunj.', pct: fmtPct(ri.sent, ri.total), cls: 'fail', tgt: '100% Bridge Ranap IMP & SLA 2x24j -> M3, T3' },
                { grp: 'B. Pemenuhan Kelompok 6 Poin (6 Modul Wajib SE)' },
                { no: 8, name: 'M1: Pendaftaran & Master Data', real: this.fmtNum(rg.ber_ihs) + '/' + this.fmtNum(rg.total) + ' ruang, ' + this.fmtNum(dr.ber_ihs) + '/' + this.fmtNum(dr.total) + ' dr, ' + this.fmtNum(rm.tarif_mapped || 0) + '/' + this.fmtNum(rm.tarif_total || 0) + ' tarif', pct: fmtPct(rm.tarif_mapped || 0, rm.tarif_total || 1), cls: 'fail', tgt: '100% Master & Referensi Terpeta -> T1' },
                { no: 9, name: 'M2: Rawat Jalan', real: this.fmtNum(rj.sent) + ' Encounter & ' + this.fmtNum(rm.rj_cond_2026 || 0) + ' Condition', pct: fmtPct(rj.sent, rj.total), cls: 'warn', tgt: '100% Kunjungan + TTV + Diagnosis hari sama -> T2' },
                { no: 10, name: 'M3: Rawat Inap', real: '0 Encounter Ranap + SLA diag >48j: 30,5%', pct: '0%', cls: 'fail', tgt: '100% IMP + 47 tarif Ranap + SLA 2x24j -> T3' },
                { no: 11, name: 'M4: Instalasi Gawat Darurat (IGD)', real: this.fmtNum(igd.sent) + ' Encounter IGD + 0/94 tarif IGD', pct: fmtPct(igd.sent, igd.total), cls: 'fail', tgt: '100% EMER + Triase + Diagnosis <24j -> T3' },
                { no: 12, name: 'M5: Farmasi & E-Resep', real: this.fmtNum(rm.obat_rj_sent || 0) + ' baris RJ, ' + this.fmtNum(rm.obat_igd_sent || 0) + ' IGD, 0 RI', pct: 'Parsial RJ', cls: 'warn', tgt: '100% RJ/IGD/RI + 6 Fase E-Resep -> T4' },
                { no: 13, name: 'M6: Penunjang Lab & Radiologi', real: 'Lab spec ' + this.fmtNum(rm.lab_spec_sent || 0) + ' (46/53 kosong), Rad 0/' + this.fmtNum(rm.rad_2026_orders || 0), pct: fmtPct(rm.lab_spec_sent || 0, rm.lab_srv_sent || 1), cls: 'fail', tgt: '100% Lab (46 LOINC) & Rad (48 LOINC) -> T5' },
                { grp: 'C. Pemenuhan Kelompok 10 Poin (10 Resource FHIR + Alergi & E-Klaim)' },
                { no: 14, name: 'R1: Encounter', real: 'RJ ' + this.fmtNum(rj.sent) + ', IGD ' + this.fmtNum(igd.sent) + ', RI 0 (Nov: 6.238)', pct: '75%', cls: 'warn', tgt: '100% semua unit tanpa gagal tgl_keluar -> T2, T3' },
                { no: 15, name: 'R2: Condition (ICD-10)', real: this.fmtNum(rm.rj_cond_2026 || 0) + ' baris RJ (Nov: 1.019) vs ' + this.fmtNum(rm.diag_reg_2026 || 0) + ' diag reg', pct: fmtPct(rm.rj_cond_2026 || 0, rm.diag_reg_2026 || 1), cls: 'warn', tgt: '100% RJ/IGD/RI + tutup crash Service_integrasi -> T3' },
                { no: 16, name: 'R3: Observation (TTV & Lab)', real: this.fmtNum(rm.rj_ttv_2026 || 0) + ' TTV RJ, ' + this.fmtNum(rm.lab_obs_sent || 0) + ' Obs Lab', pct: fmtPct(rm.rj_ttv_2026 || 0, rj.total || 1), cls: 'warn', tgt: '100% TTV RJ/IGD/RI + Obs hasil Lab -> T5' },
                { no: 17, name: 'R4: Procedure (ICD-9-CM)', real: 'RJ ' + this.fmtNum(rm.tind_rj_sent || 0) + ', IGD ' + this.fmtNum(rm.tind_igd_sent || 0) + ', RI 0 (Nov: 0)', pct: '0% (Nov)', cls: 'fail', tgt: '100% tindakan RJ/IGD/RI + hotfix L591 -> T2' },
                { no: 18, name: 'R5 & R6: Medication & Dispense', real: this.fmtNum(rm.obat_rj_sent || 0) + ' baris RJ vs ' + this.fmtNum(rm.resep_rj_2026 || 0) + ' resep RJ 2026', pct: 'Parsial RJ', cls: 'warn', tgt: '100% Resep + Penebusan lintas unit -> T4' },
                { no: 19, name: 'R7, R8, R10: ServiceReq/Specimen/DiagRpt', real: 'Srv ' + this.fmtNum(rm.lab_srv_sent || 0) + ', Spec ' + this.fmtNum(rm.lab_spec_sent || 0) + ', DRpt ' + this.fmtNum(rm.lab_diag_sent || 0) + ', Rad 0', pct: '0% Spec/DRpt', cls: 'fail', tgt: '100% rantai order-spesimen-hasil Lab & Rad -> T5' },
                { no: 20, name: 'R11: AllergyIntolerance & RME SLA', real: this.fmtNum(rm.alergi_sent || 0) + ' terkirim / ' + this.fmtNum(rm.alergi_total || 0) + ' tercatat (Nov: 0)', pct: '0%', cls: 'fail', tgt: '100% alergi + pengingat DPJP <24j/<48j -> T3' },
                { no: 21, name: 'R9: ImagingStudy Radiologi DICOM', real: this.fmtNum(rm.rad_rj_sent || 0) + ' sent / ' + this.fmtNum(rm.rad_2026_orders || 0) + ' order (Nov: 0)', pct: '0%', cls: 'fail', tgt: '100% Order Rad + PACS/DICOM -> T5' },
                { no: 22, name: 'R12: E-Klaim JKN & Akreditasi', real: 'Encounter JKN RJ 30,6%; vclaim_sep lokal ' + this.fmtNum(rm.sep_local_count || 0) + ' baris', pct: '30,6% RJ', cls: 'fail', tgt: '100% E-Klaim JKN + Track 2 PHP 8.4 -> T6, T7' }
            ];

            const prgRowsHtml = prgs.map((p, idx) =>
                '<tr>' +
                    '<td style="text-align:center;">' + (idx + 1) + '</td>' +
                    '<td><b>' + this.esc(p.kode_progres) + '</b></td>' +
                    '<td>' + this.esc(p.judul_progres) + '</td>' +
                    '<td style="text-align:center;"><span class="summary-status summary-prio-' + (p.persentase >= 85 ? 'rendah' : (p.persentase >= 30 ? 'sedang' : 'tinggi')) + '">' + this.esc(p.persentase) + '% &bull; ' + this.esc(p.status_progres) + '</span></td>' +
                    '<td>' + this.esc(p.target_selesai || '-') + '</td>' +
                '</tr>'
            ).join('');

            const condPageCls = (this.paginate === 'item' && this.scope !== 'ringkas') ? ' page-after' : '';
            const condHtml = '<div class="summary-section' + condPageCls + '">' +
                '<div class="summary-heading">1.3 Kondisi &amp; Perkembangan Riil SIMRS Saat Ini (22 Indikator DB Lokal 0 PII + Rapor Kemenkes Nov 2026)</div>' +
                '<div class="rpt-sync-meta"><b>Snapshot Portal:</b> ' + this.esc(m.generated_at || '-') + ' &nbsp;|&nbsp; <b>Kunjungan Terakhir DB:</b> ' + this.esc(rm.latest_reg_at || '-') + ' &nbsp;|&nbsp; <b>Capaian Rapor Nov 2026:</b> 75% &rarr; Target 100%</div>' +
                '<table class="summary-table">' +
                    '<colgroup><col style="width:5%;"><col style="width:30%;"><col style="width:23%;"><col style="width:12%;"><col style="width:30%;"></colgroup>' +
                    '<thead><tr><th style="text-align:center;">No.</th><th>Indikator Kepatuhan SE</th><th>Angka Riil DB &amp; Rapor</th><th style="text-align:center;">Capaian</th><th>Target 100% &amp; Rujukan</th></tr></thead>' +
                    '<tbody>' + rowsInd.map((r) => r.grp
                        ? '<tr class="rpt-tbl-grp"><td colspan="5"><b>' + this.esc(r.grp) + '</b></td></tr>'
                        : '<tr><td style="text-align:center;">' + r.no + '</td><td>' + this.esc(r.name) + '</td><td>' + this.esc(r.real) + '</td><td style="text-align:center;"><span class="summary-status summary-prio-' + (r.cls === 'ok' ? 'rendah' : (r.cls === 'warn' ? 'sedang' : 'tinggi')) + '">' + this.esc(r.pct) + '</span></td><td>' + this.esc(r.tgt) + '</td></tr>'
                    ).join('') + '</tbody>' +
                '</table>' +
                '<div class="summary-heading" style="margin-top:14px;">Ringkasan 5 Alur Kerja Progres Scope SATUSEHAT</div>' +
                '<table class="summary-table">' +
                    '<colgroup><col style="width:5%;"><col style="width:12%;"><col style="width:45%;"><col style="width:18%;"><col style="width:20%;"></colgroup>' +
                    '<thead><tr><th style="text-align:center;">No.</th><th>Kode</th><th>Judul Jalur Pekerjaan</th><th style="text-align:center;">Progres</th><th>Target</th></tr></thead>' +
                    '<tbody>' + prgRowsHtml + '</tbody>' +
                '</table>' +
                this.renderSsGalleryHtml(['ss_satusehat_manajemen_gap_nov2026'], d) +
                this.renderCommentsFooterHtml('BAB1-3') +
            '</div>';

            return introAndSe + condHtml;
        }

        buildExecutiveMatrixHtml(d) {
            const m6 = (d.six_modules || []).map((it, i) =>
                '<tr><td style="text-align:center;">' + (i + 1) + '</td><td><b>' + this.esc(it.id) + '</b></td><td>' + this.esc(it.judul) + '</td><td style="text-align:center;">' + this.esc(it.pct) + '% (' + this.esc(it.status_label) + ')</td><td>' + this.cleanReportHtml(it.solusi_html || this.escCode(it.solusi_garis_besar)) + '</td></tr>'
            ).join('');
            const r12 = (d.ten_resources || []).map((it, i) =>
                '<tr><td style="text-align:center;">' + (i + 1) + '</td><td><b>' + this.esc(it.id) + '</b></td><td>' + this.esc(it.judul) + '</td><td style="text-align:center;">' + this.esc(it.pct) + '% (' + this.esc(it.status_label) + ')</td><td>' + this.cleanReportHtml(it.solusi_html || this.escCode(it.solusi_garis_besar)) + '</td></tr>'
            ).join('');
            return '<div class="summary-section">' +
                '<div class="summary-heading">Ringkasan Matriks 6 Modul Wajib (M1&ndash;M6)</div>' +
                '<table class="summary-table"><colgroup><col style="width:5%;"><col style="width:9%;"><col style="width:28%;"><col style="width:18%;"><col style="width:40%;"></colgroup>' +
                '<thead><tr><th style="text-align:center;">No.</th><th>Kode</th><th>Modul</th><th style="text-align:center;">Status</th><th>Solusi Utama</th></tr></thead><tbody>' + m6 + '</tbody></table>' +
                '<div class="summary-heading" style="margin-top:14px;">Ringkasan Matriks 10 Resource FHIR &amp; Kepatuhan RME/JKN (R1&ndash;R12)</div>' +
                '<table class="summary-table"><colgroup><col style="width:5%;"><col style="width:9%;"><col style="width:28%;"><col style="width:18%;"><col style="width:40%;"></colgroup>' +
                '<thead><tr><th style="text-align:center;">No.</th><th>Kode</th><th>Resource / Kepatuhan</th><th style="text-align:center;">Status</th><th>Solusi Utama</th></tr></thead><tbody>' + r12 + '</tbody></table>' +
            '</div>';
        }

        buildStructuredItemsChapterHtml(title, subtitle, items, d, isLastChap) {
            const list = items || [];
            const sumRows = list.map((it, i) => {
                const pCls = it.pct >= 85 ? 'rendah' : (it.pct >= 30 ? 'sedang' : 'tinggi');
                return '<tr><td style="text-align:center;">' + (i + 1) + '</td><td class="summary-kode">' + this.esc(it.id) + '</td><td>' + this.esc(it.judul) + '</td><td>' + this.cleanReportHtml(this.escCode(it.bagian_terkait || '-')) + '</td><td style="text-align:center;"><span class="summary-status summary-prio-' + pCls + '">' + this.esc(it.pct) + '% &bull; ' + this.esc(it.status_label) + '</span></td></tr>';
            }).join('');

            const pageAfterCls = (this.paginate === 'item') ? ' page-after' : '';
            const summaryBlock = '<div class="summary-section' + pageAfterCls + '">' +
                '<div class="summary-heading">' + this.esc(title) + ' &mdash; Tabel Ringkasan (' + list.length + ' Poin)</div>' +
                (subtitle ? '<div class="rpt-sub-note">' + this.esc(subtitle) + '</div>' : '') +
                '<table class="summary-table"><colgroup><col style="width:5%;"><col style="width:9%;"><col style="width:38%;"><col style="width:28%;"><col style="width:20%;"></colgroup>' +
                '<thead><tr><th style="text-align:center;">No.</th><th>Kode</th><th>Uraian Poin</th><th>Bagian / Unit Terkait</th><th style="text-align:center;">Status Saat Ini</th></tr></thead><tbody>' + sumRows + '</tbody></table>' +
            '</div>';

            const cardsHtml = list.map((it, idx) => {
                const sc = String(it.id || '');
                const pCls = it.pct >= 85 ? 'badge-ok-rpt' : (it.pct >= 30 ? 'badge-warn-rpt' : 'badge-fail-rpt');
                const isLast = isLastChap && idx === list.length - 1;
                const pageCls = (this.paginate === 'item' && !isLast) ? ' page-after' : '';
                const imgList = (it.img_keys || []).filter((k) => k !== 'ss_plan_satusehat_roadmap_2026' && !k.startsWith('ss_php84_') && !k.startsWith('ss_hygiene_'));
                const citTxt = (it.citations || []).map((c) => c.label).concat((it.bib_refs || []).map((b) => b.label)).join(' • ');

                return '<div class="temuan-item' + pageCls + '" data-hl-scope="' + this.esc(sc) + '">' +
                    '<div class="item-head">' +
                        '<div class="item-title"><span class="kode-pill">' + (idx + 1) + '. ' + this.esc(sc) + '</span> ' + this.esc(it.judul) + '</div>' +
                        '<div style="white-space:nowrap;"><span class="badge-rpt ' + pCls + '">' + this.esc(it.pct) + '% &bull; ' + this.esc(it.status_label) + '</span></div>' +
                    '</div>' +
                    (it.intisari_html ? '<div class="intisari-box" data-hl-scope="' + this.esc(sc) + '" data-hl-section="intisari"><div class="intisari-title">Intisari / Kesimpulan</div>' + this.cleanReportHtml(it.intisari_html) + '</div>' : '') +
                    '<div class="dual-box dual-box-nonteknis" data-hl-scope="' + this.esc(sc) + '" data-hl-section="nonteknis">' +
                        '<div class="dual-box-title"><span>Bukti &amp; Penjelasan Non-Teknis (Manajemen)</span><span class="aud-tag aud-tag-mgmt">Non-Teknis</span></div>' +
                        this.cleanReportHtml(it.non_teknis_html || '-') +
                    '</div>' +
                    '<div class="dual-box dual-box-teknis" data-hl-scope="' + this.esc(sc) + '" data-hl-section="teknis">' +
                        '<div class="dual-box-title"><span>Bukti &amp; Penjelasan Teknis (Tim IT)</span><span class="aud-tag aud-tag-tech">Teknis DB &amp; Kode</span></div>' +
                        this.cleanReportHtml(it.teknis_html || '-') +
                    '</div>' +
                    '<table class="item-row" cellpadding="0" cellspacing="0" data-hl-scope="' + this.esc(sc) + '" data-hl-section="spesifikasi">' +
                        '<tr><td class="num-col">Bagian Terkait:</td><td class="text-col">' + this.cleanReportHtml(this.escCode(it.bagian_terkait || '-')) + '</td></tr>' +
                        '<tr><td class="num-col">Dampak Regulasi:</td><td class="text-col">' + this.cleanReportHtml(this.escCode(it.dampak || '-')) + '</td></tr>' +
                        '<tr><td class="num-col">Rencana Solusi:</td><td class="text-col">' + this.cleanReportHtml(it.solusi_html || this.escCode(it.solusi_garis_besar || '-')) + '</td></tr>' +
                        '<tr><td class="num-col">Tahapan &amp; Ref Teknis:</td><td class="text-col">' + this.cleanReportHtml(this.escCode(it.tahapan || '-')) + (it.tech_ref ? ' <b>(Rujuk Bab 4: ' + this.esc(it.tech_ref.toUpperCase()) + ')</b>' : '') + '</td></tr>' +
                        (citTxt ? '<tr><td class="num-col">Rujukan &amp; Pustaka:</td><td class="text-col">' + this.esc(citTxt) + '</td></tr>' : '') +
                    '</table>' +
                    this.renderSsGalleryHtml(imgList, d) +
                    this.renderCommentsFooterHtml(sc) +
                '</div>';
            }).join('');

            return summaryBlock + cardsHtml;
        }

        buildChapter4ReportHtml(d, isLastChap) {
            const specs = d.technical_specs || [];
            const summaryRows = specs.map((t, i) =>
                '<tr><td style="text-align:center;">' + (i + 1) + '</td><td class="summary-kode">' + this.esc(t.kode) + '</td><td>' + this.cleanReportHtml(this.escCode(t.judul)) + '</td><td>' + this.esc(t.wave) + (t.phases && t.phases.length ? ' (' + t.phases.length + ' Fase)' : '') + '</td></tr>'
            ).join('');

            const pageAfterCls = (this.paginate === 'item') ? ' page-after' : '';
            const summaryBlock = '<div class="summary-section' + pageAfterCls + '">' +
                '<div class="summary-heading">Bab 4 &mdash; Strategi Eksekusi &amp; Rincian Teknis Implementasi (' + specs.length + ' Track/Gelombang)</div>' +
                '<table class="summary-table"><colgroup><col style="width:5%;"><col style="width:10%;"><col style="width:57%;"><col style="width:28%;"></colgroup>' +
                '<thead><tr><th style="text-align:center;">No.</th><th>Kode</th><th>Judul Gelombang / Rincian Teknis</th><th>Jadwal &amp; Fase</th></tr></thead><tbody>' + summaryRows + '</tbody></table>' +
            '</div>';

            const cards = specs.map((t, idx) => {
                const sc = String(t.kode || t.id);
                const phases = Array.isArray(t.phases) ? t.phases : [];
                const isLast = isLastChap && idx === specs.length - 1;
                const pageCls = (this.paginate === 'item' && !isLast) ? ' page-after' : '';
                let detailHtml = '';
                if (phases.length) {
                    detailHtml = (t.summary_html ? '<div class="intisari-box">' + this.cleanReportHtml(t.summary_html) + '</div>' : '') +
                        '<table class="detail-table">' +
                            '<colgroup><col style="width:14%;"><col style="width:22%;"><col style="width:41%;"><col style="width:23%;"></colgroup>' +
                            '<thead><tr><th>Fase</th><th>Target File / Modul</th><th>Langkah Implementasi Teknis</th><th>Risiko &amp; Mitigasi</th></tr></thead>' +
                            '<tbody>' + phases.map((ph) =>
                                '<tr>' +
                                    '<td><b>' + this.esc(ph.kode) + '</b><br><span style="font-size:7.75pt; color:#475569;">' + this.cleanReportHtml(ph.judul_html || this.escCode(ph.judul)) + '</span></td>' +
                                    '<td>' + this.cleanReportHtml(ph.target_html || '-') + '</td>' +
                                    '<td>' + this.cleanReportHtml(ph.langkah_html || '-') + '</td>' +
                                    '<td>' + this.cleanReportHtml(ph.mitigasi_html || '-') + '</td>' +
                                '</tr>'
                            ).join('') + '</tbody>' +
                        '</table>';
                } else {
                    detailHtml = '<div class="dual-box dual-box-teknis" data-hl-scope="' + this.esc(sc) + '" data-hl-section="teknis">' +
                        '<div class="dual-box-title"><span>Spesifikasi Detail Implementasi Kode</span><span class="aud-tag aud-tag-tech">Teknis IT</span></div>' +
                        this.cleanReportHtml(t.rincian_html || '-') +
                    '</div>';
                }

                return '<div class="temuan-item' + pageCls + '" data-hl-scope="' + this.esc(sc) + '">' +
                    '<div class="item-head">' +
                        '<div class="item-title"><span class="kode-pill">' + (idx + 1) + '. ' + this.esc(t.kode) + '</span> ' + this.cleanReportHtml(this.escCode(t.judul)) + '</div>' +
                        '<div><span class="badge-status-rpt">' + this.esc(t.wave) + (phases.length ? ' &bull; ' + phases.length + ' Fase' : '') + '</span></div>' +
                    '</div>' +
                    '<div class="bukti-box" data-hl-scope="' + this.esc(sc) + '" data-hl-section="files"><div class="bukti-box-title">File Controller, View, Library, &amp; Tabel Target:</div>' + this.cleanReportHtml(t.files_html) + '</div>' +
                    detailHtml +
                    '<div class="jawaban-box" data-hl-scope="' + this.esc(sc) + '" data-hl-section="verif"><b>Kriteria Verifikasi Deterministik (Zero-Trust QA):</b> ' + this.cleanReportHtml(t.verif_html) + '</div>' +
                    this.renderCommentsFooterHtml(sc) +
                '</div>';
            }).join('');

            const extraMedia = (this.scope !== 'ringkas')
                ? this.renderSsGalleryHtml(['ss_plan_satusehat_roadmap_2026'], d)
                : '';

            return summaryBlock + cards + extraMedia;
        }

        buildChapter5BibliographyReportHtml(d, fullBib, hasMoreAfter) {
            const ref = d.reference_docs || {};
            const bibs = Array.isArray(ref.bibliography) ? ref.bibliography : [];
            const pageCls = (this.paginate === 'item' && hasMoreAfter) ? ' page-after' : '';

            const bibRows = bibs.map((b, i) =>
                '<tr>' +
                    '<td style="text-align:center;">' + (i + 1) + '</td>' +
                    '<td><b>' + this.esc(b.kode) + '</b><br><span style="font-size:7.5pt; color:#475569;">' + this.escCode(b.status_sumber || '') + '</span></td>' +
                    '<td><b>' + this.escCode(b.judul) + '</b><div style="font-size:7.75pt; color:#475569;">' + this.escCode(b.penerbit) + '</div>' + (fullBib && b.ringkasan ? '<div style="margin-top:3px;">' + this.cleanReportHtml(this.escCode(b.ringkasan).replace(/\n/g, '<br>')) + '</div>' : '') + '</td>' +
                    '<td>' + this.escCode(b.digunakan_pada || '-') + '</td>' +
                '</tr>'
            ).join('');

            return '<div class="temuan-item' + pageCls + '">' +
                '<div class="item-head"><div class="item-title"><span class="kode-pill">BAB 5</span> Daftar Pustaka &amp; Landasan Hukum Resmi (' + bibs.length + ' Referensi)</div><span class="badge-status-rpt">0% Fabrikasi</span></div>' +
                '<p class="rpt-sub-note">Naskah utuh PDF Surat Edaran, Rapor SATUSEHAT 22 RS Nov 2026, serta PDF peraturan lokal dapat dibuka interaktif pada Mode Web Tab 5A&ndash;5C.</p>' +
                '<table class="detail-table">' +
                    '<colgroup><col style="width:5%;"><col style="width:17%;"><col style="width:51%;"><col style="width:27%;"></colgroup>' +
                    '<thead><tr><th style="text-align:center;">No.</th><th>Kode &amp; Status</th><th>Judul Dokumen, Penerbit, &amp; Pokok Aturan</th><th>Dirujuk Pada</th></tr></thead>' +
                    '<tbody>' + bibRows + '</tbody>' +
                '</table>' +
                this.renderCommentsFooterHtml(['BAB5-SE', 'BAB5-NOV', 'BAB5-BIB']) +
            '</div>';
        }

        buildAppendicesReportHtml(d, includeTemuan) {
            const ls = d.live_summary || {};
            const app = d.appendices || {};
            const pageCls = (this.paginate === 'item') ? ' page-after' : '';

            // L2 + L3 + L4
            const roomRows = (ls.ruangan_null || []).map((r, i) => '<tr><td style="text-align:center;">' + (i + 1) + '</td><td><code>' + this.esc(r.id_ruangan) + '</code></td><td>' + this.esc(r.nama_ruangan) + '</td><td>ss_id NULL</td></tr>').join('');
            const tarifRows = (ls.tarif_type || []).map((t) => {
                const pct = t.total > 0 ? Math.round((t.punya_ss_code / t.total) * 100) : 0;
                return '<tr><td>' + this.esc(t.kategori_tarif) + '</td><td style="text-align:right;">' + this.fmtNum(t.total) + '</td><td style="text-align:right;">' + this.fmtNum(t.punya_ss_code) + '</td><td style="text-align:center;">' + pct + '%</td></tr>';
            }).join('');
            const tblRows = (ls.ss_tables || []).map((tb, i) => '<tr><td style="text-align:center;">' + (i + 1) + '</td><td><code>' + this.esc(tb.table_name) + '</code></td><td style="text-align:right;">' + this.fmtNum(tb.row_count) + '</td><td>' + (tb.row_count > 0 ? 'Terisi' : 'Kosong (0)') + '</td></tr>').join('');

            const l2l3Html = '<div class="temuan-item' + pageCls + '">' +
                '<div class="item-head"><div class="item-title"><span class="kode-pill">L2&ndash;L3</span> Lampiran Master Data Kosong &amp; 15 Tabel Integrasi SATUSEHAT</div></div>' +
                '<div class="summary-heading">2A. Daftar 13 Ruangan Belum Punya ss_id (master_ruangan)</div>' +
                '<table class="detail-table"><colgroup><col style="width:7%;"><col style="width:18%;"><col style="width:55%;"><col style="width:20%;"></colgroup>' +
                '<thead><tr><th style="text-align:center;">No.</th><th>ID Ruangan</th><th>Nama Ruangan</th><th>Status</th></tr></thead><tbody>' + roomRows + '</tbody></table>' +
                '<div class="summary-heading">2B. Cakupan Tarif Pelayanan ss_code per Kategori</div>' +
                '<table class="detail-table"><colgroup><col style="width:45%;"><col style="width:18%;"><col style="width:19%;"><col style="width:18%;"></colgroup>' +
                '<thead><tr><th>Kategori Tarif</th><th style="text-align:right;">Total</th><th style="text-align:right;">Terisi ss_code</th><th style="text-align:center;">Cakupan</th></tr></thead><tbody>' + tarifRows + '</tbody></table>' +
                '<div class="summary-heading">L3. Peta 15 Tabel Log &amp; Jembatan SATUSEHAT (jasminersj_lokal)</div>' +
                '<table class="detail-table"><colgroup><col style="width:7%;"><col style="width:53%;"><col style="width:20%;"><col style="width:20%;"></colgroup>' +
                '<thead><tr><th style="text-align:center;">No.</th><th>Nama Tabel</th><th style="text-align:right;">Jumlah Baris</th><th>Status</th></tr></thead><tbody>' + tblRows + '</tbody></table>' +
            '</div>';

            // L5: ADR & KRS
            const adrRows = (app.keputusan_adr || []).map((a, i) => '<tr><td style="text-align:center;">' + (i + 1) + '</td><td><b>' + this.esc(a.kode_keputusan) + '</b></td><td>' + this.esc(a.tanggal_keputusan) + '</td><td>' + this.esc(a.judul_keputusan) + '</td><td>' + this.esc(a.status_keputusan) + '</td></tr>').join('');
            const krsRows = (app.konfirmasi_rs || []).map((k, i) => '<tr><td style="text-align:center;">' + (i + 1) + '</td><td><b>' + this.esc(k.kode_konfirmasi) + '</b></td><td>' + this.esc(k.judul_pertanyaan) + '</td><td>' + this.esc(k.status_konfirmasi) + '</td></tr>').join('');

            const l5Html = '<div class="temuan-item' + (includeTemuan ? pageCls : '') + '">' +
                '<div class="item-head"><div class="item-title"><span class="kode-pill">L5</span> Keputusan Arsitektur (ADR-001..008) &amp; Daftar Konfirmasi RS (KRS-01..15)</div></div>' +
                '<table class="detail-table"><colgroup><col style="width:6%;"><col style="width:13%;"><col style="width:14%;"><col style="width:45%;"><col style="width:22%;"></colgroup>' +
                '<thead><tr><th style="text-align:center;">No.</th><th>Kode ADR</th><th>Tanggal</th><th>Keputusan Arsitektur</th><th>Status</th></tr></thead><tbody>' + adrRows + '</tbody></table>' +
                '<table class="detail-table"><colgroup><col style="width:6%;"><col style="width:13%;"><col style="width:59%;"><col style="width:22%;"></colgroup>' +
                '<thead><tr><th style="text-align:center;">No.</th><th>Kode KRS</th><th>Butir Konfirmasi Manajemen &amp; Unit RS</th><th>Status</th></tr></thead><tbody>' + krsRows + '</tbody></table>' +
            '</div>';

            let l6Html = '';
            if (includeTemuan) {
                const temRows = (app.temuan_simrs || []).map((t, i) =>
                    '<tr><td style="text-align:center;">' + (i + 1) + '</td><td><b>#' + this.esc(t.id_temuan) + '</b></td><td><b>' + this.esc(t.nama_temuan) + '</b><div style="font-size:7.75pt; color:#475569;">Modul: ' + this.esc(t.modul_terkait) + '</div></td><td>' + this.cleanReportHtml(t.intisari_html || '-') + '</td><td>' + this.esc(t.status_perbaikan) + '</td></tr>'
                ).join('');
                l6Html = '<div class="temuan-item">' +
                    '<div class="item-head"><div class="item-title"><span class="kode-pill">L6</span> Lampiran Seluruh Temuan Audit SIMRS (#1 s/d #' + (app.temuan_simrs || []).length + ' &bull; 0 PII)</div></div>' +
                    '<table class="detail-table"><colgroup><col style="width:5%;"><col style="width:8%;"><col style="width:32%;"><col style="width:41%;"><col style="width:14%;"></colgroup>' +
                    '<thead><tr><th style="text-align:center;">No.</th><th>ID</th><th>Nama Temuan &amp; Modul</th><th>Intisari Masalah &amp; Bukti</th><th>Status</th></tr></thead><tbody>' + temRows + '</tbody></table>' +
                    this.renderSsGalleryHtml(['ss_eresep_manajemen_alur_hilang', 'ss_eresep_teknis_forensik_db', 'ss_php84_manajemen_dampak', 'ss_php84_teknis_ast_heatmap', 'ss_hygiene_techdebt_evidence'], d) +
                '</div>';
            }

            return l2l3Html + l5Html + l6Html;
        }

        buildClosureHtml(stamp) {
            if (this.preset === 'formal') {
                return '<div class="rpt-closure-formal">' +
                    '<p style="text-align:justify; margin:8px 0 10px;">Demikian laporan kesiapan, audit kesenjangan modul/resource FHIR, serta rencana kerja implementasi integrasi RME SATUSEHAT pada SIMRS Jasmine ini disusun berdasarkan penelusuran kode sumber dan data statistik faktual (0 PII). Mohon arahan serta persetujuan pimpinan guna kelancaran pelaksanaan Gelombang S1 s.d. S4 sebelum batas waktu 31 Desember 2026.</p>' +
                    '<table class="ttd-wrap" cellpadding="0" cellspacing="0">' +
                        '<tr>' +
                            '<td>Mengetahui,<br><b>Ketua Tim IT / Kepala Instalasi SIMRS<br>RSJD Provinsi Lampung</b><br><br><br><br><u>( ............................................................ )</u><br>NIP.</td>' +
                            '<td>Bandar Lampung, ' + this.esc(stamp.dateOnly) + '<br>Penyusun / Pelaksana Audit Sistem,<br><b>Tim Pengembang &amp; Analis SIMRS<br>(Lead Developer)</b><br><br><br><br><u>Rakhmat Dedi Gunawan</u></td>' +
                        '</tr>' +
                    '</table>' +
                '</div>';
            }

            return '<div class="rpt-closure-diskusi">' +
                    'Laporan hasil evaluasi kesiapan dan roadmap implementasi SATUSEHAT SIMRS Jasmine ini selesai.' +
                '</div>' +
                '<div class="footer-note">' +
                    'Dokumen Internal &mdash; Tim IT RSJD Provinsi Lampung (Rakhmat Dedi Gunawan) &bull; Versi v1.0 &bull; Dibuat: ' + this.esc(stamp.human) + '.' +
                '</div>';
        }

        render() {
            const root = document.getElementById(this.opts.containerId);
            const d = this.opts.getData();
            if (!root || !d) return;

            const ws = this.opts.getState() || {};
            const stamp = this.nowStampInfo();
            this.renderedImgKeys = new Set();

            this.syncDynamicPageStyle(stamp);
            this.updatePdfTitle(stamp);

            document.body.classList.toggle('rpt-hl-hidden', !this.showHl);
            document.body.classList.toggle('rpt-notes-hidden', !this.showNotes);
            document.body.classList.toggle('rpt-ss-hidden', !this.showSs);
            document.body.classList.toggle('sb-aud-nonteknis', ws.audMode === 'nonteknis');
            document.body.classList.toggle('sb-aud-teknis', ws.audMode === 'teknis');

            let bodyParts = '';
            bodyParts += this.buildHeaderHtml(d, ws, stamp);
            bodyParts += this.buildBab1Html(d);

            if (this.scope === 'ringkas') {
                bodyParts += this.buildExecutiveMatrixHtml(d);
            } else {
                const hasMoreAfterBab4 = (this.scope === 'lengkap' || this.scope === 'semua');
                bodyParts += this.buildStructuredItemsChapterHtml(
                    'Bab 2 — Kelompok 6 Modul Wajib Terintegrasi (M1–M6)',
                    'SE Dirjen Keslan RS.01.04/D/8399/2026 Hal. 2 Angka 2.a.1',
                    d.six_modules || [],
                    d,
                    false
                );
                bodyParts += this.buildStructuredItemsChapterHtml(
                    'Bab 3 — Kelompok 10 Resource FHIR 100% & Kepatuhan RME / E-Klaim (R1–R12)',
                    'SE Dirjen Keslan RS.01.04/D/8399/2026 Hal. 2–5 & Rapor Nov 2026',
                    d.ten_resources || [],
                    d,
                    false
                );
                bodyParts += this.buildChapter4ReportHtml(d, false);
                bodyParts += this.buildChapter5BibliographyReportHtml(d, this.scope === 'semua', hasMoreAfterBab4);
                if (hasMoreAfterBab4) {
                    bodyParts += this.buildAppendicesReportHtml(d, this.scope === 'semua');
                }
            }

            bodyParts += this.buildClosureHtml(stamp);

            root.innerHTML = this.buildToolbarHtml(ws) +
                '<div class="rpt-paper-backdrop">' +
                    '<div class="rpt-sheet">' + bodyParts + '</div>' +
                '</div>';
            root.classList.remove('hidden');

            this.initReportHighlighter();
            this.bindToolbarEvents(root);
        }

        initReportHighlighter() {
            if (this.highlighter && typeof this.highlighter.destroy === 'function') {
                this.highlighter.destroy();
                this.highlighter = null;
            }
            if (typeof global.SimrsPrintHighlighter !== 'function' || !this.opts.hlAdapter) return;
            const ws = this.opts.getState() || {};
            const rev = ws.reviewer || {};
            const effName = String(rev.name || '').trim() || 'Peninjau Lokal';
            const effUnit = String(rev.unit || '').trim() || 'RSJD Lampung';
            this.highlighter = new global.SimrsPrintHighlighter({
                moduleKey: 'simrs_satusehat',
                containerSelector: '.rpt-sheet',
                scopeAttr: 'data-hl-scope',
                sectionAttr: 'data-hl-section',
                cardSelector: '.temuan-item',
                notesSlotAttr: 'data-hl-notes-slot',
                syncUrlParams: false,
                authorName: effName,
                authorUnit: effUnit,
                initialHighlights: this.opts.loadHighlights(),
                initiallyVisible: this.showHl,
                initiallyNotesVisible: this.showNotes,
                storageAdapter: this.opts.hlAdapter,
                statusBadgeSelector: '#rptHlBadge',
                toggleModeBtnSelector: '#_unusedRptModeBtn',
                toggleShowBtnSelector: '#_unusedRptShowBtn',
                toggleNotesBtnSelector: '#_unusedRptNotesBtn',
                clearAllBtnSelector: '#_unusedRptClearBtn'
            });
            if (this.highlighter) {
                this.highlighter.stabiloMode = true;
                if (typeof this.highlighter.setVisibility === 'function') {
                    this.highlighter.setVisibility(this.showHl);
                }
                if (typeof this.highlighter.setNotesVisibility === 'function') {
                    this.highlighter.setNotesVisibility(this.showNotes);
                }
            }
        }

        bindToolbarEvents(root) {
            root.querySelectorAll('[data-rpt-preset]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    this.preset = btn.getAttribute('data-rpt-preset') || 'diskusi';
                    this.render();
                });
            });

            const scSel = document.getElementById('selRptScope');
            if (scSel) {
                scSel.addEventListener('change', () => {
                    this.scope = scSel.value || 'utama';
                    this.render();
                });
            }

            const btnPag = document.getElementById('btnRptPaginate');
            if (btnPag) {
                btnPag.addEventListener('click', () => {
                    this.paginate = (this.paginate === 'item') ? 'flow' : 'item';
                    this.render();
                });
            }

            const btnPrint = document.getElementById('btnRptDoPrint');
            if (btnPrint) {
                btnPrint.addEventListener('click', () => {
                    this.syncDynamicPageStyle(this.nowStampInfo());
                    global.print();
                });
            }

            const btnExit = document.getElementById('btnRptExit');
            if (btnExit) {
                btnExit.addEventListener('click', () => this.exit());
            }

            const btnHl = document.getElementById('btnRptShowHl');
            if (btnHl) {
                btnHl.addEventListener('click', () => {
                    this.showHl = !this.showHl;
                    document.body.classList.toggle('rpt-hl-hidden', !this.showHl);
                    if (this.highlighter && typeof this.highlighter.setVisibility === 'function') {
                        this.highlighter.setVisibility(this.showHl);
                    }
                    btnHl.classList.toggle('active', this.showHl);
                    btnHl.textContent = this.showHl ? 'Highlight: Tampil' : 'Highlight: Sembunyi';
                });
            }

            const btnNotes = document.getElementById('btnRptShowNotes');
            if (btnNotes) {
                btnNotes.addEventListener('click', () => {
                    this.showNotes = !this.showNotes;
                    document.body.classList.toggle('rpt-notes-hidden', !this.showNotes);
                    if (this.highlighter && typeof this.highlighter.setNotesVisibility === 'function') {
                        this.highlighter.setNotesVisibility(this.showNotes);
                    }
                    btnNotes.classList.toggle('active', this.showNotes);
                    btnNotes.textContent = this.showNotes ? 'Catatan: Tampil' : 'Catatan: Sembunyi';
                });
            }

            const btnSs = document.getElementById('btnRptShowSs');
            if (btnSs) {
                btnSs.addEventListener('click', () => {
                    this.showSs = !this.showSs;
                    document.body.classList.toggle('rpt-ss-hidden', !this.showSs);
                    btnSs.classList.toggle('active', this.showSs);
                    btnSs.textContent = this.showSs ? 'Gambar SS: Tampil' : 'Gambar SS: Sembunyi';
                });
            }

            root.querySelectorAll('[data-rpt-aud]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const m = btn.getAttribute('data-rpt-aud') || 'all';
                    this.opts.setAudMode(m);
                    this.render();
                });
            });

            root.querySelectorAll('.ss-figure img.ss-img').forEach((img) => {
                img.style.cursor = 'zoom-in';
                img.addEventListener('click', () => {
                    const fig = img.closest('.ss-figure');
                    const cap = fig ? fig.querySelector('.ss-caption') : null;
                    this.opts.openImgLightbox(img.getAttribute('src'), img.getAttribute('alt') || 'Gambar Pendukung', cap ? cap.textContent : '');
                });
            });
        }
    }

    global.SimrsSatusehatReportView = SimrsSatusehatReportView;
})(window);
