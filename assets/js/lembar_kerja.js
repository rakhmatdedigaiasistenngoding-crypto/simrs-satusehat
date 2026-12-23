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
        const b1RuangRows = (b1.ruangan_13 || []).map((r, i) =>
            '<tr><td style="text-align:center;">' + (i + 1) + '</td><td style="text-align:center;">' + esc(r.id_ruangan) + '</td><td><b>' + esc(r.nama_ruangan) + '</b></td><td style="white-space:nowrap;">&#9744; Aktif &nbsp; &#9744; Nonaktif</td><td></td></tr>'
        ).join('');
        const b1AlergiRows = (b1.alergi_rows || []).map((a, i) => {
            const catTxt = a.category === 'medicine' ? 'medicine (OK di API)' : (a.category || '-');
            return '<tr><td style="text-align:center;">' + (i + 1) + '</td><td style="text-align:center;">' + esc(a.id_alergi) + '</td><td>' + esc(catTxt) + '</td><td>' + esc(a.nama_alergi || '(Kosong)') + '</td><td>' + (a.kode_ss ? '<code>' + esc(a.kode_ss) + '</code>' : '<span class="lk-empty-tag">(Kosong)</span>') + '</td><td style="text-align:center;">&#9744;</td></tr>';
        }).join('');

        // Bagian 2 (Kotak Kuning 2 Bagian Berbentuk Daftar)
        const b2RingkasanList = (b2.ringkasan_items || []).map((t) => '<li>' + esc(t) + '</li>').join('');
        const b2StatusList = (b2.panduan_status_items || []).map((it) =>
            '<li><span class="' + statusBadgeClass(it.label.split('(')[0].trim()) + '">' + esc(it.label) + '</span> &mdash; ' +
                esc(it.arti) + ' <b>Yang harus dilakukan:</b> ' + esc(it.aksi) +
            '</li>'
        ).join('');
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
        const b3TubeRows = (b3.tube_rows || []).map((o) =>
            '<tr><td style="text-align:center;">' + esc(o.no) + '</td><td style="text-align:center;">' + esc(o.id_brg) + '</td><td><b>' + esc(o.nama) + '</b></td><td style="text-align:center;">' + (o.kfa && o.kfa !== '(Kosong)' ? '<code>' + esc(o.kfa) + '</code>' : '<span class="lk-empty-tag">(Kosong)</span>') + '</td><td style="white-space:nowrap;">&#9744; Setuju &nbsp; &#9744; Pisah</td><td></td></tr>'
        ).join('');
        const b3BotolRows = (b3.botol_rows || []).map((o) =>
            '<tr><td style="text-align:center;">' + esc(o.no) + '</td><td style="text-align:center;">' + esc(o.id_brg) + '</td><td><b>' + esc(o.nama) + '</b></td><td style="text-align:center;">' + (o.kfa && o.kfa !== '(Kosong)' ? '<code>' + esc(o.kfa) + '</code>' : '<span class="lk-empty-tag">(Kosong)</span>') + '</td><td style="white-space:nowrap;">&#9744; Setuju &nbsp; &#9744; Pisah</td><td></td></tr>'
        ).join('');

        // Bagian 4
        const b4ContohRows = (b4.contoh_rows || []).map((c) =>
            '<tr><td style="text-align:center;">' + esc(c.id_kamar) + '</td><td>' + esc(c.bangsal) + '</td><td>' + esc(c.kelas) + '</td><td><b>' + esc(c.kamar) + '</b></td><td style="text-align:center;">' + esc(c.status_kmr) + '</td><td><code class="lk-uuid-code">' + esc(c.kode_ss) + '</code></td></tr>'
        ).join('');
        const b4SumEntries = Object.entries(b4.bangsal_sum || {});
        const b4SumRows = b4SumEntries.map(([bg, cnt], i) =>
            '<tr><td style="text-align:center;">' + (i + 1) + '</td><td>' + esc(bg) + '</td><td style="text-align:right;"><b>' + esc(cnt) + '</b></td></tr>'
        ).join('');
        const b4KamarRows = (b4.kamar_rows || []).map((k) => {
            const hasEx = (b4.contoh_rows || []).some((c) => Number(c.id_kamar) === Number(k.id_kamar));
            return '<tr><td style="text-align:center;">' + esc(k.no) + '</td><td style="text-align:center;">' + esc(k.id_kamar) + '</td><td>' + esc(k.bangsal) + '</td><td>' + esc(k.kelas) + '</td><td><b>' + esc(k.kamar) + '</b>' + (hasEx ? ' <span class="lk-st ok" style="font-size:9.5px;">Ada contoh kode_ss lokal</span>' : '') + '</td><td style="text-align:center;">' + esc(k.status_snap) + '</td><td style="text-align:center;">&#9744;</td><td></td></tr>';
        }).join('');

        // Bagian 5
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
                '<h3 class="lk-h3">1A. Daftar ' + esc((b1.ruangan_13 || []).length) + ' Ruangan Belum Memiliki ID Lokasi SATUSEHAT (<code>ss_id IS NULL</code>)</h3>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:5%;">No</th><th style="width:8%;">ID</th><th style="width:37%;">Nama Ruangan / Unit di SIMRS</th><th style="width:24%;">Status Operasional</th><th style="width:26%;">Keterangan / Gabung Unit</th></tr></thead><tbody>' + b1RuangRows + '</tbody></table>' +
                '<h3 class="lk-h3">1B. Daftar Catatan Alergi Pasien (<code>pasien_alergi</code> &mdash; Frame Oranye Kolom #11)</h3>' +
                '<div class="lk-yellow-box">' + esc(b1.alergi_info || '') + '</div>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:5%;">No</th><th style="width:7%;">ID</th><th style="width:20%;">Kategori</th><th style="width:25%;">Nama Alergi</th><th style="width:23%;">kode_ss Saat Ini</th><th style="width:20%;">Cek Koreksi SNOMED</th></tr></thead><tbody>' + b1AlergiRows + '</tbody></table>' +
            '</section>' +

            // BAGIAN 2
            '<section class="lk-section lk-page-break" data-sec-id="bag2" id="sec-bag2">' +
                '<h2 class="lk-sec-bar">BAGIAN 2 &mdash; TIM LABORATORIUM (PRE-FILLED DRAFT 108 PARAMETER LOINC + 5 SPESIMEN)</h2>' +
                '<div class="lk-yellow-box lk-yellow-structured">' +
                    '<div class="lk-yb-part">' +
                        '<div class="lk-yb-title">(1) Ringkasan Draft Pre-Filled LOINC &amp; Spesimen Lab</div>' +
                        '<ul class="lk-bullet-list">' + b2RingkasanList + '</ul>' +
                    '</div>' +
                    '<div class="lk-yb-part">' +
                        '<div class="lk-yb-title">(2) Penjelasan Arti Setiap Status &amp; Apa yang Harus Dilakukan Petugas Lab</div>' +
                        '<ul class="lk-bullet-list lk-status-legend-list">' + b2StatusList + '</ul>' +
                    '</div>' +
                '</div>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:4%;">No</th><th style="width:24%;">Parameter Hasil Lab (SIMRS)</th><th style="width:12%;">Usulan LOINC</th><th style="width:25%;">Padanan Excel Kemenkes &amp; Catatan</th><th style="width:11%;">Status</th><th style="width:9%;">ACC</th><th style="width:15%;">Koreksi Lab</th></tr></thead><tbody>' + b2LoincRows + '</tbody></table>' +
                '<h3 class="lk-h3">2B. Daftar ' + esc((b2.specimen_rows || []).length) + ' Baris Spesimen Lab Belum Memiliki Kode SNOMED (<code>lab_layanan_pasien_spesimen</code>)</h3>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:5%;">No</th><th style="width:20%;">ID Baris / Tarif</th><th style="width:23%;">Layanan Lab</th><th style="width:27%;">Usulan SNOMED</th><th style="width:7%;">ACC</th><th style="width:18%;">Keterangan</th></tr></thead><tbody>' + b2SpecRows + '</tbody></table>' +
            '</section>' +

            // BAGIAN 3
            '<section class="lk-section lk-page-break" data-sec-id="bag3" id="sec-bag3">' +
                '<h2 class="lk-sec-bar">BAGIAN 3 &mdash; TIM FARMASI (KONFIRMASI ' + esc((b3.tube_rows || []).length + (b3.botol_rows || []).length) + ' OBAT: 73 TUBE &amp; 74 BOTOL)</h2>' +
                '<div class="lk-yellow-box"><b>Sudah Aktif:</b> 11 baris satuan pasti (8 signa + 75 VIAL, 76 AMPUL, 79 PASANG AMPUL = 41 obat suntik) sudah live di DB Online &amp; Lokal. Mohon konfirmasi obat campuran di bawah (tidak mengubah etiket pasien &mdash; hanya kode sediaan laporan SATUSEHAT).</div>' +
                '<h3 class="lk-h3">3A. 73 TUBE (' + esc((b3.tube_rows || []).length) + ' Obat) &mdash; Pilihan: CRM/BS030 (Krim) vs Salep</h3>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:5%;">No</th><th style="width:8%;">ID Brg</th><th style="width:36%;">Nama Obat di SIMRS</th><th style="width:14%;">Kode KFA</th><th style="width:19%;">Cek Pilihan</th><th style="width:18%;">Keterangan Farmasi</th></tr></thead><tbody>' + b3TubeRows + '</tbody></table>' +
                '<h3 class="lk-h3">3B. 74 BOTOL (' + esc((b3.botol_rows || []).length) + ' Obat) &mdash; Pilihan: SOL/BS032 (Larutan) vs Sirup/Infus</h3>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:5%;">No</th><th style="width:8%;">ID Brg</th><th style="width:36%;">Nama Obat di SIMRS</th><th style="width:14%;">Kode KFA</th><th style="width:19%;">Cek Pilihan</th><th style="width:18%;">Keterangan Farmasi</th></tr></thead><tbody>' + b3BotolRows + '</tbody></table>' +
            '</section>' +

            // BAGIAN 4
            '<section class="lk-section lk-page-break" data-sec-id="bag4" id="sec-bag4">' +
                '<h2 class="lk-sec-bar">BAGIAN 4 &mdash; TIM RAWAT INAP (DB ONLINE: ' + esc(b4.online_kosong) + '/' + esc(b4.online_total) + ' BELUM kode_ss &bull; DB LOKAL: ' + esc(b4.lokal_kosong) + ' KOSONG + ' + esc(b4.lokal_ada) + ' CONTOH)</h2>' +
                '<div class="lk-info-box">' +
                    '<ul class="lk-bullet-list" style="margin:0;">' +
                        '<li><b>Status DB Online Produksi (<code>jasminersj_simrs</code>):</b> <b>' + esc(b4.online_ada) + '</b> punya <code>kode_ss</code> produksi, <b>' + esc(b4.online_kosong) + '</b> dari <b>' + esc(b4.online_total) + '</b> baris kamar masih kosong di 7 bangsal.</li>' +
                        '<li><b>Status DB Lokal (<code>jasminersj_lokal</code>):</b> <b>' + esc(b4.lokal_ada) + '</b> kamar sudah memiliki contoh <code>kode_ss</code> uji/staging (<b>Picu III</b> di Ruang Murai/UPIP) dan <b>' + esc(b4.lokal_kosong) + '</b> kamar lainnya masih kosong.</li>' +
                        '<li><b>Alur Pendaftaran:</b> ' + esc(b4.note_alur || '') + '</li>' +
                        '<li><b>Arti Kolom Status (TERISI/KOSONG):</b> ' + esc(b4.note_status || '') + '</li>' +
                    '</ul>' +
                '</div>' +
                '<h3 class="lk-h3">4A. Contoh Bentuk <code>kode_ss</code> yang Sudah Ada di DB Lokal (' + esc(b4.lokal_ada) + ' Kamar)</h3>' +
                '<table class="lk-tbl"><thead><tr><th style="width:9%;">ID Kamar</th><th style="width:20%;">Bangsal</th><th style="width:12%;">Kelas</th><th style="width:15%;">Nama Kamar</th><th style="width:10%;">Status Lokal</th><th style="width:34%;">Contoh kode_ss (UUID SATUSEHAT)</th></tr></thead><tbody>' + b4ContohRows + '</tbody></table>' +
                '<h3 class="lk-h3">4B. Ringkasan 7 Bangsal (DB Online: ' + esc(b4.online_kosong) + ' Belum kode_ss Produksi)</h3>' +
                '<table class="lk-tbl" style="max-width:460px;"><thead><tr><th style="width:12%;">No</th><th style="width:60%;">Bangsal / Ruang Rawat Inap</th><th style="width:28%;">Jumlah Baris</th></tr></thead><tbody>' + b4SumRows + '<tr><td colspan="2" style="text-align:right;"><b>TOTAL</b></td><td style="text-align:right;"><b>' + esc((b4.kamar_rows || []).length) + '</b></td></tr></tbody></table>' +
                '<h3 class="lk-h3">4C. Daftar Lengkap ' + esc((b4.kamar_rows || []).length) + ' Baris Kamar / Bed untuk Konfirmasi Keaktifan</h3>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:5%;">No</th><th style="width:8%;">ID</th><th style="width:18%;">Bangsal</th><th style="width:14%;">Kelas</th><th style="width:23%;">Nama Kamar / Bed</th><th style="width:9%;">Status*</th><th style="width:6%;">Aktif</th><th style="width:17%;">Keterangan / Nonaktif / Gabung</th></tr></thead><tbody>' + b4KamarRows + '</tbody></table>' +
            '</section>' +

            // BAGIAN 5
            '<section class="lk-section lk-page-break" data-sec-id="bag5" id="sec-bag5">' +
                '<h2 class="lk-sec-bar">BAGIAN 5 &mdash; TIM SDM, INSTALASI GIZI, KOMITE MEDIK, &amp; RADIOLOGI (PENDAMPING GELOMBANG B&ndash;D)</h2>' +
                '<table class="lk-tbl lk-searchable"><thead><tr><th style="width:4%;">No</th><th style="width:22%;">Unit / PIC</th><th style="width:50%;">Hal yang Perlu Dikonfirmasi &amp; Pilihan Keputusan (0 PII)</th><th style="width:6%;">Cek</th><th style="width:18%;">Keputusan / Tindak Lanjut</th></tr></thead><tbody>' + b5Rows + '</tbody></table>' +
            '</section>';

        applySectionAndSearch();

        if (urlParams.get('autoprint') === '1') {
            setTimeout(() => { global.print(); }, 450);
        }
    }

    function bindEvents() {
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
