(function (global) {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const urlParams = new URLSearchParams(global.location.search || '');
    const STATE = {
        data: null,
        secFilter: (urlParams.get('sec') || 'all').toLowerCase(),
        query: '',
        policy: { access_mode: 'open', require_pin: false, has_plain_json: true }
    };

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function isLocalEnv() {
        const h = (global.location && global.location.hostname || '').toLowerCase();
        return h === 'localhost' || h === '127.0.0.1';
    }

    function fetchJsonTimeout(url, timeoutMs) {
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const t = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 2500) : null;
        return fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
            .finally(() => { if (t) clearTimeout(t); });
    }

    function resolveAccessPolicy() {
        return fetchJsonTimeout('data/portal_policy.json?_t=' + Date.now(), 2500).then((diskPol) => {
            const base = Object.assign({ access_mode: 'open', require_pin: false, has_plain_json: true, apps_script_url: '' }, diskPol || {});
            const appsUrl = String(urlParams.get('apps') || base.apps_script_url || '').trim();
            base.apps_script_url = appsUrl;
            let liveProbe = Promise.resolve(null);
            if (isLocalEnv()) {
                liveProbe = fetchJsonTimeout('/test_simrs_rdg/local_api.php?action=satusehat_policy&_t=' + Date.now(), 1500);
            } else if (appsUrl) {
                const sep = appsUrl.indexOf('?') === -1 ? '?' : '&';
                liveProbe = fetchJsonTimeout(appsUrl + sep + 'action=satusehat_policy&_t=' + Date.now(), 2500);
            }
            return liveProbe.then((live) => {
                if (live && live.ok) {
                    const liveMode = (live.access_mode === 'pin' || live.require_pin) ? 'pin' : 'open';
                    base.access_mode = (base.has_plain_json === false) ? 'pin' : liveMode;
                    base.require_pin = (base.access_mode === 'pin');
                } else {
                    base.require_pin = (base.access_mode === 'pin') || (base.has_plain_json === false);
                    base.access_mode = base.require_pin ? 'pin' : 'open';
                }
                STATE.policy = base;
                return base;
            });
        });
    }

    function loadPlainJson() {
        return fetch('data/satusehat_portal_data.json?_t=' + Date.now(), { cache: 'no-store' })
            .then((r) => {
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.json();
            });
    }

    function decryptVault(pin) {
        const cleanPin = String(pin || '').trim().toUpperCase();
        if (!cleanPin) return Promise.reject(new Error('PIN Akses wajib diisi.'));
        if (!global.TestPortalCrypto || typeof global.TestPortalCrypto.decryptEnvelopeObj !== 'function') {
            return Promise.reject(new Error('Pustaka enkripsi belum siap.'));
        }
        return fetch('data/satusehat_portal_data.enc?_t=' + Date.now(), { cache: 'no-store' })
            .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then((env) => global.TestPortalCrypto.decryptEnvelopeObj(env, cleanPin)
                .catch((firstErr) => {
                    const wrap = env && env.meta_hint && env.meta_hint.owner_key_wrap;
                    if (!wrap) throw firstErr;
                    return global.TestPortalCrypto.decryptEnvelopeObj(wrap, cleanPin)
                        .then((keyObj) => {
                            const innerCode = keyObj && keyObj.unlock_code;
                            if (!innerCode) throw firstErr;
                            return global.TestPortalCrypto.decryptEnvelopeObj(env, innerCode);
                        });
                }));
    }

    function statusBadgeClass(st) {
        const s = String(st || '').toUpperCase();
        if (s === 'PASTI') return 'lk-st ok';
        if (s === 'HEADER PANEL' || s === 'OPSI JAWABAN') return 'lk-st info';
        return 'lk-st warn';
    }

    function renderCollapsibleYellowBox(boxId, titleText, ringkasanItems, panduanTitle, panduanHtml) {
        const ringHtml = (ringkasanItems || []).map((t) => '<li>' + esc(t) + '</li>').join('');
        return '<div class="lk-yellow-box lk-yellow-acc" id="' + esc(boxId) + '">' +
            '<div class="lk-yb-acc-head" data-yb-toggle="' + esc(boxId) + '" role="button" tabindex="0" aria-expanded="true" aria-controls="' + esc(boxId) + '-body">' +
                '<span class="lk-yb-acc-title">&#128204; ' + esc(titleText) + '</span>' +
                '<button type="button" class="lk-yb-toggle" aria-label="Ringkas atau bentangkan panduan">&minus;</button>' +
            '</div>' +
            '<div class="lk-yb-body" id="' + esc(boxId) + '-body">' +
                '<div class="lk-yb-part">' +
                    '<div class="lk-yb-title">(1) Ringkasan</div>' +
                    '<ul class="lk-bullet-list">' + ringHtml + '</ul>' +
                '</div>' +
                '<div class="lk-yb-part">' +
                    '<div class="lk-yb-title">(2) ' + esc(panduanTitle || 'Penjelasan Keterangan & Apa yang Harus Dilakukan') + '</div>' +
                    panduanHtml +
                '</div>' +
            '</div>' +
        '</div>';
    }

    function applySectionAndSearch() {
        const sec = STATE.secFilter || 'all';
        document.querySelectorAll('[data-lk-sec]').forEach((b) => {
            b.classList.toggle('active', b.getAttribute('data-lk-sec') === sec);
        });
        document.querySelectorAll('.lk-section[data-sec-id]').forEach((el) => {
            const id = el.getAttribute('data-sec-id');
            const show = (sec === 'all' || sec === id);
            el.classList.toggle('hidden', !show);
        });

        const q = STATE.query.trim().toLowerCase();
        let shownRows = 0;
        let totalRows = 0;
        document.querySelectorAll('.lk-section:not(.hidden) table.lk-searchable tbody tr').forEach((tr) => {
            totalRows++;
            const match = !q || (tr.textContent || '').toLowerCase().includes(q);
            tr.classList.toggle('hidden', !match);
            if (match) shownRows++;
        });
        if ($('lkSearchCount')) {
            $('lkSearchCount').textContent = q ? (shownRows + ' / ' + totalRows + ' baris') : 'Semua';
        }
        if ($('btnLkSearchClear')) {
            $('btnLkSearchClear').classList.toggle('hidden', !q);
        }
    }

    function renderLembarKerja() {
        const d = STATE.data || {};
        const lk = d.lembar_kerja_terpadu || null;
        if (!lk) {
            $('lkRoot').innerHTML = '<div class="hero-card" style="color:#991b1b; font-weight:700;">Data <code>lembar_kerja_terpadu</code> belum tersedia di JSON portal.</div>';
            return;
        }
        const meta = lk.meta || {};
        const d16 = (d.live_summary && d.live_summary.dashboard_16) || {};
        const raporCols = Array.isArray(d16.rapor_16_columns) ? d16.rapor_16_columns : [];
        const b1 = lk.bagian_1 || {};
        const b2 = lk.bagian_2 || {};
        const b3 = lk.bagian_3 || {};
        const b4 = lk.bagian_4 || {};
        const b5 = lk.bagian_5 || {};

        if ($('tbMetaSub')) {
            $('tbMetaSub').textContent = 'Kode 1000266393 • Sync: ' + (meta.updated_at || '-') + ' • PDF On-Demand • 0 PII';
        }
        if (global.PortalDownloads && typeof global.PortalDownloads.mount === 'function') {
            global.PortalDownloads.mount('portalDownloadsMount', d.downloads_menu || null);
        }

        const kpiCards = (meta.cards || []).map((c) =>
            '<div class="lk-kpi-card"><div class="lk-kpi-val">' + esc(c.title) + '</div><div class="lk-kpi-sub">' + esc(c.sub) + '</div></div>'
        ).join('');

        const raporMini = raporCols.map((c) => {
            const out = !c.in_se16;
            const isZero = !c.nov_val || c.nov_val === '0';
            return '<div class="lk-rm-chip' + (out ? ' is-orange' : '') + (isZero ? ' is-zero' : ' is-ok') + '">' +
                '<b>' + esc(c.col_no) + '. ' + esc(c.label) + (out ? '*' : '') + '</b>' +
                '<span>' + esc(isZero ? '0 (' + c.wave + ')' : c.nov_val) + '</span>' +
            '</div>';
        }).join('');

        // Bagian 1
        const b1G = b1.guide_box || {};
        const b1BoxHtml = renderCollapsibleYellowBox(
            'yb-bag1',
            b1G.title || 'Panduan Pengisian Bagian 1 (Pendaftaran & Rekam Medis)',
            b1G.ringkasan_items || [],
            'Penjelasan Keterangan & Apa yang Harus Dilakukan Petugas',
            '<ul class="lk-bullet-list">' + (b1G.panduan_items || []).map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>'
        );
        const b1RuangRows = (b1.ruangan_13 || []).map((r, i) =>
            '<tr><td style="text-align:center;">' + (i + 1) + '</td><td style="text-align:center;">' + esc(r.id_ruangan) + '</td><td><b>' + esc(r.nama_ruangan) + '</b></td><td style="white-space:nowrap;">&#9744; Aktif &nbsp; &#9744; Nonaktif</td><td></td></tr>'
        ).join('');
        const b1AlergiRows = (b1.alergi_rows || []).map((a, i) => {
            const catTxt = a.category === 'medicine' ? 'Obat' : (a.category === 'food' ? 'Makanan' : (a.category === 'environment' ? 'Lingkungan' : (a.category || '-')));
            return '<tr><td style="text-align:center;">' + (i + 1) + '</td><td style="text-align:center;">' + esc(a.id_alergi) + '</td><td>' + esc(catTxt) + '</td><td>' + esc(a.nama_alergi || '(Kosong)') + '</td><td>' + (a.kode_ss ? '<code>' + esc(a.kode_ss) + '</code>' : '<span class="lk-empty-tag">(Kosong)</span>') + '</td><td style="text-align:center;">&#9744;</td></tr>';
        }).join('');

        // Bagian 2 (Kotak Kuning 2 Bagian Berbentuk Daftar + tombol -/+, default TERBUKA)
        const b2StatusList = '<ul class="lk-bullet-list lk-status-legend-list">' + (b2.panduan_status_items || []).map((it) =>
            '<li><span class="' + statusBadgeClass(it.label.split('(')[0].trim()) + '">' + esc(it.label) + '</span> &mdash; ' +
                esc(it.arti) + ' <b>Yang harus dilakukan:</b> ' + esc(it.aksi) +
            '</li>'
        ).join('') + '</ul>';
        const b2BoxHtml = renderCollapsibleYellowBox(
            'yb-bag2',
            'Panduan Pengisian Bagian 2 (Tim Laboratorium — 108 LOINC & 5 Spesimen)',
            b2.ringkasan_items || [],
            'Penjelasan Arti Setiap Status & Apa yang Harus Dilakukan Petugas Lab',
            b2StatusList
        );
        const b2LoincRows = (b2.loinc_rows || []).map((r) => {
            const isDash = r.usulan === '-' || r.usulan === '—' || r.usulan === '';
            const excelOk = /^YA/i.test(r.excel || '');
            return '<tr>' +
                '<td style="text-align:center;">' + esc(r.no) + '</td>' +
                '<td><b>' + esc(r.param) + '</b><div class="lk-subtxt">' + esc(r.layanan) + ' (id:' + esc(r.id_hasil) + '/pm:' + esc(r.id_pm) + ')</div></td>' +
                '<td style="text-align:center; white-space:nowrap;">' + (isDash ? '<b>&mdash;</b>' : '<span class="lk-loinc-pill">' + esc(r.usulan) + '</span>' + (excelOk ? '<div class="lk-excel-ok">&#10003; Di Excel</div>' : '<div class="lk-excel-cek">Cek Buku V12</div>')) + '</td>' +
                '<td>' + esc(r.catatan) + (excelOk ? '<div class="lk-subtxt">' + esc(r.excel) + '</div>' : '') + '</td>' +
                '<td style="text-align:center;"><span class="' + statusBadgeClass(r.status) + '">' + esc(r.status) + '</span></td>' +
                '<td style="white-space:nowrap; font-size:11px;">&#9744; ACC<br>&#9744; Ubah</td>' +
                '<td></td>' +
            '</tr>';
        }).join('');
        const b2SpecRows = (b2.specimen_rows || []).map((s, i) =>
            '<tr><td style="text-align:center;">' + (i + 1) + '</td><td>ID Baris ' + esc(s.id) + ' (id_pm=' + esc(s.id_pm) + ')</td><td>' + esc(s.layanan) + '</td><td>' + esc(s.usulan_snomed) + '</td><td style="text-align:center;">&#9744;</td><td></td></tr>'
        ).join('');

        // Bagian 3
        const b3G = b3.guide_box || {};
        const b3BoxHtml = renderCollapsibleYellowBox(
            'yb-bag3',
            b3G.title || 'Panduan Pengisian Bagian 3 (Instalasi Farmasi)',
            b3G.ringkasan_items || [],
            'Penjelasan Pilihan & Apa yang Harus Dilakukan Petugas Farmasi',
            '<ul class="lk-bullet-list">' + (b3G.panduan_items || []).map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>'
        );
        const renderKfaCell = (o) => {
            if (o.kfa && o.kfa !== '(Kosong)') {
                return '<code>' + esc(o.kfa) + '</code>';
            }
            if (o.usulan_kfa) {
                return '<span class="lk-empty-tag">(Kosong di SIMRS)</span>' +
                    '<div style="margin-top:3px;"><span class="lk-loinc-pill" title="' + esc(o.usulan_note || '') + '">Usulan: ' + esc(o.usulan_kfa) + '</span></div>' +
                    (o.usulan_alt ? '<div class="lk-subtxt">Alt: ' + esc(o.usulan_alt) + '</div>' : '');
            }
            return '<span class="lk-empty-tag">(Kosong)</span>';
        };
        const renderFarmasiRow = (o) => {
            const hasProp = (!o.kfa || o.kfa === '(Kosong)') && Boolean(o.usulan_kfa);
            return '<tr>' +
                '<td style="text-align:center;">' + esc(o.no) + '</td>' +
                '<td style="text-align:center;">' + esc(o.id_brg) + '</td>' +
                '<td><b>' + esc(o.nama) + '</b>' + (hasProp && o.usulan_note ? '<div class="lk-subtxt">KFA v2: ' + esc(o.usulan_note) + '</div>' : '') + '</td>' +
                '<td style="text-align:center;">' + renderKfaCell(o) + '</td>' +
                '<td style="white-space:nowrap;">&#9744; Setuju &nbsp; &#9744; Pisah' + (hasProp ? '<div style="margin-top:3px; font-weight:700; color:#0f766e;">&#9744; ACC KFA</div>' : '') + '</td>' +
                '<td></td>' +
            '</tr>';
        };
        const b3TubeRows = (b3.tube_rows || []).map(renderFarmasiRow).join('');
        const b3BotolRows = (b3.botol_rows || []).map(renderFarmasiRow).join('');

        // Bagian 4
        const b4G = b4.guide_box || {};
        const b4BoxHtml = renderCollapsibleYellowBox(
            'yb-bag4',
            b4G.title || 'Panduan Pengisian Bagian 4 (Tim Rawat Inap / Kepala Ruang)',
            b4G.ringkasan_items || [],
            'Penjelasan Kolom & Apa yang Harus Dilakukan Petugas Rawat Inap',
            '<ul class="lk-bullet-list">' + (b4G.panduan_items || []).map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>'
        );
        const b4ContohRows = (b4.contoh_rows || []).map((c) =>
            '<tr><td style="text-align:center;">' + esc(c.id_kamar) + '</td><td><b>' + esc(c.kamar) + '</b> (' + esc(c.bangsal) + ')</td><td><b>TERDAFTAR PRODUKSI</b> (DB Online &amp; DB Lokal sinkron)</td><td><code class="lk-uuid-code">' + esc(c.kode_ss) + '</code></td></tr>'
        ).join('');
        const b4SumEntries = Object.entries(b4.bangsal_sum || {});
        const b4SumRows = b4SumEntries.map(([bg, cnt], i) =>
            '<tr><td style="text-align:center;">' + (i + 1) + '</td><td>' + esc(bg) + '</td><td style="text-align:right;"><b>' + esc(cnt) + '</b></td></tr>'
        ).join('');
        const b4KamarRows = (b4.kamar_rows || []).map((k) =>
            '<tr><td style="text-align:center;">' + esc(k.no) + '</td><td style="text-align:center;">' + esc(k.id_kamar) + '</td><td>' + esc(k.bangsal) + '</td><td>' + esc(k.kelas) + '</td><td><b>' + esc(k.kamar) + '</b></td><td style="text-align:center;">' + esc(k.status_snap) + '</td><td style="text-align:center;">' + (k.kode_ss ? '&#9745;' : '&#9744;') + '</td><td style="font-size:10px; color:#0f766e;">' + (k.kode_ss ? '<code class="lk-uuid-code">' + esc(k.kode_ss) + '</code>' : esc(k.catatan_awal || '')) + '</td></tr>'
        ).join('');

        // Bagian 5
        const b5G = b5.guide_box || {};
        const b5BoxHtml = renderCollapsibleYellowBox(
            'yb-bag5',
            b5G.title || 'Panduan Pengisian Bagian 5 (SDM, Gizi, Komite Medik, & Radiologi)',
            b5G.ringkasan_items || [],
            'Cara Pengisian Lembar Konfirmasi',
            '<ul class="lk-bullet-list">' + (b5G.panduan_items || []).map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>'
        );
        const b5Rows = (b5.rows || []).map((r) =>
            '<tr class="' + (r.is_orange ? 'lk-row-orange' : '') + '">' +
                '<td style="text-align:center; font-weight:800;">' + esc(r.no) + '</td>' +
                '<td><b>' + esc(r.unit) + '</b>' + (r.is_orange ? '<div class="lk-orange-pill">DI LUAR 16 SE</div>' : '') + '</td>' +
                '<td><b>' + esc(r.title) + '</b><ul class="lk-bullet-list">' + (r.bullets || []).map((bl) => '<li>' + esc(bl) + '</li>').join('') + '</ul></td>' +
                '<td style="text-align:center;">&#9744;</td>' +
                '<td></td>' +
            '</tr>'
        ).join('');

        $('lkRoot').innerHTML =
            '<div class="lk-doc-head">' +
                '<h1>' + esc(meta.title || 'Lembar Kerja Konfirmasi Terpadu Unit RS — SATUSEHAT') + '</h1>' +
                '<div class="lk-doc-sub">' + esc(meta.subtitle || '') + ' &bull; Diperbarui: <b>' + esc(meta.updated_at || '-') + '</b> &bull; Rujukan Resmi: <a href="' + esc(meta.playbook_url || 'https://satusehat.kemkes.go.id/platform/docs/id/playbook/') + '" target="_blank" rel="noopener">Playbook SATUSEHAT Kemenkes</a></div>' +
            '</div>' +
            '<div class="lk-kpi-grid">' + kpiCards + '</div>' +
            '<div class="lk-info-box" style="margin-bottom:10px;">' +
                '<b>Peta 16 Kolom Resmi Rapor Kemenkes (Urutan Sesuai SS / Excel):</b> Bingkai <b style="color:#c2410c;">oranye (*)</b> = di luar 16 Poin Wajib SE 8399/2026 namun tetap dihitung pada kelengkapan 16 kolom Rapor Kemenkes.' +
                '<div class="lk-rm-grid">' + raporMini + '</div>' +
            '</div>' +

            // BAGIAN 1
            '<section class="lk-section" data-sec-id="bag1" id="sec-bag1">' +
                '<h2 class="lk-sec-bar">BAGIAN 1 &mdash; TIM PENDAFTARAN, REKAM MEDIS, &amp; KOMITE MEDIS (13 RUANG &amp; CATATAN ALERGI)</h2>' +
                b1BoxHtml +
                '<h3 class="lk-h3">1A. Daftar ' + esc((b1.ruangan_13 || []).length) + ' Ruangan Belum Memiliki Kode Lokasi SATUSEHAT</h3>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:5%;">No</th><th style="width:8%;">ID</th><th style="width:37%;">Nama Ruangan / Unit di SIMRS</th><th style="width:24%;">Status Operasional</th><th style="width:26%;">Keterangan / Gabung Unit</th></tr></thead><tbody>' + b1RuangRows + '</tbody></table>' +
                '<h3 class="lk-h3">1B. Daftar Catatan Alergi Pasien (Frame Oranye Kolom #11)</h3>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:5%;">No</th><th style="width:7%;">ID</th><th style="width:18%;">Kategori</th><th style="width:25%;">Nama Alergi</th><th style="width:25%;">Kode Alergi Saat Ini</th><th style="width:20%;">Cek Koreksi</th></tr></thead><tbody>' + b1AlergiRows + '</tbody></table>' +
            '</section>' +

            // BAGIAN 2
            '<section class="lk-section lk-page-break" data-sec-id="bag2" id="sec-bag2">' +
                '<h2 class="lk-sec-bar">BAGIAN 2 &mdash; TIM LABORATORIUM (PRE-FILLED DRAFT 108 PARAMETER LOINC + 5 SPESIMEN)</h2>' +
                b2BoxHtml +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:4%;">No</th><th style="width:24%;">Parameter Hasil Lab (SIMRS)</th><th style="width:12%;">Usulan LOINC</th><th style="width:25%;">Padanan Excel Kemenkes &amp; Catatan</th><th style="width:11%;">Status</th><th style="width:9%;">ACC</th><th style="width:15%;">Koreksi Lab</th></tr></thead><tbody>' + b2LoincRows + '</tbody></table>' +
                '<h3 class="lk-h3">2B. Daftar ' + esc((b2.specimen_rows || []).length) + ' Baris Spesimen Lab Belum Memiliki Kode SNOMED</h3>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:5%;">No</th><th style="width:20%;">ID Baris / Tarif</th><th style="width:23%;">Layanan Lab</th><th style="width:27%;">Usulan SNOMED</th><th style="width:7%;">ACC</th><th style="width:18%;">Keterangan</th></tr></thead><tbody>' + b2SpecRows + '</tbody></table>' +
            '</section>' +

            // BAGIAN 3
            '<section class="lk-section lk-page-break" data-sec-id="bag3" id="sec-bag3">' +
                '<h2 class="lk-sec-bar">BAGIAN 3 &mdash; TIM FARMASI (KONFIRMASI ' + esc((b3.tube_rows || []).length + (b3.botol_rows || []).length) + ' OBAT: 73 TUBE &amp; 74 BOTOL + 13 USULAN KFA)</h2>' +
                b3BoxHtml +
                '<h3 class="lk-h3">3A. 73 TUBE (' + esc((b3.tube_rows || []).length) + ' Obat) &mdash; Pilihan: Krim vs Pisah Bentuk Sediaan (+ 2 Usulan KFA)</h3>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:5%;">No</th><th style="width:7%;">ID Brg</th><th style="width:33%;">Nama Obat di SIMRS</th><th style="width:19%;">Kode KFA / Usulan</th><th style="width:18%;">Cek Pilihan</th><th style="width:18%;">Keterangan Farmasi</th></tr></thead><tbody>' + b3TubeRows + '</tbody></table>' +
                '<h3 class="lk-h3">3B. 74 BOTOL (' + esc((b3.botol_rows || []).length) + ' Obat) &mdash; Pilihan: Larutan vs Sirup/Infus (+ 11 Usulan KFA)</h3>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:5%;">No</th><th style="width:7%;">ID Brg</th><th style="width:33%;">Nama Obat di SIMRS</th><th style="width:19%;">Kode KFA / Usulan</th><th style="width:18%;">Cek Pilihan</th><th style="width:18%;">Keterangan Farmasi</th></tr></thead><tbody>' + b3BotolRows + '</tbody></table>' +
            '</section>' +

            // BAGIAN 4
            '<section class="lk-section lk-page-break" data-sec-id="bag4" id="sec-bag4">' +
                '<h2 class="lk-sec-bar">BAGIAN 4 &mdash; TIM RAWAT INAP (SELESAI 100%: ' + esc(b4.online_ada) + ' / ' + esc(b4.online_total) + ' KAMAR &amp; RANJANG TERDAFTAR PRODUKSI)</h2>' +
                b4BoxHtml +
                '<h3 class="lk-h3">4A. Sampel Perwakilan 7 Bangsal yang Terdaftar di SATUSEHAT Produksi</h3>' +
                '<table class="lk-tbl"><thead><tr><th style="width:8%;">ID</th><th style="width:26%;">Nama Kamar (Bangsal)</th><th style="width:31%;">Status Sinkronisasi</th><th style="width:35%;">Kode Lokasi Resmi SATUSEHAT (kode_ss)</th></tr></thead><tbody>' + b4ContohRows + '</tbody></table>' +
                '<h3 class="lk-h3">4B. Ringkasan 7 Bangsal (' + esc(b4.online_ada) + ' / ' + esc(b4.online_total) + ' Unit Aktif Terdaftar Produksi)</h3>' +
                '<table class="lk-tbl" style="max-width:460px;"><thead><tr><th style="width:12%;">No</th><th style="width:60%;">Bangsal / Ruang Rawat Inap</th><th style="width:28%;">Jumlah Baris</th></tr></thead><tbody>' + b4SumRows + '<tr><td colspan="2" style="text-align:right;"><b>TOTAL</b></td><td style="text-align:right;"><b>' + esc((b4.kamar_rows || []).length) + '</b></td></tr></tbody></table>' +
                '<h3 class="lk-h3">4C. Daftar Lengkap ' + esc((b4.kamar_rows || []).length) + ' Kamar / Bed Beserta Kode Lokasi Produksi (kode_ss)</h3>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:4%;">No</th><th style="width:6%;">ID</th><th style="width:16%;">Bangsal</th><th style="width:12%;">Kelas</th><th style="width:17%;">Nama Kamar / Bed</th><th style="width:8%;">Status*</th><th style="width:5%;">Aktif</th><th style="width:32%;">Kode Lokasi Resmi (kode_ss) / Catatan</th></tr></thead><tbody>' + b4KamarRows + '</tbody></table>' +
            '</section>' +

            // BAGIAN 5
            '<section class="lk-section lk-page-break" data-sec-id="bag5" id="sec-bag5">' +
                '<h2 class="lk-sec-bar">BAGIAN 5 &mdash; TIM SDM, INSTALASI GIZI, KOMITE MEDIK, &amp; RADIOLOGI (PENDAMPING GELOMBANG B&ndash;D)</h2>' +
                b5BoxHtml +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:4%;">No</th><th style="width:22%;">Unit / PIC</th><th style="width:50%;">Hal yang Perlu Dikonfirmasi &amp; Pilihan Keputusan (0 PII)</th><th style="width:6%;">Cek</th><th style="width:18%;">Keputusan / Tindak Lanjut</th></tr></thead><tbody>' + b5Rows + '</tbody></table>' +
            '</section>';

        document.querySelectorAll('.lk-yb-acc-head[data-yb-toggle]').forEach((head) => {
            const box = $(head.getAttribute('data-yb-toggle'));
            if (!box) return;
            const toggle = () => {
                const collapsed = box.classList.toggle('is-collapsed');
                head.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
                const btn = box.querySelector('.lk-yb-toggle');
                if (btn) btn.innerHTML = collapsed ? '+' : '&minus;';
            };
            head.addEventListener('click', toggle);
            head.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); }
            });
        });

        applySectionAndSearch();

        if (urlParams.get('autoprint') === '1') {
            setTimeout(() => { global.print(); }, 450);
        }
    }

    function bindEvents() {
        const toolsAcc = $('lkToolsAcc');
        const toolsHead = document.querySelector('[data-lk-tools-toggle]');
        const toolsBtn = $('btnLkToolsToggle');
        if (toolsAcc && toolsHead) {
            const toggleTools = (ev) => {
                if (ev && ev.target && ev.target.closest && ev.target.closest('#portalDownloadsMount')) return;
                const collapsed = toolsAcc.classList.toggle('is-collapsed');
                toolsHead.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
                if (toolsBtn) toolsBtn.innerHTML = collapsed ? '+' : '&minus;';
            };
            toolsHead.addEventListener('click', toggleTools);
            toolsHead.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggleTools(ev); }
            });
        }
        document.querySelectorAll('[data-lk-sec]').forEach((btn) => {
            btn.addEventListener('click', () => {
                STATE.secFilter = btn.getAttribute('data-lk-sec') || 'all';
                applySectionAndSearch();
            });
        });
        const inp = $('lkSearchInp');
        if (inp) {
            let tm = null;
            inp.addEventListener('input', (e) => {
                clearTimeout(tm);
                tm = setTimeout(() => { STATE.query = e.target.value || ''; applySectionAndSearch(); }, 150);
            });
        }
        if ($('btnLkSearchClear')) {
            $('btnLkSearchClear').addEventListener('click', () => {
                if (inp) inp.value = '';
                STATE.query = '';
                applySectionAndSearch();
            });
        }
        if ($('btnLkPrintPdf')) {
            $('btnLkPrintPdf').addEventListener('click', () => { global.print(); });
        }
        const btt = $('btnBackToTop');
        if (btt) {
            const onScroll = () => btt.classList.toggle('is-visible', global.scrollY > 160);
            global.addEventListener('scroll', onScroll, { passive: true });
            btt.addEventListener('click', () => global.scrollTo({ top: 0, behavior: 'smooth' }));
            onScroll();
        }
    }

    function boot() {
        bindEvents();
        resolveAccessPolicy().then((pol) => {
            if (!pol.require_pin) {
                loadPlainJson()
                    .then((json) => { STATE.data = json; renderLembarKerja(); })
                    .catch((err) => { $('lkRoot').innerHTML = '<div class="hero-card" style="color:#991b1b;">Gagal memuat JSON: ' + esc(err.message) + '</div>'; });
                return;
            }
            const gate = $('ssAccessGate');
            if (gate) gate.classList.remove('hidden');
            const form = $('ssGateForm');
            if (form) {
                form.addEventListener('submit', (e) => {
                    e.preventDefault();
                    decryptVault($('ssGatePin') ? $('ssGatePin').value : '')
                        .then((json) => {
                            if (gate) gate.classList.add('hidden');
                            STATE.data = json;
                            renderLembarKerja();
                        })
                        .catch((err) => {
                            if ($('ssGateErr')) {
                                $('ssGateErr').textContent = err.message || 'PIN tidak valid.';
                                $('ssGateErr').classList.remove('hidden');
                            }
                        });
                });
            }
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})(window);
