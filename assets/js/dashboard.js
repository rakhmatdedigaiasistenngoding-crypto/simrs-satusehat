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
        document.querySelectorAll('.dash16-item-card[data-d16-group]').forEach((card) => {
            const vis = STATE.groupFilter === 'all' || card.getAttribute('data-d16-group') === STATE.groupFilter;
            card.classList.toggle('hidden', !vis);
        });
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
            $('dashCountBadge').textContent = shown + ' / ' + total + ' item';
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

    function setAccExpanded(secEl, expand) {
        if (!secEl) return;
        const exp = Boolean(expand);
        secEl.classList.toggle('is-collapsed', !exp);
        const head = secEl.querySelector('.dash16-acc-head');
        const btn = secEl.querySelector('.dash16-acc-btn');
        if (head) head.setAttribute('aria-expanded', exp ? 'true' : 'false');
        if (btn) {
            btn.setAttribute('aria-expanded', exp ? 'true' : 'false');
            btn.innerHTML = exp ? '&minus;' : '+';
            btn.setAttribute('title', exp ? 'Ciutkan bagian ini' : 'Bentangkan bagian ini');
        }
    }

    function wrapCollapsibleSec(secId, titleHtml, subHtml, bodyHtml, extraCls) {
        return '<section class="dash16-acc is-collapsed ' + (extraCls || '') + '" id="' + esc(secId) + '">' +
            '<div class="dash16-acc-head" data-acc-toggle="' + esc(secId) + '" role="button" tabindex="0" aria-expanded="false">' +
                '<div class="dash16-acc-titles">' +
                    '<div class="dash16-acc-title">' + titleHtml + '</div>' +
                    (subHtml ? '<div class="dash16-acc-sub">' + subHtml + '</div>' : '') +
                '</div>' +
                '<button type="button" class="dash16-acc-btn no-print" data-acc-btn="' + esc(secId) + '" aria-label="Buka atau tutup bagian" aria-expanded="false" title="Bentangkan bagian ini">+</button>' +
            '</div>' +
            '<div class="dash16-acc-body">' + bodyHtml + '</div>' +
        '</section>';
    }

    function scrollToHitTarget(targetEl) {
        if (!targetEl) return;
        let pAcc = targetEl.closest('.dash16-acc.is-collapsed');
        while (pAcc) {
            setAccExpanded(pAcc, true);
            pAcc = pAcc.parentElement ? pAcc.parentElement.closest('.dash16-acc.is-collapsed') : null;
        }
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
                if (p.closest('.hidden')) return NodeFilter.FILTER_REJECT;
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
        if (global.PortalDownloads && typeof global.PortalDownloads.mount === 'function') {
            global.PortalDownloads.mount('portalDownloadsMount', d.downloads_menu || null);
        }

        const pdfLk = d16.pdf_lembar_kerja || (d.reference_docs && d.reference_docs.pdf_lembar_kerja_meta) || null;
        const pdfLkUrl = (pdfLk && pdfLk.url) || 'lembar-kerja.html';
        const pdfLkUpd = (pdfLk && pdfLk.updated_at) ? pdfLk.updated_at : (d16.updated_at || '');
        if ($('btnPdfTerpadu')) {
            $('btnPdfTerpadu').setAttribute('href', pdfLkUrl);
            $('btnPdfTerpadu').setAttribute('title', 'Buka Lembar Kerja Terpadu Unit RS & Generate PDF A4 On-Demand' + (pdfLkUpd ? ' (Sync: ' + pdfLkUpd + ')' : '') + ' — 0 PII');
        }

        const ov = d16.overall_progress || null;
        const overallHtml = ov && Array.isArray(ov.stages) ? (
            '<div class="dash16-overall-box">' +
                '<div class="dash16-overall-head">' +
                    '<div class="dash16-overall-title">&#127919; ' + esc(ov.title || 'Progres Keseluruhan Integrasi SATUSEHAT') + '</div>' +
                    '<div class="dash16-overall-sub">' + esc(ov.subtitle || '') + '</div>' +
                '</div>' +
                '<div class="dash16-overall-grid">' +
                    ov.stages.map((st) => {
                        const rPct = Math.max(0, Math.min(100, Number(st.rapor_pct || 0)));
                        const aPct = Math.max(0, Math.min(100, Number(st.avg_pct || 0)));
                        const cPct = Math.max(0, Math.min(100, Number(st.cols_pct || 0)));
                        const barCls = st.key === 'proyeksi' ? 'dash16-dual-proj' : (st.key === 'real' ? 'dash16-dual-real' : 'dash16-dual-before');
                        return '<div class="dash16-overall-stage ' + esc(st.tone || 'slate') + '">' +
                            '<div class="dash16-stage-lbl">' + esc(st.label) + '</div>' +
                            '<div class="dash16-stage-metrics">' +
                                '<div class="dash16-stage-rapor">' + esc(st.rapor_text || (rPct + '%')) + '<small>Rapor Resmi</small></div>' +
                                '<div class="dash16-stage-avg">' + esc(st.avg_text || (aPct + '%')) + '<small>' + esc(st.avg_label || 'Rata-rata 22 Item') + '</small></div>' +
                            '</div>' +
                            (st.items22_text ? '<div class="dash16-stage-cols">&#128203; 22 Item (16 SE | 6 Ext): ' + esc(st.items22_text) + '</div>' : '') +
                            (st.cols_text ? '<div class="dash16-stage-cols">&#128202; Kolom Rapor (Wajib | Luar): ' + esc(st.cols_text) + '</div>' : '') +
                            '<div class="dash16-stage-bars">' +
                                '<div class="dash16-stage-bar-row"><span>Rapor</span><div class="dash16-dual-track"><div class="' + barCls + '" style="width:' + rPct + '%;"></div></div><span>' + esc(st.rapor_text || (rPct + '%')) + '</span></div>' +
                                (st.cols_text ? '<div class="dash16-stage-bar-row"><span>Kolom</span><div class="dash16-dual-track"><div class="dash16-dual-cols" style="width:' + cPct + '%;"></div></div><span>' + esc(st.cols_text) + '</span></div>' : '') +
                                '<div class="dash16-stage-bar-row"><span>22 Item</span><div class="dash16-dual-track"><div class="' + barCls + '" style="width:' + aPct + '%;"></div></div><span>' + esc(st.avg_text || (aPct + '%')) + '</span></div>' +
                            '</div>' +
                            '<div class="dash16-stage-desc">' + esc(st.desc || '') + '</div>' +
                        '</div>';
                    }).join('') +
                '</div>' +
                (function (ov) {
                    function fmtRk(t) {
                        return esc(String(t || ''))
                            .replace(/==([^=]+)==/g, '<mark class="rk-hl">$1</mark>')
                            .replace(/\*\*([^*]+)\*\*/g, '<b style="color:#0f172a;">$1</b>')
                            .replace(/(\(\d+\))/g, '<b style="color:#0f172a;">$1</b>');
                    }
                    const sb = ov.summary_box;
                    if (!sb) {
                        return ov.formula_note ? '<div class="dash16-overall-foot">&#128204; ' + esc(ov.formula_note).replace(/(\(\d+\))/g, '<b style="color:#0f172a;">$1</b>') + '</div>' : '';
                    }
                    let h = '<div class="rk-summary-box">';
                    h += '<div class="rk-summary-title">&#128204; ' + esc(sb.title || 'Rangkuman Perkembangan Integrasi SATUSEHAT') + '</div>';
                    if (sb.intro) h += '<p class="rk-summary-intro">' + fmtRk(sb.intro) + '</p>';
                    if (sb.sec1) {
                        h += '<div class="rk-sec">';
                        h += '<div class="rk-sec-title">' + fmtRk(sb.sec1.title) + '</div>';
                        if (sb.sec1.lead) h += '<p class="rk-sec-lead">' + fmtRk(sb.sec1.lead) + '</p>';
                        if (Array.isArray(sb.sec1.bullets) && sb.sec1.bullets.length) {
                            h += '<ul class="rk-bullets">' + sb.sec1.bullets.map((b) => '<li>' + fmtRk(b) + '</li>').join('') + '</ul>';
                        }
                        if (Array.isArray(sb.sec1.table_rows) && sb.sec1.table_rows.length) {
                            h += '<div class="rk-table-wrap"><table class="rk-table"><thead><tr>' +
                                (sb.sec1.table_headers || []).map((th) => '<th>' + esc(th) + '</th>').join('') +
                                '</tr></thead><tbody>' +
                                sb.sec1.table_rows.map((row) => '<tr>' + row.map((c) => '<td>' + fmtRk(c) + '</td>').join('') + '</tr>').join('') +
                                '</tbody></table></div>';
                        }
                        h += '</div>';
                    }
                    if (sb.sec2) {
                        h += '<div class="rk-sec">';
                        h += '<div class="rk-sec-title">' + fmtRk(sb.sec2.title) + '</div>';
                        if (sb.sec2.lead) h += '<p class="rk-sec-lead">' + fmtRk(sb.sec2.lead) + '</p>';
                        if (Array.isArray(sb.sec2.subitems) && sb.sec2.subitems.length) {
                            h += '<div class="rk-sub-list">' + sb.sec2.subitems.map((si) =>
                                '<div class="rk-sub-item"><div class="rk-sub-head"><span class="rk-sub-lbl">' + esc(si.label) + '</span><span>' + fmtRk(si.text) + '</span></div></div>'
                            ).join('') + '</div>';
                        }
                        h += '</div>';
                    }
                    if (sb.sec3) {
                        h += '<div class="rk-sec">';
                        h += '<div class="rk-sec-title">' + fmtRk(sb.sec3.title) + '</div>';
                        if (Array.isArray(sb.sec3.subitems) && sb.sec3.subitems.length) {
                            h += '<div class="rk-sub-list">' + sb.sec3.subitems.map((si) =>
                                '<div class="rk-sub-item">' +
                                    '<div class="rk-sub-head"><span class="rk-sub-lbl">' + esc(si.label) + '</span><span><b>' + fmtRk(si.heading) + '</b></span></div>' +
                                    (Array.isArray(si.bullets) && si.bullets.length ? '<ul class="rk-bullets">' + si.bullets.map((b) => '<li>' + fmtRk(b) + '</li>').join('') + '</ul>' : '') +
                                '</div>'
                            ).join('') + '</div>';
                        }
                        h += '</div>';
                    }
                    h += '</div>';
                    return h;
                })(ov) +
            '</div>'
        ) : '';

        const raporCols = Array.isArray(d16.rapor_16_columns) ? d16.rapor_16_columns : [];
        const raporStripBody = raporCols.length ? (
            '<div class="rapor16-strip-legend" style="margin-bottom:8px;">' +
                '<span class="rapor16-leg-chip in-ok">&#9632; Masuk 16 SE &amp; Aktif</span>' +
                '<span class="rapor16-leg-chip in-fail">&#9632; Masuk 16 SE &amp; Masih 0</span>' +
                '<span class="rapor16-leg-chip out-orange">&#9632; Frame Oranye: Di Luar 16 Poin SE (6 Kolom)</span>' +
            '</div>' +
            '<div class="rapor16-strip-grid" id="rapor16Matrix">' +
                raporCols.map((c) => {
                    const out = !c.in_se16;
                    const isZero = !c.nov_val || c.nov_val === '0';
                    const cls = 'rapor-col-chip ' + (isZero ? 'status-fail' : 'status-ok') + (out ? ' is-out-of-16' : '');
                    return '<div class="' + cls + '" title="' + esc(c.action || '') + '">' +
                        '<div>' +
                            '<div class="rapor-col-top"><span class="rapor-col-no">#' + esc(String(c.col_no)) + '</span><span class="rapor-col-tag">' + (out ? 'LUAR 16' : esc(c.ref)) + '</span></div>' +
                            '<div class="rapor-col-name">' + esc(c.label) + '</div>' +
                            '<div class="rapor-col-fhir">' + esc(c.fhir) + '</div>' +
                        '</div>' +
                        '<div>' +
                            '<div class="rapor-col-val' + (isZero ? ' is-zero' : '') + '">' + (isZero ? '0 / Kosong' : esc(c.nov_val)) + '</div>' +
                            '<div class="rapor-col-wave">' + esc(c.wave) + ' &bull; ' + esc(c.ref) + '</div>' +
                        '</div>' +
                    '</div>';
                }).join('') +
            '</div>'
        ) : '';
        const raporStripHtml = raporCols.length
            ? wrapCollapsibleSec(
                'sec-rapor16',
                '&#128203; Peta 16 Kolom Resmi Rapor Kemenkes (Urutan Sesuai Gambar SS / Excel Nov 2026)',
                '10 kolom masuk 16 Poin SE + 6 kolom di luar 16 SE (frame oranye) &bull; Klik + untuk membuka',
                raporStripBody,
                'dash16-acc-rapor'
            )
            : '';

        const stratWaves = Array.isArray(d16.strategy_100) ? d16.strategy_100 : [];
        const stratBody = stratWaves.length ? (
            '<div class="strategy100-grid" id="strategi100">' +
                stratWaves.map((w) =>
                    '<article class="strategy100-card ' + esc(w.tone || 'slate') + '">' +
                        '<div class="strategy100-wave">' + esc(w.wave) + '</div>' +
                        '<div class="strategy100-meta">' +
                            '<span class="strategy100-badge">' + esc(w.target) + '</span>' +
                            '<span class="strategy100-badge">' + esc(w.est_pct) + '</span>' +
                        '</div>' +
                        '<ul class="strategy100-list">' + (w.items || []).map((li) => '<li>' + esc(li) + '</li>').join('') + '</ul>' +
                        '<div class="strategy100-pic">&#128101; PIC: ' + esc(w.pic || '-') + '</div>' +
                    '</article>'
                ).join('') +
            '</div>'
        ) : '';
        const stratHtml = stratWaves.length
            ? wrapCollapsibleSec(
                'sec-strat100',
                '&#128640; Strategi Eksekusi Tercepat Mengejar 100% (16/16 Kolom Rapor + 16 Poin Wajib SE)',
                'Urutan Gelombang A &rarr; D berdasarkan usaha terkecil &amp; dampak kenaikan kolom terbesar &bull; Klik + untuk membuka',
                stratBody,
                'dash16-acc-strat'
            )
            : '';

        const totalItems = d16.items.length;
        const cntMod = d16.items.filter((x) => x.group === 'modul').length;
        const cntRes = d16.items.filter((x) => x.group === 'resource').length;
        const cntExt = d16.items.filter((x) => x.group === 'rapor_extra').length;

        const itemCards = d16.items.map((it, idx) => {
            const noUrut = Number(it.no || (idx + 1));
            const pBef = Math.max(0, Math.min(100, Number(it.pct_sebelum || 0)));
            const pReal = Math.max(0, Math.min(100, Number(it.pct_real !== undefined ? it.pct_real : (it.pct_sekarang || 0))));
            const pProj = Math.max(0, Math.min(100, Number(it.pct_proyeksi !== undefined ? it.pct_proyeksi : (it.pct_sekarang || 0))));
            const isOut = Boolean(it.out_of_16 || it.group === 'rapor_extra');
            const grpLbl = it.group === 'modul' ? '6 Modul' : (it.group === 'rapor_extra' ? 'Luar 16 SE (Rapor)' : '10 Resource');
            const rowId = 'dash16-row-' + it.id;
            const detailHref = 'index.html#' + encodeURIComponent(it.anchor || ('item-' + it.id));
            const jumpTxt = it.group === 'modul' ? '&#8599; Bab 2' : (it.group === 'rapor_extra' ? '&#8599; Rapor 5B' : '&#8599; Bab 3');
            return '<article class="dash16-item-card' + (isOut ? ' is-out-of-16' : '') + '" id="dash16-card-' + esc(it.id) + '" data-d16-group="' + esc(it.group) + '" data-d16-target-row="' + esc(rowId) + '" title="Klik kartu untuk menyorot baris ' + esc(it.id) + ' pada tabel rincian di bawah">' +
                '<div>' +
                    '<div class="dash16-icard-top">' +
                        '<div class="dash16-icard-left">' +
                            '<span class="dash16-icard-no">#' + noUrut + '</span>' +
                            '<span class="item-code-pill">' + esc(it.id) + '</span>' +
                            '<span class="dash16-grp-tag ' + esc(it.group) + '">' + grpLbl + '</span>' +
                        '</div>' +
                    '</div>' +
                    '<div class="dash16-icard-title" style="margin-top:5px;">' + esc(it.judul) + '</div>' +
                '</div>' +
                '<div class="dash16-tri-pills">' +
                    '<div class="dash16-tri-pill"><span>Awal</span>' + pBef + '%</div>' +
                    '<div class="dash16-tri-pill real"><span>Real</span>' + pReal + '%</div>' +
                    '<div class="dash16-tri-pill proj"><span>Proyeksi</span>' + pProj + '%</div>' +
                '</div>' +
                '<div class="dash16-dual-wrap">' +
                    '<div class="dash16-dual-row"><span style="width:44px;">Awal</span><div class="dash16-dual-track"><div class="dash16-dual-before" style="width:' + pBef + '%;"></div></div></div>' +
                    '<div class="dash16-dual-row"><span style="width:44px; color:#1d4ed8;">Real</span><div class="dash16-dual-track"><div class="dash16-dual-real" style="width:' + pReal + '%;"></div></div></div>' +
                    '<div class="dash16-dual-row"><span style="width:44px; color:#047857;">Proy</span><div class="dash16-dual-track"><div class="dash16-dual-proj" style="width:' + pProj + '%;"></div></div></div>' +
                '</div>' +
                '<div class="dash16-icard-status">' + esc(it.card_status || it.pct_label || '') + '</div>' +
                (it.updated_at ? '<div style="margin-top:4px; font-size:10px; color:#64748b; font-weight:600;">&#128338; ' + esc(it.updated_at) + '</div>' : '') +
                '<div class="dash16-icard-foot no-print">' +
                    '<span style="color:#64748b;">Klik ke tabel</span>' +
                    '<a class="dash16-icard-jump" href="' + esc(detailHref) + '">' + jumpTxt + '</a>' +
                '</div>' +
            '</article>';
        }).join('');

        const workLogArr = Array.isArray(d16.work_log) ? d16.work_log.slice(0, 10) : [];
        const workLogBody = workLogArr.length
            ? '<div class="table-wrap"><table class="data-table dash16-worklog-table" id="dash16WorkLogTable">' +
                '<thead><tr>' +
                    '<th style="width:4%; text-align:center;">No</th>' +
                    '<th style="width:13%;">Waktu</th>' +
                    '<th style="width:10%; text-align:center;">Lokasi</th>' +
                    '<th style="width:12%;">Item Terkait</th>' +
                    '<th style="width:18%;">Masalah</th>' +
                    '<th style="width:23%;">Yang Dikerjakan</th>' +
                    '<th style="width:20%;">Hasil</th>' +
                '</tr></thead>' +
                '<tbody>' + workLogArr.map((w, idx) =>
                    '<tr>' +
                        '<td style="text-align:center; font-weight:800; color:#0f172a;">' + (idx + 1) + '</td>' +
                        '<td style="white-space:nowrap;"><b>' + esc(w.waktu || '-') + '</b></td>' +
                        '<td style="text-align:center;"><span class="dash16-loc-badge">' + esc(w.lokasi || '-') + '</span></td>' +
                        '<td><b>' + esc(w.items || '-') + '</b></td>' +
                        '<td>' + esc(w.masalah || '-') + '</td>' +
                        '<td>' + esc(w.pekerjaan || '-') + '</td>' +
                        '<td>' + esc(w.hasil || '-') + '</td>' +
                    '</tr>'
                ).join('') + '</tbody>' +
              '</table></div>'
            : '<div style="font-size:12px; color:#64748b;">Belum ada riwayat pekerjaan integrasi SATUSEHAT terbaru.</div>';
        const workLogHtml = wrapCollapsibleSec(
            'sec-worklog',
            '&#128736; Update Pekerjaan Terkini Integrasi SATUSEHAT (10 Terakhir &mdash; Lokal &amp; Online)',
            'Menampilkan ' + workLogArr.length + ' progres integrasi SATUSEHAT terbaru (maks. 10, tanpa item tampilan portal) &bull; Klik + untuk membuka',
            workLogBody,
            'dash16-acc-guard'
        );

        const rows = d16.items.map((it, idx) => {
            const noUrut = Number(it.no || (idx + 1));
            const pBef = Math.max(0, Math.min(100, Number(it.pct_sebelum || 0)));
            const pReal = Math.max(0, Math.min(100, Number(it.pct_real !== undefined ? it.pct_real : (it.pct_sekarang || 0))));
            const pProj = Math.max(0, Math.min(100, Number(it.pct_proyeksi !== undefined ? it.pct_proyeksi : (it.pct_sekarang || 0))));
            const isOut = Boolean(it.out_of_16 || it.group === 'rapor_extra');
            const grpLbl = it.group === 'modul' ? '6 Modul Wajib' : (it.group === 'rapor_extra' ? 'Di Luar 16 SE (Kolom Rapor)' : '10 Resource FHIR');
            const detailHref = 'index.html#' + encodeURIComponent(it.anchor || ('item-' + it.id));
            const jumpTxt = it.group === 'modul' ? '&#8599; Penjelasan Bab 2' : (it.group === 'rapor_extra' ? '&#8599; Tabel Rapor 5B' : '&#8599; Penjelasan Bab 3');
            return '<tr class="dash16-row' + (isOut ? ' is-out-of-16' : '') + '" id="dash16-row-' + esc(it.id) + '" data-d16-group="' + esc(it.group) + '" data-d16-href="' + esc(detailHref) + '" title="Klik baris atau tombol untuk membaca penjelasan lengkap ' + esc(it.id) + ' di Portal Laporan Utama">' +
                '<td class="dash16-no-cell" style="text-align:center; font-weight:800; color:#0f172a;">' + noUrut + '</td>' +
                '<td>' +
                    '<div><span class="item-code-pill">' + esc(it.id) + '</span> <b>' + esc(it.judul) + '</b></div>' +
                    '<div class="dash16-item-meta">' +
                        '<span class="dash16-grp-tag ' + esc(it.group) + '">' + grpLbl + '</span>' +
                        (it.item_dimaksud ? '<span class="dash16-item-spec">' + esc(it.item_dimaksud) + '</span>' : '') +
                    '</div>' +
                    (it.cakupan_terkait ? '<div class="dash16-item-rel">&#128279; ' + esc(it.cakupan_terkait) + '</div>' : '') +
                    '<div style="margin-top:5px;">' +
                        '<a class="dash16-jump-btn no-print" href="' + esc(detailHref) + '">' + jumpTxt + '</a>' +
                    '</div>' +
                '</td>' +
                '<td style="text-align:right; white-space:nowrap;"><b>' + pBef + '%</b></td>' +
                '<td><div class="dash16-dual-wrap">' +
                    '<div class="dash16-dual-row"><span style="width:36px;">Awal</span><div class="dash16-dual-track"><div class="dash16-dual-before" style="width:' + pBef + '%;"></div></div><span style="width:28px; text-align:right; font-weight:700;">' + pBef + '%</span></div>' +
                    '<div class="dash16-dual-row"><span style="width:36px; color:#1d4ed8;">Real</span><div class="dash16-dual-track"><div class="dash16-dual-real" style="width:' + pReal + '%;"></div></div><span style="width:28px; text-align:right; font-weight:700; color:#1d4ed8;">' + pReal + '%</span></div>' +
                    '<div class="dash16-dual-row"><span style="width:36px; color:#047857;">Proy</span><div class="dash16-dual-track"><div class="dash16-dual-proj" style="width:' + pProj + '%;"></div></div><span style="width:28px; text-align:right; font-weight:700; color:#047857;">' + pProj + '%</span></div>' +
                    '<div style="font-size:10.5px; font-weight:700; color:#0f766e;">' + esc(it.pct_label || '') + '</div>' +
                    (it.updated_at ? '<div class="dash16-item-upd" style="margin-top:4px; font-size:10px; color:#64748b; font-weight:600; border-top:1px dashed #e2e8f0; padding-top:3px;">&#128338; Update: ' + esc(it.updated_at) + '</div>' : '') +
                '</div></td>' +
                '<td class="dash16-awam-cell">' + esc(it.alasan_awam || '-') + '</td>' +
                '<td>' + esc(it.penyebab_sebelum) + '</td>' +
                '<td>' + esc(it.progres_sekarang) + '</td>' +
            '</tr>';
        }).join('');

        const cardsSecHtml = wrapCollapsibleSec(
            'sec-cards22',
            '&#128203; Ringkasan Kartu ' + totalItems + ' Item (16 Poin Wajib SE + ' + cntExt + ' Kolom Rapor Tambahan Berbingkai Oranye)',
            'Perbandingan 3 nilai (Awal / Real / Proyeksi) &bull; Klik + untuk membuka kartu',
            '<div class="dash16-cards-legend" style="margin-bottom:8px;">' +
                '<span><i class="dash16-leg-dot bef"></i>Awal (Nov 2026)</span>' +
                '<span><i class="dash16-leg-dot real"></i>Real DB Online (' + esc((d16.updated_at || m.generated_at || '').split(' ').slice(0, 2).join(' ')) + ')</span>' +
                '<span><i class="dash16-leg-dot proj"></i>Proyeksi (Hasil Kerja Saat Ini)</span>' +
                '<span style="color:#c2410c;">&#9633; Frame Oranye = Di Luar 16 Poin SE</span>' +
            '</div>' +
            '<div class="dash16-cards-grid">' + itemCards + '</div>',
            'dash16-acc-cards'
        );

        const tableSecHtml = wrapCollapsibleSec(
            'sec-table16',
            '&#128202; Progres Pekerjaan Seluruh Poin (' + totalItems + ' Item)',
            'Catatan kebijakan + rincian lengkap alasan bahasa awam, penyebab sebelumnya, &amp; progres &bull; Klik + untuk membuka',
            '<div class="dash16-note" style="margin-top:0;">&#8505; ' + esc(d16.note_policy || '') + '</div>' +
            '<div class="table-wrap"><table class="data-table" id="dash16Table">' +
                '<thead><tr><th style="width:3.5%; text-align:center;">No</th><th style="width:21%;">Kode, Nama, &amp; Rincian Item</th><th style="width:5%; text-align:right;">% Awal</th><th style="width:15%;">Progres (Awal / Real / Proy)</th><th style="width:21.5%;">Alasan Belum Bisa Sinkron ke SS (Bahasa Awam)</th><th style="width:16%;">Penyebab &amp; Total Sebelumnya</th><th style="width:18%;">Volume Progres Sekarang &amp; Sisa</th></tr></thead>' +
                '<tbody>' + rows + '</tbody>' +
            '</table></div>',
            'dash16-acc-table'
        );

        $('dashRoot').innerHTML =
            '<section class="dash16-card" id="dashboard-16">' +
                '<div class="dash16-head">' +
                    '<div>' +
                        '<h1 class="dash16-title" style="font-size:18px;">Dashboard Progres SATUSEHAT: 16 Poin Wajib SE + 6 Kolom Rapor Kemenkes (Total ' + totalItems + ' Item)</h1>' +
                        '<div class="dash16-sub">RSJD Provinsi Lampung (Kode <code>' + esc(m.fasyankes_code || '1000266393') + '</code>) &bull; Diperbarui: <b>' + esc(d16.updated_at || m.generated_at || '-') + '</b> &bull; Item berbingkai <b style="color:#c2410c;">ORANYE</b> = di luar 16 Poin SE namun ada di Rapor Kemenkes &bull; <a href="index.html" style="color:#0f766e; font-weight:700;">Portal Laporan Utama</a> &bull; <a href="' + esc(pdfLkUrl) + '" style="color:#0f766e; font-weight:700;" id="dashInlinePdfLink">&#128203; Lembar Kerja Terpadu (On-Demand PDF' + (pdfLkUpd ? ' &bull; ' + esc(pdfLkUpd) : '') + ')</a></div>' +
                    '</div>' +
                    '<div class="dash16-filter-bar no-print">' +
                        '<span id="dashCountBadge" class="hit-badge" style="color:#fff;">' + totalItems + ' / ' + totalItems + ' item</span>' +
                        '<button type="button" class="tab-btn active" data-d16-filter="all">Semua (' + totalItems + ')</button>' +
                        '<button type="button" class="tab-btn" data-d16-filter="modul">' + cntMod + ' Modul (M1&ndash;M6)</button>' +
                        '<button type="button" class="tab-btn" data-d16-filter="resource">' + cntRes + ' Resource SE (R1&ndash;R10)</button>' +
                        (cntExt ? '<button type="button" class="tab-btn tab-orange" data-d16-filter="rapor_extra">' + cntExt + ' Luar 16 SE (Oranye)</button>' : '') +
                    '</div>' +
                '</div>' +
                overallHtml +
                raporStripHtml +
                cardsSecHtml +
                stratHtml +
                workLogHtml +
                tableSecHtml +
            '</section>';

        document.querySelectorAll('.dash16-acc-head[data-acc-toggle]').forEach((head) => {
            const secId = head.getAttribute('data-acc-toggle');
            const secEl = secId ? $(secId) : null;
            if (!secEl) return;
            const toggleFn = () => setAccExpanded(secEl, secEl.classList.contains('is-collapsed'));
            head.addEventListener('click', (ev) => {
                if (ev.target && ev.target.closest && ev.target.closest('a')) return;
                toggleFn();
            });
            head.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    toggleFn();
                }
            });
        });

        document.querySelectorAll('[data-d16-filter]').forEach((btn) => {
            btn.addEventListener('click', () => {
                STATE.groupFilter = btn.getAttribute('data-d16-filter') || 'all';
                document.querySelectorAll('[data-d16-filter]').forEach((b) => b.classList.toggle('active', b === btn));
                applyGroupFilter();
                if (STATE.query.length >= 2) applyLiveSearch(STATE.query);
            });
        });

        document.querySelectorAll('.dash16-item-card[data-d16-target-row]').forEach((card) => {
            card.addEventListener('click', (ev) => {
                if (ev.target && ev.target.closest && ev.target.closest('a')) return;
                const rowId = card.getAttribute('data-d16-target-row');
                const rowEl = rowId ? $(rowId) : null;
                if (rowEl) {
                    scrollToHitTarget(rowEl);
                    rowEl.classList.remove('dash16-row-pulse');
                    void rowEl.offsetWidth;
                    rowEl.classList.add('dash16-row-pulse');
                }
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
