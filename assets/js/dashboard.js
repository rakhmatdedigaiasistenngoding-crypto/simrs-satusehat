(function (global) {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const urlParams = new URLSearchParams(global.location.search || '');
    const STATE = {
        data: null,
        groupFilter: 'all',
        query: '',
        hits: [],
        activeHitIdx: -1,
        parentAuth: null,
        policy: {
            access_mode: 'open',
            require_pin: false,
            has_plain_json: true,
            has_enc_vault: false,
            apps_script_url: ''
        }
    };

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function isTrustedParentOrigin(org) {
        if (!org || org === 'null') return false;
        if (org === global.location.origin) return true;
        if (org === 'https://portal-simrs-rdg.vercel.app') return true;
        if (org === 'https://rakhmatdedigaiasistenngoding-crypto.github.io') return true;
        return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(org);
    }

    function isLocalEnv() {
        const h = (global.location && global.location.hostname || '').toLowerCase();
        return h === 'localhost' || h === '127.0.0.1';
    }

    function fetchJsonTimeout(url, timeoutMs) {
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const t = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 2000) : null;
        return fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
            .finally(() => { if (t) clearTimeout(t); });
    }

    function resolveAccessPolicy() {
        return fetchJsonTimeout('data/portal_policy.json?_t=' + Date.now(), 2500).then((diskPol) => {
            const base = Object.assign({
                access_mode: 'open',
                require_pin: false,
                has_plain_json: true,
                has_enc_vault: false,
                apps_script_url: ''
            }, diskPol || {});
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

    function loadPlainPortalJson() {
        return fetch('data/satusehat_portal_data.json?_t=' + Date.now(), { cache: 'no-store' })
            .then((r) => {
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.json();
            });
    }

    function decryptSatusehatVault(enteredPin) {
        const cleanPin = String(enteredPin || '').trim().toUpperCase();
        if (!cleanPin) return Promise.reject(new Error('PIN Akses wajib diisi.'));
        if (!global.TestPortalCrypto || typeof global.TestPortalCrypto.decryptEnvelopeObj !== 'function') {
            return Promise.reject(new Error('Pustaka enkripsi belum siap.'));
        }
        return fetch('data/satusehat_portal_data.enc?_t=' + Date.now(), { cache: 'no-store' })
            .then((r) => {
                if (!r.ok) throw new Error('Berkas terenkripsi (.enc) belum tersedia (HTTP ' + r.status + ').');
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
                }));
    }

    function applyGroupFilter() {
        let shown = 0;
        let total = 0;
        document.querySelectorAll('#dash16Table tbody tr[data-d16-group]').forEach((tr) => {
            total++;
            const vis = STATE.groupFilter === 'all' || tr.getAttribute('data-d16-group') === STATE.groupFilter;
            tr.classList.toggle('hidden', !vis);
            if (vis) {
                shown++;
                const noCell = tr.querySelector('.dash16-no-cell');
                if (noCell) noCell.textContent = String(shown);
            }
        });
        if ($('dashCountBadge')) {
            $('dashCountBadge').textContent = shown + ' / ' + total + ' baris';
        }
    }

    // ---- Safe Live Search + Highlight (Serupa Portal Utama index.html) ----
    function clearSearchMarks(root) {
        if (!root) return;
        root.querySelectorAll('mark.search-hl').forEach((mk) => {
            const parent = mk.parentNode;
            if (!parent) return;
            parent.replaceChild(document.createTextNode(mk.textContent || ''), mk);
            parent.normalize();
        });
    }

    function scrollToHitTarget(targetEl) {
        if (!targetEl) return;
        const topbar = $('topToolbar');
        const topH = (topbar ? Math.round(topbar.getBoundingClientRect().bottom) : 100) + 14;
        const wrap = targetEl.closest('.table-wrap');
        if (wrap && wrap.scrollWidth > wrap.clientWidth) {
            const tRect = targetEl.getBoundingClientRect();
            const wRect = wrap.getBoundingClientRect();
            const desiredLeft = wrap.scrollLeft + (tRect.left - wRect.left) - Math.max(24, (wrap.clientWidth - tRect.width) / 2);
            wrap.scrollLeft = Math.max(0, desiredLeft);
        }
        const rect = targetEl.getBoundingClientRect();
        const availH = Math.max(220, global.innerHeight - topH - 24);
        const padTop = Math.min(110, Math.max(16, (availH - rect.height) * 0.25));
        const desiredY = (global.scrollY || document.documentElement.scrollTop || 0) + rect.top - topH - padTop;
        global.scrollTo({ top: Math.max(0, Math.round(desiredY)), behavior: 'smooth' });
    }

    function focusSearchHit(idx) {
        if (!STATE.hits.length) return;
        const n = STATE.hits.length;
        const nextIdx = ((idx % n) + n) % n;
        if (STATE.activeHitIdx >= 0 && STATE.hits[STATE.activeHitIdx]) {
            STATE.hits[STATE.activeHitIdx].classList.remove('active');
        }
        STATE.activeHitIdx = nextIdx;
        const activeMark = STATE.hits[nextIdx];
        activeMark.classList.add('active');
        scrollToHitTarget(activeMark);
        if ($('searchHitCounter')) {
            $('searchHitCounter').textContent = (nextIdx + 1) + ' / ' + n;
        }
    }

    function applyLiveSearch(queryStr) {
        const root = $('dashRoot');
        clearSearchMarks(root);
        STATE.hits = [];
        STATE.activeHitIdx = -1;
        const q = String(queryStr || '').trim();
        STATE.query = q;
        if ($('btnSearchClear')) {
            $('btnSearchClear').classList.toggle('hidden', q.length === 0);
        }
        if (q.length < 2 || !root) {
            if ($('searchHitCounter')) $('searchHitCounter').textContent = '0 / 0';
            return;
        }
        const qLower = q.toLowerCase();
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode: function (node) {
                const p = node.parentElement;
                if (!p) return NodeFilter.FILTER_REJECT;
                const tag = p.tagName;
                if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BUTTON' || p.closest('button')) return NodeFilter.FILTER_REJECT;
                if (p.closest('tr.hidden')) return NodeFilter.FILTER_REJECT;
                if (!node.nodeValue || node.nodeValue.toLowerCase().indexOf(qLower) === -1) return NodeFilter.FILTER_SKIP;
                return NodeFilter.FILTER_ACCEPT;
            }
        });

        const matchingNodes = [];
        while (walker.nextNode()) matchingNodes.push(walker.currentNode);

        matchingNodes.forEach((textNode) => {
            const text = textNode.nodeValue;
            const low = text.toLowerCase();
            const frag = document.createDocumentFragment();
            let pos = 0;
            let idx = low.indexOf(qLower, pos);
            while (idx !== -1) {
                if (idx > pos) frag.appendChild(document.createTextNode(text.slice(pos, idx)));
                const mark = document.createElement('mark');
                mark.className = 'search-hl';
                mark.textContent = text.slice(idx, idx + q.length);
                frag.appendChild(mark);
                STATE.hits.push(mark);
                pos = idx + q.length;
                idx = low.indexOf(qLower, pos);
            }
            if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
            if (textNode.parentNode) textNode.parentNode.replaceChild(frag, textNode);
        });

        if (STATE.hits.length > 0) {
            focusSearchHit(0);
        } else if ($('searchHitCounter')) {
            $('searchHitCounter').textContent = '0 / 0';
        }
    }

    function renderDashboard() {
        const d = STATE.data || {};
        const m = d.meta || {};
        const d16 = (d.live_summary && d.live_summary.dashboard_16) || null;
        if ($('tbMetaSub')) {
            $('tbMetaSub').textContent = 'Kode ' + (m.fasyankes_code || '1000266393') + ' • Sync: ' + (m.generated_at || '-') + ' • 0 PII';
        }
        if (!d16 || !Array.isArray(d16.items)) {
            $('dashRoot').innerHTML = '<div class="hero-card" style="color:#991b1b; font-weight:700;">Data dashboard_16 belum tersedia di JSON portal.</div>';
            return;
        }

        const kpis = (d16.kpi_cards || []).map((k) =>
            '<div class="dash16-kpi ' + esc(k.tone || 'info') + '">' +
                '<div class="dash16-kpi-lbl">' + esc(k.label) + '</div>' +
                '<div class="dash16-kpi-val">' + esc(k.value) + '</div>' +
                '<div class="dash16-kpi-sub">' + esc(k.sub) + '</div>' +
                '<div class="dash16-bar-track"><div class="dash16-bar-fill ' + esc(k.tone || 'info') + '" style="width:' + Math.max(0, Math.min(100, Number(k.pct || 0))) + '%;"></div></div>' +
            '</div>'
        ).join('');

        const guardNotes = Array.isArray(d16.guardrail_notes) && d16.guardrail_notes.length
            ? '<div class="dash16-guard-box">' +
                '<strong>&#128737; Status Penjaga Keamanan (Online &rarr; Lokal) &amp; Catatan Sinkronisasi Terkini:</strong>' +
                '<ul>' + d16.guardrail_notes.map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul>' +
              '</div>'
            : '';

        const rows = d16.items.map((it, idx) => {
            const noUrut = Number(it.no || (idx + 1));
            const pBef = Math.max(0, Math.min(100, Number(it.pct_sebelum || 0)));
            const pNow = Math.max(0, Math.min(100, Number(it.pct_sekarang || 0)));
            const grpLbl = it.group === 'modul' ? '6 Modul Wajib' : '10 Resource FHIR';
            const detailHref = 'index.html#' + encodeURIComponent(it.anchor || ('item-' + it.id));
            return '<tr class="dash16-row" data-d16-group="' + esc(it.group) + '" data-d16-href="' + esc(detailHref) + '" title="Klik baris atau tombol untuk membaca penjelasan lengkap ' + esc(it.id) + ' di Portal Laporan Utama">' +
                '<td class="dash16-no-cell" style="text-align:center; font-weight:800; color:#0f172a;">' + noUrut + '</td>' +
                '<td>' +
                    '<div><span class="item-code-pill">' + esc(it.id) + '</span> <b>' + esc(it.judul) + '</b></div>' +
                    '<div class="dash16-item-meta">' +
                        '<span class="dash16-grp-tag ' + esc(it.group) + '">' + grpLbl + '</span>' +
                        (it.item_dimaksud ? '<span class="dash16-item-spec">' + esc(it.item_dimaksud) + '</span>' : '') +
                    '</div>' +
                    (it.cakupan_terkait ? '<div class="dash16-item-rel">&#128279; ' + esc(it.cakupan_terkait) + '</div>' : '') +
                    '<div style="margin-top:5px;">' +
                        '<a class="dash16-jump-btn no-print" href="' + esc(detailHref) + '">&#8599; Penjelasan Bab ' + (it.group === 'modul' ? '2' : '3') + '</a>' +
                    '</div>' +
                '</td>' +
                '<td style="text-align:right; white-space:nowrap;"><b>' + pBef + '%</b></td>' +
                '<td><div class="dash16-dual-wrap">' +
                    '<div class="dash16-dual-row"><span style="width:36px;">Awal</span><div class="dash16-dual-track"><div class="dash16-dual-before" style="width:' + pBef + '%;"></div></div></div>' +
                    '<div class="dash16-dual-row"><span style="width:36px;">Kini</span><div class="dash16-dual-track"><div class="dash16-dual-now" style="width:' + pNow + '%;"></div></div></div>' +
                    '<div style="font-size:11px; font-weight:700; color:#0f766e;">' + esc(it.pct_label || (pNow + '%')) + '</div>' +
                '</div></td>' +
                '<td class="dash16-awam-cell">' + esc(it.alasan_awam || '-') + '</td>' +
                '<td>' + esc(it.penyebab_sebelum) + '</td>' +
                '<td>' + esc(it.progres_sekarang) + '</td>' +
            '</tr>';
        }).join('');

        $('dashRoot').innerHTML =
            '<section class="dash16-card" id="dashboard-16">' +
                '<div class="dash16-head">' +
                    '<div>' +
                        '<h1 class="dash16-title" style="font-size:18px;">Dashboard Progres Keseluruhan 16 Poin Wajib SATUSEHAT (6 Modul + 10 Resource FHIR)</h1>' +
                        '<div class="dash16-sub">RSJD Provinsi Lampung (Kode <code>' + esc(m.fasyankes_code || '1000266393') + '</code>) &bull; Diperbarui: <b>' + esc(d16.updated_at || m.generated_at || '-') + '</b> &bull; Klik item mana saja untuk beralih ke penjelasan rinci di <a href="index.html" style="color:#0f766e; font-weight:700;">Portal Laporan Utama</a></div>' +
                    '</div>' +
                    '<div class="dash16-filter-bar no-print">' +
                        '<span id="dashCountBadge" class="hit-badge" style="color:#fff;">16 / 16 baris</span>' +
                        '<button type="button" class="tab-btn active" data-d16-filter="all">Semua (16)</button>' +
                        '<button type="button" class="tab-btn" data-d16-filter="modul">6 Modul (M1&ndash;M6)</button>' +
                        '<button type="button" class="tab-btn" data-d16-filter="resource">10 Resource (R1&ndash;R10)</button>' +
                    '</div>' +
                '</div>' +
                '<div class="dash16-kpi-grid">' + kpis + '</div>' +
                guardNotes +
                '<div class="dash16-note">&#8505; ' + esc(d16.note_policy || '') + '</div>' +
                '<div class="table-wrap"><table class="data-table" id="dash16Table">' +
                    '<thead><tr><th style="width:3.5%; text-align:center;">No</th><th style="width:21.5%;">Kode, Nama, &amp; Rincian Item Wajib</th><th style="width:5.5%; text-align:right;">% Awal</th><th style="width:13.5%;">Progres (Awal vs Kini)</th><th style="width:22%;">Alasan Belum Bisa Sinkron ke SS (Bahasa Awam)</th><th style="width:16%;">Penyebab &amp; Total Sebelumnya</th><th style="width:18%;">Volume Progres Sekarang &amp; Sisa</th></tr></thead>' +
                    '<tbody>' + rows + '</tbody>' +
                '</table></div>' +
            '</section>';

        document.querySelectorAll('[data-d16-filter]').forEach((btn) => {
            btn.addEventListener('click', () => {
                STATE.groupFilter = btn.getAttribute('data-d16-filter') || 'all';
                document.querySelectorAll('[data-d16-filter]').forEach((b) => b.classList.toggle('active', b === btn));
                applyGroupFilter();
                if (STATE.query.length >= 2) applyLiveSearch(STATE.query);
            });
        });

        document.querySelectorAll('#dash16Table tbody tr[data-d16-href]').forEach((tr) => {
            tr.addEventListener('click', (ev) => {
                if (ev.target && ev.target.closest && ev.target.closest('a')) return;
                const href = tr.getAttribute('data-d16-href');
                if (href) global.location.href = href;
            });
        });

        applyGroupFilter();
        if (STATE.query.length >= 2) applyLiveSearch(STATE.query);
    }

    function bindToolbarAndScroll() {
        let searchTimer = null;
        const inp = $('dashSearchInp');
        if (inp) {
            inp.addEventListener('input', (e) => {
                clearTimeout(searchTimer);
                const val = e.target.value;
                searchTimer = setTimeout(() => applyLiveSearch(val), 180);
            });
            inp.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    if (STATE.hits.length) focusSearchHit(STATE.activeHitIdx + (e.shiftKey ? -1 : 1));
                    else applyLiveSearch(inp.value);
                }
            });
        }
        if ($('btnSearchNext')) {
            $('btnSearchNext').addEventListener('click', () => focusSearchHit(STATE.activeHitIdx + 1));
        }
        if ($('btnSearchPrev')) {
            $('btnSearchPrev').addEventListener('click', () => focusSearchHit(STATE.activeHitIdx - 1));
        }
        if ($('btnSearchClear')) {
            $('btnSearchClear').addEventListener('click', () => {
                if (inp) inp.value = '';
                applyLiveSearch('');
            });
        }
        const mobBtn = $('btnMobTopbarToggle');
        const topbar = $('topToolbar');
        if (mobBtn && topbar) {
            mobBtn.addEventListener('click', () => {
                const collapsed = topbar.classList.toggle('is-mob-collapsed');
                mobBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
                mobBtn.innerHTML = collapsed ? '&#9662; Menu' : '&#9652; Ringkas';
            });
        }
        const btnPrint = $('btnPrintDash');
        if (btnPrint) {
            btnPrint.addEventListener('click', () => global.print());
        }
        const btt = $('btnBackToTop');
        if (btt) {
            const syncBtt = () => btt.classList.toggle('is-visible', ((global.scrollY || document.documentElement.scrollTop || 0) > 160));
            global.addEventListener('scroll', syncBtt, { passive: true });
            btt.addEventListener('click', () => global.scrollTo({ top: 0, behavior: 'smooth' }));
            syncBtt();
        }
    }

    function showPinGate() {
        document.body.classList.remove('ss-gate-checking');
        document.body.classList.add('ss-gate-locked');
        if ($('ssGateView')) $('ssGateView').classList.remove('hidden');
    }

    function unlockAndRender(json) {
        STATE.data = json;
        document.body.classList.remove('ss-gate-checking', 'ss-gate-locked');
        if ($('ssGateView')) $('ssGateView').classList.add('hidden');
        renderDashboard();
    }

    function init() {
        bindToolbarAndScroll();

        global.addEventListener('message', (ev) => {
            if (!isTrustedParentOrigin(ev.origin)) return;
            const msg = ev.data;
            if (!msg || typeof msg !== 'object' || msg.type !== 'SIMRS_PORTAL_AUTH') return;
            STATE.parentAuth = {
                name: String(msg.name || '').trim() || 'Peninjau Portal',
                unit: String(msg.unit || '').trim() || 'RSJD Lampung',
                pin: String(msg.pin || '').trim()
            };
            if (!STATE.data && STATE.policy && STATE.policy.require_pin && STATE.parentAuth.pin) {
                decryptSatusehatVault(STATE.parentAuth.pin)
                    .then((json) => unlockAndRender(json))
                    .catch(() => showPinGate());
            }
        });
        if (global.parent && global.parent !== global) {
            try { global.parent.postMessage({ type: 'SIMRS_SATUSEHAT_READY' }, '*'); } catch (e) {}
        }

        const form = $('ssGateForm');
        if (form) {
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                const nm = ($('ssGateName') ? $('ssGateName').value : '').trim();
                const un = ($('ssGateUnit') ? $('ssGateUnit').value : '').trim();
                const pin = ($('ssGatePin') ? $('ssGatePin').value : '').trim();
                const alertEl = $('ssGateAlert');
                const btn = $('ssGateSubmitBtn');
                if (!nm || !un || !pin) {
                    if (alertEl) {
                        alertEl.textContent = 'Nama, Bagian/Unit Kerja, dan PIN Akses wajib diisi.';
                        alertEl.classList.remove('hidden');
                    }
                    return;
                }
                if (alertEl) alertEl.classList.add('hidden');
                if (btn) { btn.disabled = true; btn.textContent = 'Membuka enkripsi AES-256-GCM...'; }
                decryptSatusehatVault(pin)
                    .then((json) => {
                        try { localStorage.setItem('simrs_satusehat_reviewer_v1', JSON.stringify({ name: nm, unit: un })); } catch (ignore) {}
                        unlockAndRender(json);
                    })
                    .catch((err) => {
                        if (alertEl) {
                            alertEl.textContent = (err && err.message && err.message.indexOf('HTTP') !== -1)
                                ? err.message
                                : 'PIN tidak cocok atau gagal mendekripsi berkas portal.';
                            alertEl.classList.remove('hidden');
                        }
                    })
                    .finally(() => {
                        if (btn) { btn.disabled = false; btn.textContent = '\uD83D\uDD13 Buka Dashboard Terenkripsi'; }
                    });
            });
        }

        resolveAccessPolicy().then((pol) => {
            if (!pol.require_pin) {
                return loadPlainPortalJson().then((json) => unlockAndRender(json));
            }
            const startPinCheck = () => {
                if (STATE.data) return;
                if (STATE.parentAuth && STATE.parentAuth.pin) {
                    decryptSatusehatVault(STATE.parentAuth.pin)
                        .then((json) => unlockAndRender(json))
                        .catch(() => showPinGate());
                } else {
                    showPinGate();
                }
            };
            if (global.parent && global.parent !== global) {
                setTimeout(startPinCheck, 240);
            } else {
                startPinCheck();
            }
        }).catch((err) => {
            document.body.classList.remove('ss-gate-checking', 'ss-gate-locked');
            $('dashRoot').innerHTML = '<div class="hero-card" style="color:#991b1b; font-weight:700;">Gagal memuat dataset: ' + esc(err.message) + '</div>';
        });
    }

    document.addEventListener('DOMContentLoaded', init);
})(window);
