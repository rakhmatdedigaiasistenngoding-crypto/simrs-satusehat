(function (global) {
    'use strict';

    const DEFAULT_MENU = [
        {
            id: 'lk_pdf',
            kind: 'page_print',
            label: 'Lembar Kerja Terpadu Unit RS (Cetak / PDF A4)',
            sub: '5 Bagian Unit RS • Selalu sinkron otomatis (0 PII)',
            url: 'lembar-kerja.html',
            print_url: 'lembar-kerja.html?autoprint=1',
            badge: 'PDF On-Demand',
            tone: 'teal'
        },
        {
            id: 'gizi_xlsx_full',
            kind: 'protected_xlsx',
            label: 'Excel Isian Modul Gizi Des 2026 — Lengkap (+ Pasien)',
            sub: 'Internal RS • Lokal/LAN langsung unduh, Online wajib PIN',
            enc_url: 'data/gizi_des2026_xlsx.enc',
            local_direct_url: '/sim-rsj-new/ai_simrs/sandbox/outputs/LEMBAR_KERJA_ISIAN_MODUL_GIZI_DESEMBER_2026.xlsx',
            filename: 'LEMBAR_KERJA_ISIAN_MODUL_GIZI_DESEMBER_2026.xlsx',
            badge: 'Internal Ber-PIN',
            tone: 'orange'
        },
        {
            id: 'gizi_xlsx_tpl',
            kind: 'direct',
            label: 'Excel Template Form & Kamus Gizi (Kosong / 0 PII)',
            sub: '72 kolom Asuhan + 37 kolom Skrining + Kamus (Tanpa PIN)',
            url: 'assets/docs/TEMPLATE_FORM_ISIAN_MODUL_GIZI_SATUSEHAT_0PII.xlsx',
            filename: 'TEMPLATE_FORM_ISIAN_MODUL_GIZI_SATUSEHAT_0PII.xlsx',
            badge: '0 PII • Bebas',
            tone: 'ok'
        }
    ];

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function isLocalOrLanHost() {
        const h = (global.location && global.location.hostname || '').toLowerCase();
        if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
        if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
        if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
        const m = h.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
        if (m) {
            const oct = Number(m[1]);
            if (oct >= 16 && oct <= 31) return true;
        }
        return false;
    }

    function b64ToBytes(b64) {
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    function triggerDownloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename || 'download.xlsx';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
    }

    function triggerDownloadUrl(url, filename, newTab) {
        const a = document.createElement('a');
        a.href = url;
        if (newTab) {
            a.target = '_blank';
            a.rel = 'noopener';
        } else if (filename) {
            a.download = filename;
        }
        document.body.appendChild(a);
        a.click();
        setTimeout(() => a.remove(), 300);
    }

    function probeLocalFile(url) {
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const t = ctrl ? setTimeout(() => ctrl.abort(), 1600) : null;
        return fetch(url, { method: 'HEAD', cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
            .then((r) => Boolean(r && r.ok))
            .catch(() => false)
            .finally(() => { if (t) clearTimeout(t); });
    }

    function ensurePinModal() {
        let modal = document.getElementById('pdPinModal');
        if (modal) return modal;
        modal = document.createElement('div');
        modal.id = 'pdPinModal';
        modal.className = 'pd-modal-backdrop hidden no-print';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.innerHTML =
            '<div class="pd-modal-card">' +
                '<div class="pd-modal-head">' +
                    '<div class="pd-modal-title">&#128274; Unduhan Excel Internal RS</div>' +
                    '<button type="button" class="pd-modal-close" id="pdModalClose" aria-label="Tutup">&times;</button>' +
                '</div>' +
                '<div class="pd-modal-body">' +
                    '<p class="pd-modal-desc" id="pdModalDesc">Berkas ini berisi daftar pasien internal RS. Masukkan PIN Internal Portal SATUSEHAT untuk membuka kunci dan mengunduhnya secara aman di browser Anda.</p>' +
                    '<div id="pdModalErr" class="pd-modal-err hidden" role="alert"></div>' +
                    '<form id="pdModalForm" autocomplete="off">' +
                        '<label class="pd-modal-lbl" for="pdModalPin">PIN Akses Internal:</label>' +
                        '<input type="password" id="pdModalPin" class="pd-modal-inp" maxlength="24" autocomplete="one-time-code" placeholder="Masukkan PIN Akses" required>' +
                        '<div class="pd-modal-actions">' +
                            '<button type="button" class="btn btn-dark btn-sm" id="pdModalCancel">Batal</button>' +
                            '<button type="submit" class="btn btn-teal btn-sm" id="pdModalSubmit">&#128275; Buka &amp; Unduh Excel</button>' +
                        '</div>' +
                    '</form>' +
                    '<div class="pd-modal-note">Catatan: Berkas tetap terenkripsi AES-256-GCM di internet. Saat dibuka melalui <code>localhost</code> / server intranet RSJ, berkas terunduh langsung tanpa PIN.</div>' +
                '</div>' +
            '</div>';
        document.body.appendChild(modal);

        const close = () => {
            modal.classList.add('hidden');
            const err = document.getElementById('pdModalErr');
            if (err) { err.textContent = ''; err.classList.add('hidden'); }
            const inp = document.getElementById('pdModalPin');
            if (inp) inp.value = '';
        };
        document.getElementById('pdModalClose').addEventListener('click', close);
        document.getElementById('pdModalCancel').addEventListener('click', close);
        modal.addEventListener('click', (ev) => { if (ev.target === modal) close(); });
        document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !modal.classList.contains('hidden')) close(); });
        return modal;
    }

    function decryptAndDownloadXlsx(item, pin) {
        const cleanPin = String(pin || '').trim().toUpperCase();
        if (!cleanPin) return Promise.reject(new Error('PIN wajib diisi.'));
        if (!global.TestPortalCrypto || typeof global.TestPortalCrypto.decryptEnvelopeObj !== 'function') {
            return Promise.reject(new Error('Modul enkripsi browser belum dimuat.'));
        }
        return fetch(item.enc_url + '?_t=' + Date.now(), { cache: 'no-store' })
            .then((r) => {
                if (!r.ok) throw new Error('Berkas terenkripsi belum tersedia (HTTP ' + r.status + ').');
                return r.json();
            })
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
                }))
            .then((obj) => {
                if (!obj || !obj.b64) throw new Error('Isi berkas terdekripsi tidak valid.');
                const bytes = b64ToBytes(obj.b64);
                const mime = obj.mime || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
                triggerDownloadBlob(new Blob([bytes], { type: mime }), obj.filename || item.filename || 'lembar_kerja_gizi.xlsx');
            });
    }

    function openProtectedDownload(item) {
        const tryDirect = isLocalOrLanHost() && item.local_direct_url;
        const openModal = () => {
            const modal = ensurePinModal();
            const err = document.getElementById('pdModalErr');
            const inp = document.getElementById('pdModalPin');
            const form = document.getElementById('pdModalForm');
            const submitBtn = document.getElementById('pdModalSubmit');
            const desc = document.getElementById('pdModalDesc');
            if (desc) desc.innerHTML = 'Unduh <b>' + esc(item.label) + '</b>. Masukkan PIN Internal Portal SATUSEHAT untuk membuka kunci dan mengunduh file Excel secara aman di browser Anda.';
            if (err) { err.textContent = ''; err.classList.add('hidden'); }
            if (inp) inp.value = '';
            modal.classList.remove('hidden');
            setTimeout(() => { if (inp) inp.focus(); }, 60);

            form.onsubmit = (ev) => {
                ev.preventDefault();
                if (err) err.classList.add('hidden');
                if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Membuka kunci...'; }
                decryptAndDownloadXlsx(item, inp ? inp.value : '')
                    .then(() => { modal.classList.add('hidden'); })
                    .catch((e) => {
                        if (err) {
                            err.textContent = (e && /decrypt/i.test(String(e.message || e))) ? 'PIN tidak sesuai atau gagal mendekripsi berkas.' : (e.message || 'Gagal membuka berkas.');
                            err.classList.remove('hidden');
                        }
                    })
                    .finally(() => {
                        if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = '&#128275; Buka &amp; Unduh Excel'; }
                    });
            };
        };

        if (tryDirect) {
            probeLocalFile(item.local_direct_url).then((ok) => {
                if (ok) triggerDownloadUrl(item.local_direct_url, item.filename, false);
                else openModal();
            });
        } else {
            openModal();
        }
    }

    function renderMenuItems(panel, items) {
        panel.innerHTML = items.map((it, idx) => {
            const tone = esc(it.tone || 'slate');
            const icon = it.kind === 'protected_xlsx' ? '&#128274;' : (it.kind === 'page_print' ? '&#128424;' : '&#128196;');
            return '<button type="button" class="pd-item" data-pd-idx="' + idx + '">' +
                '<span class="pd-item-ico">' + icon + '</span>' +
                '<span class="pd-item-txt">' +
                    '<span class="pd-item-title">' + esc(it.label) + '</span>' +
                    '<span class="pd-item-sub">' + esc(it.sub || '') + '</span>' +
                '</span>' +
                '<span class="pd-badge ' + tone + '">' + esc(it.badge || 'Unduh') + '</span>' +
            '</button>';
        }).join('');

        panel.querySelectorAll('.pd-item[data-pd-idx]').forEach((btn) => {
            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                const it = items[Number(btn.getAttribute('data-pd-idx'))];
                panel.classList.add('hidden');
                const tog = panel.parentElement && panel.parentElement.querySelector('.pd-toggle-btn');
                if (tog) tog.setAttribute('aria-expanded', 'false');
                if (!it) return;
                if (it.kind === 'protected_xlsx') {
                    openProtectedDownload(it);
                } else if (it.kind === 'page_print') {
                    if (/lembar-kerja\.html/i.test(global.location.pathname || '')) {
                        global.print();
                    } else {
                        global.location.href = it.url || 'lembar-kerja.html';
                    }
                } else if (it.kind === 'direct_tab') {
                    triggerDownloadUrl(it.url, '', true);
                } else {
                    triggerDownloadUrl(it.url, it.filename || '', false);
                }
            });
        });
    }

    function mount(containerId, menuItems) {
        const host = document.getElementById(containerId || 'portalDownloadsMount');
        if (!host) return;
        const items = Array.isArray(menuItems) && menuItems.length ? menuItems : DEFAULT_MENU;
        let wrap = host.querySelector('.pd-dropdown');
        if (!wrap) {
            host.innerHTML =
                '<div class="pd-dropdown">' +
                    '<button type="button" class="btn btn-teal btn-sm pd-toggle-btn" aria-haspopup="menu" aria-expanded="false">' +
                        '&#128229; Cetak &amp; Download &#9662;' +
                    '</button>' +
                    '<div class="pd-panel hidden" role="menu"></div>' +
                '</div>';
            wrap = host.querySelector('.pd-dropdown');
            const btn = wrap.querySelector('.pd-toggle-btn');
            const panel = wrap.querySelector('.pd-panel');
            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                const willOpen = panel.classList.contains('hidden');
                panel.classList.toggle('hidden', !willOpen);
                btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
            });
            document.addEventListener('click', (ev) => {
                if (!wrap.contains(ev.target)) {
                    panel.classList.add('hidden');
                    btn.setAttribute('aria-expanded', 'false');
                }
            });
            document.addEventListener('keydown', (ev) => {
                if (ev.key === 'Escape') {
                    panel.classList.add('hidden');
                    btn.setAttribute('aria-expanded', 'false');
                }
            });
        }
        renderMenuItems(wrap.querySelector('.pd-panel'), items);
    }

    function autoBootFallback() {
        const host = document.getElementById('portalDownloadsMount');
        if (!host || host.querySelector('.pd-dropdown')) return;
        mount('portalDownloadsMount', DEFAULT_MENU);
        fetch('data/satusehat_portal_data.json?_t=' + Date.now(), { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
                if (d && Array.isArray(d.downloads_menu) && d.downloads_menu.length) {
                    mount('portalDownloadsMount', d.downloads_menu);
                }
            })
            .catch(() => {});
    }

    global.PortalDownloads = { mount: mount, openProtectedDownload: openProtectedDownload };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoBootFallback);
    else setTimeout(autoBootFallback, 250);
})(window);
