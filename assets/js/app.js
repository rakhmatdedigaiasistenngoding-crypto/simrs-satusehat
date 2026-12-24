(function (global) {
    'use strict';

    const LS_HL_KEY   = 'simrs_satusehat_hl_v1';
    const LS_CMT_KEY  = 'simrs_satusehat_comments_v1';
    const LS_REV_KEY  = 'simrs_satusehat_reviewer_v1';
    const LS_PREF_KEY = 'simrs_satusehat_prefs_v1';

    function loadJsonLs(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            return parsed == null ? fallback : parsed;
        } catch (e) {
            return fallback;
        }
    }
    function saveJsonLs(key, val) {
        try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
    }

    const urlParams = new URLSearchParams(global.location.search);
    const savedPrefs = loadJsonLs(LS_PREF_KEY, {});
    const savedRev = loadJsonLs(LS_REV_KEY, { name: '', unit: '' });
    const paramRevName = (urlParams.get('reviewer') || urlParams.get('user') || '').trim();
    const paramRevUnit = (urlParams.get('unit') || '').trim();

    const STATE = {
        data: null,
        audMode: 'all',
        docTab: 'se',
        sePdfHidden: false,
        novPdfHidden: false,
        sePdfPage: 1,
        temuanFilter: 'all',
        searchQuery: '',
        hits: [],
        activeHitIdx: -1,
        showHl: savedPrefs.showHl !== false,
        showNotes: true,
        showLampiran: savedPrefs.showLampiran !== false,
        stabiloMode: true,
        tocCollapsed: (savedPrefs.tocCollapsed && typeof savedPrefs.tocCollapsed === 'object') ? savedPrefs.tocCollapsed : {},
        tocPanelHidden: savedPrefs.tocPanelHidden === true,
        reviewer: {
            name: String(paramRevName || (savedRev && savedRev.name) || '').trim(),
            unit: String(paramRevUnit || (savedRev && savedRev.unit) || '').trim(),
            locked: false,
            source: 'manual'
        },
        policy: {
            access_mode: 'open',
            require_pin: false,
            has_plain_json: true,
            has_enc_vault: false,
            apps_script_url: ''
        },
        parentAuth: null,
        unlockedPin: '',
        highlighter: null,
        activeChapId: 'chap-1',
        activeSubId: '',
        spyLockUntil: 0,
        spyRafPending: false,
        refScrollTimer: null,
        refReturnStack: [],
        renderedImgKeys: new Set(),
        lb: { fit: true, scale: 1, natW: 0, natH: 0, drag: null }
    };

    const $ = (id) => document.getElementById(id);

    function persistPrefs() {
        saveJsonLs(LS_PREF_KEY, {
            showHl: STATE.showHl,
            showNotes: true,
            showLampiran: STATE.showLampiran,
            tocCollapsed: STATE.tocCollapsed,
            tocPanelHidden: STATE.tocPanelHidden
        });
    }

    function getActiveReviewer() {
        const nm = String(STATE.reviewer.name || '').trim() || 'Peninjau Lokal';
        const un = String(STATE.reviewer.unit || '').trim() || 'RSJD Lampung';
        return {
            name: nm,
            unit: un,
            label: nm + ' (' + un + ')',
            isCustom: Boolean(String(STATE.reviewer.name || '').trim() || String(STATE.reviewer.unit || '').trim())
        };
    }

    function parseRecordAuthor(rec) {
        let nm = rec ? String(rec.participant_name || '').trim() : '';
        let un = rec ? String(rec.participant_unit || '').trim() : '';
        const raw = rec ? String(rec.author_label || '').trim() : '';
        if ((!nm || !un) && raw) {
            const m = raw.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
            if (m) {
                if (!nm) nm = m[1].trim();
                if (!un) un = m[2].trim();
            } else if (!nm) {
                nm = raw;
            }
        }
        if (!nm) nm = 'Peninjau Lokal';
        if (!un) un = 'RSJD Lampung';
        return { name: nm, unit: un, label: nm + ' (' + un + ')' };
    }

    function renderReviewerBadge() {
        const isLocked = Boolean(STATE.reviewer && STATE.reviewer.locked);
        document.body.classList.toggle('rev-is-locked', isLocked);
        const eff = getActiveReviewer();

        const inpNm = $('inpReviewerName');
        const inpUn = $('inpReviewerUnit');
        if (!isLocked) {
            if (inpNm && document.activeElement !== inpNm && inpNm.value !== STATE.reviewer.name) {
                inpNm.value = STATE.reviewer.name;
            }
            if (inpUn && document.activeElement !== inpUn && inpUn.value !== STATE.reviewer.unit) {
                inpUn.value = STATE.reviewer.unit;
            }
        }
        const badge = $('reviewerIdentityBadge');
        if (badge) {
            badge.textContent = (eff.isCustom ? 'Aktif: ' : 'Default: ') + eff.label;
        }
        const lockWrap = $('reviewerLockedWrap');
        const lockBadge = $('reviewerLockedBadge');
        const btnLock = $('btnLockSsGate');
        if (lockWrap) lockWrap.classList.toggle('hidden', !isLocked);
        if (lockBadge) {
            const srcTxt = STATE.reviewer.source === 'parent_portal'
                ? 'Pencatat (Login Portal): '
                : (STATE.policy && STATE.policy.require_pin ? 'Pencatat (Login PIN): ' : 'Pencatat: ');
            lockBadge.innerHTML = '&#128274; ' + esc(srcTxt + eff.label);
        }
        if (btnLock) {
            const showRelock = Boolean(STATE.policy && STATE.policy.require_pin && STATE.reviewer.source !== 'parent_portal');
            btnLock.classList.toggle('hidden', !showRelock);
        }
        document.querySelectorAll('.comment-form-author-lbl').forEach((el) => {
            el.textContent = eff.name + ' \u2022 Unit: ' + eff.unit;
        });
        document.querySelectorAll('.comment-form textarea').forEach((ta) => {
            const sc = ta.getAttribute('data-cmt-scope') || '';
            ta.setAttribute('placeholder', 'Tulis catatan untuk ' + sc + ' (Pembuat: ' + eff.label + ')...');
        });
    }

    function applyToggleBodyClasses() {
        STATE.showNotes = true;
        document.body.classList.toggle('sb-hl-hidden', !STATE.showHl);
        document.body.classList.remove('sb-notes-hidden');
        document.body.classList.toggle('sb-lampiran-hidden', !STATE.showLampiran);
        if ($('chkShowHl')) $('chkShowHl').checked = STATE.showHl;
        if ($('chkShowLampiran')) $('chkShowLampiran').checked = STATE.showLampiran;
        renderReviewerBadge();
    }

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function escCode(s) {
        return esc(s)
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    }

    function fmtNum(n) {
        return Number(n || 0).toLocaleString('id-ID');
    }

    function badgeClassFor(pct, explicitCls) {
        if (explicitCls === 'ok' || pct >= 85) return 'ok';
        if (explicitCls === 'warn' || pct >= 30) return 'warn';
        return 'fail';
    }

    function pctClass(pct) {
        if (pct >= 85) return 'ok';
        if (pct >= 30) return 'warn';
        return 'fail';
    }

    // ---- Offline LocalStorage Adapters for Stabilo & Komentar ----
    function createLocalHighlighterAdapter() {
        return {
            save: (payload) => {
                const list = loadJsonLs(LS_HL_KEY, []);
                const uid = 'SS_HL_' + Date.now() + '_' + Math.floor(Math.random() * 900 + 100);
                const eff = getActiveReviewer();
                const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' });
                const rec = Object.assign({}, payload, {
                    id_highlight: uid,
                    participant_name: eff.name,
                    participant_unit: eff.unit,
                    author_label: eff.label,
                    created_at: stamp
                });
                list.push(rec);
                saveJsonLs(LS_HL_KEY, list);
                return Promise.resolve({
                    status: 'success',
                    id_highlight: uid,
                    note_text: rec.note_text || null,
                    author_label: eff.label,
                    created_at: stamp
                });
            },
            update: (payload) => {
                const list = loadJsonLs(LS_HL_KEY, []);
                const item = list.find((h) => String(h.id_highlight) === String(payload.id_highlight));
                if (item) {
                    if (payload.color !== undefined) item.color = payload.color;
                    if (payload.note_text !== undefined) item.note_text = payload.note_text || null;
                    item.updated_at = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' });
                    saveJsonLs(LS_HL_KEY, list);
                }
                return Promise.resolve({ status: 'success' });
            },
            remove: (hlId) => {
                const next = loadJsonLs(LS_HL_KEY, []).filter((h) => String(h.id_highlight) !== String(hlId));
                saveJsonLs(LS_HL_KEY, next);
                return Promise.resolve({ status: 'success' });
            },
            clear: (mk, scopes) => {
                const scSet = new Set((scopes || []).map(String));
                const next = loadJsonLs(LS_HL_KEY, []).filter((h) => !scSet.has(String(h.scope_code)));
                saveJsonLs(LS_HL_KEY, next);
                return Promise.resolve({ status: 'success' });
            }
        };
    }

    function initInteractiveHighlighter() {
        if (STATE.highlighter && typeof STATE.highlighter.destroy === 'function') {
            STATE.highlighter.destroy();
            STATE.highlighter = null;
        }
        if (typeof global.SimrsPrintHighlighter !== 'function') return;
        const eff = getActiveReviewer();
        const initialHls = loadJsonLs(LS_HL_KEY, []);
        STATE.highlighter = new global.SimrsPrintHighlighter({
            moduleKey: 'simrs_satusehat',
            containerSelector: '#chaptersRoot',
            scopeAttr: 'data-hl-scope',
            sectionAttr: 'data-hl-section',
            cardSelector: '.item-card, .se-clause-card, .subchap-block, .bib-card, .tem-row-card',
            notesSlotAttr: 'data-hl-notes-slot',
            syncUrlParams: false,
            authorName: eff.name,
            authorUnit: eff.unit,
            initialHighlights: initialHls,
            initiallyVisible: STATE.showHl,
            initiallyNotesVisible: true,
            storageAdapter: createLocalHighlighterAdapter(),
            statusBadgeSelector: '#hlStatusBadge',
            toggleModeBtnSelector: '#_unusedBtnStabiloMode',
            toggleShowBtnSelector: '#_unusedBtnShowHl',
            toggleNotesBtnSelector: '#_unusedBtnNotesHl',
            clearAllBtnSelector: '#_unusedBtnClearHl'
        });
        if (STATE.highlighter) {
            STATE.highlighter.stabiloMode = true;
            document.body.classList.add('sb-stabilo-active');
            if (STATE.showHl && typeof STATE.highlighter.setStabiloMode === 'function') {
                STATE.highlighter.setStabiloMode(true);
            }
        }
    }

    function renderCommentSlotEl(slot) {
        const sc = slot.getAttribute('data-comments-scope') || '';
        const all = loadJsonLs(LS_CMT_KEY, []);
        const list = all.filter((c) => String(c.scope_code) === String(sc));
        const isOpenComposer = slot.getAttribute('data-composer-open') === '1';
        const eff = getActiveReviewer();

        let itemsHtml = '';
        list.forEach((c) => {
            const auth = parseRecordAuthor(c);
            itemsHtml += '<div class="comment-item" data-cmt-id="' + esc(c.id) + '" title="Klik komentar untuk melihat detail nama &amp; unit pembuat">' +
                '<div class="comment-meta">' +
                    '<span>' +
                        '<span class="comment-author-pill">&#128100; ' + esc(auth.name) + '</span>' +
                        '<span class="comment-unit-pill">' + esc(auth.unit) + '</span>' +
                        ' &bull; ' + esc(c.created_at || '-') +
                        '<span class="comment-click-hint">(klik untuk detail)</span>' +
                    '</span>' +
                    '<button type="button" class="btn btn-outline btn-sm no-print" data-del-cmt="' + esc(c.id) + '" style="padding:1px 6px; font-size:10.5px;">Hapus</button>' +
                '</div>' +
                '<div class="comment-body">' + esc(c.note_text || '') + '</div>' +
                '<div class="comment-creator-detail">' +
                    '<span><b>Pembuat:</b> ' + esc(auth.name) + '</span>' +
                    '<span><b>Unit / Bagian:</b> ' + esc(auth.unit) + '</span>' +
                    '<span><b>Waktu Catat:</b> ' + esc(c.created_at || '-') + '</span>' +
                    '<span><b>Bagian / Kode:</b> <code>' + esc(sc) + '</code></span>' +
                '</div>' +
            '</div>';
        });

        slot.innerHTML = '<div class="comments-panel">' +
            '<div class="comments-head">' +
                '<span class="comments-title">&#128172; Catatan / Komentar Rapat (' + list.length + ')</span>' +
                '<button type="button" class="btn btn-outline btn-sm no-print btn-toggle-cmt-form" style="padding:2px 8px; font-size:11px;">' + (isOpenComposer ? 'Tutup Form' : '+ Tambah Komentar') + '</button>' +
            '</div>' +
            itemsHtml +
            (isOpenComposer
                ? '<div class="comment-form-wrap no-print">' +
                    '<div class="comment-form-author">&#128100; Pencatat Aktif: <span class="comment-form-author-lbl">' + esc(eff.name + ' \u2022 Unit: ' + eff.unit) + '</span></div>' +
                    '<div class="comment-form">' +
                        '<textarea rows="2" maxlength="2000" data-cmt-scope="' + esc(sc) + '" placeholder="Tulis catatan untuk ' + esc(sc) + ' (Pembuat: ' + esc(eff.label) + ')..."></textarea>' +
                        '<button type="button" class="btn btn-teal btn-sm btn-save-cmt">Simpan</button>' +
                    '</div>' +
                  '</div>'
                : '') +
        '</div>';

        const btnTog = slot.querySelector('.btn-toggle-cmt-form');
        if (btnTog) {
            btnTog.addEventListener('click', (e) => {
                e.stopPropagation();
                slot.setAttribute('data-composer-open', isOpenComposer ? '0' : '1');
                renderCommentSlotEl(slot);
                const ta = slot.querySelector('textarea');
                if (ta) ta.focus();
            });
        }
        const btnSave = slot.querySelector('.btn-save-cmt');
        const ta = slot.querySelector('textarea');
        const saveNewComment = () => {
            if (!ta) return;
            const txt = ta.value.trim();
            if (!txt) { ta.focus(); return; }
            const curAuth = getActiveReviewer();
            const rows = loadJsonLs(LS_CMT_KEY, []);
            rows.push({
                id: 'CMT_' + Date.now() + '_' + Math.floor(Math.random() * 900 + 100),
                scope_code: sc,
                participant_name: curAuth.name,
                participant_unit: curAuth.unit,
                author_label: curAuth.label,
                note_text: txt,
                created_at: new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' })
            });
            saveJsonLs(LS_CMT_KEY, rows);
            slot.setAttribute('data-composer-open', '0');
            renderCommentSlotEl(slot);
        };
        if (btnSave && ta) {
            btnSave.addEventListener('click', saveNewComment);
            ta.addEventListener('keydown', (e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    saveNewComment();
                }
            });
        }
        slot.querySelectorAll('[data-del-cmt]').forEach((db) => {
            db.addEventListener('click', (e) => {
                e.stopPropagation();
                const cid = db.getAttribute('data-del-cmt');
                const next = loadJsonLs(LS_CMT_KEY, []).filter((c) => String(c.id) !== String(cid));
                saveJsonLs(LS_CMT_KEY, next);
                renderCommentSlotEl(slot);
            });
        });
        slot.querySelectorAll('.comment-item').forEach((itemEl) => {
            itemEl.addEventListener('click', (e) => {
                if (e.target && e.target.closest && e.target.closest('button')) return;
                const sel = global.getSelection ? global.getSelection().toString() : '';
                if (sel && sel.trim().length > 0) return;
                itemEl.classList.toggle('is-cmt-open');
            });
        });
    }

    function renderAllCommentSlots() {
        document.querySelectorAll('.comments-slot[data-comments-scope]').forEach(renderCommentSlotEl);
    }

    function commentFooterHtml(scopeCode) {
        return '<div data-hl-notes-slot="' + esc(scopeCode) + '"></div>' +
            '<div class="comments-slot" data-comments-scope="' + esc(scopeCode) + '" data-comments-module="satusehat"></div>';
    }

    // ---- Shared Card & Citation Renderers (DRY / OOP Style) ----
    function renderCitationBarHtml(citations) {
        if (!Array.isArray(citations) || !citations.length) return '';
        const pills = citations.map((c) => {
            const cls = c.doc === 'nov' ? 'cite-pill doc-nov' : 'cite-pill';
            return '<button type="button" class="' + cls + '" data-cite-doc="' + esc(c.doc) + '" data-cite-anchor="' + esc(c.anchor) + '">' +
                '&#128279; ' + esc(c.label) + '</button>';
        }).join('');
        return '<div class="cite-bar"><span class="cite-bar-lbl">Sitasi Dokumen Rujukan (Klik untuk langsung ke isi):</span>' + pills + '</div>';
    }

    function slugifyKey(s) {
        return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    }

    function renderLampBarHtml(lampRefs) {
        if (!Array.isArray(lampRefs) || !lampRefs.length) return '';
        const pills = lampRefs.map((l) =>
            '<button type="button" class="cite-pill doc-lamp" data-lamp-anchor="' + esc(l.anchor) + '">' +
                '&#128206; ' + esc(l.label) + '</button>'
        ).join('');
        return '<div class="cite-bar lamp-bar"><span class="cite-bar-lbl">Bukti Lampiran &amp; Data Live Terkait (Klik untuk ke bukti):</span>' + pills + '</div>';
    }

    function renderBibBarHtml(bibRefs) {
        if (!Array.isArray(bibRefs) || !bibRefs.length) return '';
        const pills = bibRefs.map((b) =>
            '<button type="button" class="cite-pill doc-bib" data-cite-doc="' + esc(b.doc || 'bib') + '" data-cite-anchor="' + esc(b.anchor) + '">' +
                '&#128218; ' + esc(b.label) + '</button>'
        ).join('');
        return '<div class="cite-bar bib-bar"><span class="cite-bar-lbl">Daftar Pustaka &amp; Dasar Aturan Resmi (Klik ke Bab 5C):</span>' + pills + '</div>';
    }

    function codeJumpBtn(kind, anchor, label) {
        if (kind === 'tech') {
            return '<button type="button" class="code-jump-pill tech" data-jump-tech="' + esc(anchor) + '" title="Klik untuk langsung menuju Rincian Teknis Bab 4">&#8599; ' + esc(label) + '</button>';
        }
        if (kind === 'bib') {
            return '<button type="button" class="code-jump-pill" data-cite-doc="bib" data-cite-anchor="' + esc(anchor) + '" title="Klik untuk menuju Pustaka Resmi Bab 5C">&#8599; ' + esc(label) + '</button>';
        }
        const cls = anchor.startsWith('lamp-') ? 'code-jump-pill lamp' : 'code-jump-pill';
        return '<button type="button" class="' + cls + '" data-lamp-anchor="' + esc(anchor) + '" title="Klik untuk langsung ke bagian ' + esc(label) + '">&#8599; ' + esc(label) + '</button>';
    }

    function renderMediaStripHtml(imgKeys) {
        const gallery = (STATE.data && STATE.data.appendices && STATE.data.appendices.media_gallery) || {};
        if (!STATE.renderedImgKeys) STATE.renderedImgKeys = new Set();
        const items = (imgKeys || [])
            .filter((k) => !STATE.renderedImgKeys.has(k))
            .map((k) => Object.assign({ key: k }, gallery[k] || null))
            .filter((x) => x && x.file);
        if (!items.length) return '';
        return '<div class="ss-strip">' + items.map((m) => {
            STATE.renderedImgKeys.add(m.key);
            const audCls = m.aud === 'non_teknis' ? ' aud-nt' : (m.aud === 'teknis' ? ' aud-tk' : '');
            return '<figure class="ss-thumb-card' + audCls + '" data-open-img="' + esc(m.file) + '" data-open-title="' + esc(m.judul) + '" data-open-cap="' + esc(m.ket) + '">' +
                '<img src="' + esc(m.file) + '" alt="' + esc(m.judul) + '" loading="lazy">' +
                '<figcaption class="ss-thumb-cap" data-fig-title="' + esc(m.judul) + '">' + esc(m.judul) + ' <span class="fig-zoom-hint">(Klik perbesar &amp; zoom)</span></figcaption>' +
                '</figure>';
        }).join('') + '</div>';
    }

    function assignFigureNumbers() {
        document.querySelectorAll('#chaptersRoot figure.ss-thumb-card').forEach((fig, idx) => {
            const num = idx + 1;
            const cap = fig.querySelector('figcaption.ss-thumb-cap[data-fig-title]');
            const rawTitle = cap ? (cap.getAttribute('data-fig-title') || '') : '';
            const fullTitle = 'Gambar ' + num + '. ' + rawTitle;
            fig.setAttribute('data-open-title', fullTitle);
            if (cap) {
                cap.innerHTML = '<strong>Gambar ' + num + '.</strong> ' + esc(rawTitle) + ' <span class="fig-zoom-hint">(Klik perbesar &amp; zoom)</span>';
            }
        });
    }

    function buildStructuredPointCardHtml(it) {
        const bCls = badgeClassFor(it.pct, it.badge_cls);
        const sc = String(it.id || '');
        return '<article class="item-card" id="item-' + esc(sc) + '" data-toc-target="item-' + esc(sc) + '" data-toc-chap="chap-' + (sc.startsWith('M') ? '2' : '3') + '" data-hl-scope="' + esc(sc) + '">' +
            '<div class="item-head">' +
                '<div class="item-title-wrap">' +
                    '<span class="item-code-pill">' + esc(sc) + '</span>' +
                    '<span class="item-title" data-hl-scope="' + esc(sc) + '" data-hl-section="judul">' + esc(it.judul) + '</span>' +
                '</div>' +
                '<div class="item-meta-right">' +
                    '<span class="badge badge-' + bCls + '">' + esc(it.status_label) + '</span>' +
                    '<span class="prog-wrap" title="Capaian ' + it.pct + '%">' +
                        '<span class="prog-mini ' + pctClass(it.pct) + '"><span style="width:' + Math.min(100, Math.max(2, it.pct)) + '%;"></span></span>' +
                        '<span class="prog-pct-inline">' + esc(it.pct) + '%</span>' +
                    '</span>' +
                    '<button type="button" class="btn btn-outline btn-sm" data-card-toggle aria-expanded="true">&minus; Sembunyikan</button>' +
                '</div>' +
            '</div>' +
            '<div class="item-body">' +
                renderCitationBarHtml(it.citations) +
                renderLampBarHtml(it.lamp_refs) +
                renderBibBarHtml(it.bib_refs) +
                (it.intisari_html ? '<div class="intisari-box" data-hl-scope="' + esc(sc) + '" data-hl-section="intisari"><div class="intisari-title">&#128161; Intisari / Kesimpulan</div>' + it.intisari_html + '</div>' : '') +
                '<div class="aud-grid">' +
                    '<div class="aud-box nt" data-hl-scope="' + esc(sc) + '" data-hl-section="nonteknis">' +
                        '<div class="aud-box-title"><span>&#128188; Bukti &amp; Penjelasan Non-Teknis (Manajemen)</span></div>' +
                        (it.non_teknis_html || '-') +
                    '</div>' +
                    '<div class="aud-box tk" data-hl-scope="' + esc(sc) + '" data-hl-section="teknis">' +
                        '<div class="aud-box-title"><span>&#9881; Bukti &amp; Penjelasan Teknis (Tim IT)</span><span class="badge badge-ok">Fakta DB &amp; Kode</span></div>' +
                        (it.teknis_html || '-') +
                    '</div>' +
                '</div>' +
                '<div class="point-spec-grid" data-hl-scope="' + esc(sc) + '" data-hl-section="spesifikasi">' +
                    '<div class="spec-cell"><div class="spec-lbl">&#127970; Bagian / Unit &amp; Modul Terkait</div><div class="spec-val">' + escCode(it.bagian_terkait) + '</div></div>' +
                    '<div class="spec-cell"><div class="spec-lbl">&#9888; Dampak (Kemenkes, E-Klaim, Akreditasi)</div><div class="spec-val">' + escCode(it.dampak) + '</div></div>' +
                    '<div class="spec-cell"><div class="spec-lbl">&#128736; Rencana Solusi Garis Besar</div><div class="spec-val">' + (it.solusi_html || escCode(it.solusi_garis_besar)) + '</div></div>' +
                    '<div class="spec-cell"><div class="spec-lbl">&#128197; Tahapan Implementasi &amp; Rujukan Teknis</div><div class="spec-val">' +
                        '<div>' + escCode(it.tahapan) + '</div>' +
                        (it.tech_ref ? '<div style="margin-top:6px;"><button type="button" class="btn btn-teal btn-sm" data-jump-tech="' + esc(it.tech_ref) + '">&#128269; Buka Rincian Teknis (' + esc(it.tech_ref.toUpperCase()) + ') di Bab 4</button></div>' : '') +
                    '</div></div>' +
                '</div>' +
                renderMediaStripHtml((it.img_keys || []).filter((k) => k !== 'ss_plan_satusehat_roadmap_2026' && !k.startsWith('ss_php84_') && !k.startsWith('ss_hygiene_'))) +
                commentFooterHtml(sc) +
            '</div>' +
        '</article>';
    }

    function buildChapterShell(chapId, title, subtitle, innerHtml, defaultCollapsed) {
        return '<section class="chapter-sec' + (defaultCollapsed ? ' is-collapsed' : '') + '" id="' + esc(chapId) + '">' +
            '<div class="chapter-head">' +
                '<div><h2>' + esc(title) + '</h2>' + (subtitle ? '<small>' + esc(subtitle) + '</small>' : '') + '</div>' +
                '<button type="button" class="btn-chap-toggle" data-chap-toggle="' + esc(chapId) + '">' +
                    (defaultCollapsed ? '+ Tampilkan Bab' : '&minus; Sembunyikan Bab') +
                '</button>' +
            '</div>' +
            '<div class="chapter-body">' + innerHtml + '</div>' +
        '</section>';
    }

    // ---- Build Chapters 1..6 (Academic Thesis Report Flow) ----
    function buildChapter1Html(d) {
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
        const citeBtn = (doc, anchor, label) => '<button type="button" class="cite-pill doc-' + esc(doc) + '" data-cite-doc="' + esc(doc) + '" data-cite-anchor="' + esc(anchor) + '">&#128214; ' + esc(label) + '</button>';

        // Sub-bab 1.1: Latar Belakang & Intisari Surat Edaran (murni fokus isi SE, bebas PHP 8.4/bug internal)
        const sub1Html = '<div class="subchap-block" id="chap1-sub-1" data-toc-target="chap1-sub-1" data-toc-chap="chap-1" data-hl-scope="BAB1-1">' +
            '<div class="subchap-head"><span class="subchap-num">1.1</span><h3 data-hl-scope="BAB1-1" data-hl-section="judul">Latar Belakang &amp; Intisari Surat Edaran Dirjen Keslan No. RS.01.04/D/8399/2026</h3></div>' +
            '<p class="subchap-intro" data-hl-scope="BAB1-1" data-hl-section="intro">Kementerian Kesehatan RI menerbitkan Surat Edaran Dirjen Kesehatan Lanjutan Nomor <code>RS.01.04/D/8399/2026</code> pada 4 Desember 2026 tentang <em>Penguatan Penyelenggaraan Rekam Medis Elektronik (RME) Terintegrasi Platform SATUSEHAT serta Kesesuaian Data Pelayanan dan Klaim JKN pada Rumah Sakit</em>. Regulasi ini menegaskan masa peralihan s.d. <b>31 Desember 2026</b> dan pemberlakuan penuh per <b>1 Januari 2027</b> bagi seluruh rumah sakit, termasuk RSJD Provinsi Lampung.</p>' +
            '<div class="intisari-box" data-hl-scope="BAB1-SE-INTISARI" data-hl-section="intisari">' +
                '<div class="intisari-title">&#128161; Intisari Surat Edaran RS.01.04/D/8399/2026 (Fokus Regulasi)</div>' +
                '<span class="sb-hl-yellow">Surat Edaran mewajibkan setiap rumah sakit menyelenggarakan RME yang terisi lengkap tepat waktu (hari pelayanan sama, DPJP maksimal 1x24 jam RJ/IGD &amp; 2x24 jam Ranap), mengintegrasikan penuh 6 modul utama RS dan 10 Resource FHIR SATUSEHAT hingga 100%, serta memastikan 100% kesesuaian data antara RME, SATUSEHAT, dan klaim E-Klaim JKN sebagai syarat pemenuhan mutu dan Akreditasi Paripurna sebelum efektif 1 Januari 2027.</span>' +
            '</div>' +
            '<div class="cite-bar">' +
                '<span class="cite-bar-lbl">Sitasi Langsung ke Teks Surat Edaran &amp; Daftar Pustaka (Bab 5):</span>' +
                citeBtn('se', 'se-hal1-header', 'SE Hal.1 (Judul & Tujuan)') +
                citeBtn('se', 'se-hal6-5', 'SE Hal.6 Angka 5 (Akreditasi Paripurna)') +
                citeBtn('se', 'se-hal6-6', 'SE Hal.6 Angka 6 (Efektif 1 Jan 2027)') +
                citeBtn('bib', 'bib-pmk-24-2022', 'Pustaka: PMK 24/2022 (RME)') +
                citeBtn('bib', 'bib-kmk-1596-2024', 'Pustaka: KMK 1596/2024 (Akreditasi)') +
                '<button type="button" class="cite-pill doc-lamp" data-lamp-anchor="lamp-l1">&#128206; Unduh PDF Resmi (L1)</button>' +
            '</div>' +
            '<div data-hl-notes-slot="BAB1-SE-INTISARI"></div>' +
            commentFooterHtml('BAB1-1') +
        '</div>';

        // Sub-bab 1.2: Rincian Pokok Permintaan dalam Surat Edaran (seluruh kode M1..M6 / R1..R12 klik-lompat!)
        const sub2Html = '<div class="subchap-block" id="chap1-sub-2" data-toc-target="chap1-sub-2" data-toc-chap="chap-1" data-hl-scope="BAB1-2">' +
            '<div class="subchap-head"><span class="subchap-num">1.2</span><h3 data-hl-scope="BAB1-2" data-hl-section="judul">Rincian Pokok Permintaan dalam Surat Edaran</h3></div>' +
            '<div data-hl-scope="BAB1-2" data-hl-section="pokok_se">' +
            '<p class="subchap-intro">Berdasarkan naskah lengkap Surat Edaran pada Bab 5, kewajiban rumah sakit terbagi menjadi empat kelompok ketentuan utama yang menjadi kerangka evaluasi pada Bab 2 (Kelompok 6 Modul) dan Bab 3 (Kelompok 10 Resource FHIR serta kepatuhan pendukung). Seluruh chip kode (<code>M1&ndash;M6</code>, <code>R1&ndash;R12</code>) dapat diklik untuk langsung melompat ke uraiannya:</p>' +
            '<div class="se-demand-list">' +
                '<div class="se-demand-card">' +
                    '<div class="se-demand-title"><span>1. Kelengkapan &amp; Ketepatan Waktu Pengisian RME (Angka 1.a&ndash;1.c)</span>' + citeBtn('se', 'se-hal2-1a', 'SE Hal.2 Angka 1.a–c') + '</div>' +
                    '<div class="se-demand-desc">Setiap kunjungan wajib dicatat secara elektronik pada <b>hari pelayanan yang sama</b>. DPJP diwajibkan melengkapi resume/diagnosis maksimal <code>1x24 jam</code> (Rawat Jalan/IGD) dan <code>2x24 jam</code> (Rawat Inap) sesuai standar diagnosis ICD-10 &amp; tindakan ICD-9-CM (' + codeJumpBtn('lamp', 'item-R11', 'R11') + ', ' + codeJumpBtn('bib', 'bib-pmk-24-2022', 'PMK 24/2022') + ').</div>' +
                '</div>' +
                '<div class="se-demand-card">' +
                    '<div class="se-demand-title"><span>2. Kelompok 6 Poin: 6 Modul Layanan Wajib Terintegrasi (Angka 2.a.1)</span>' + citeBtn('se', 'se-hal2-2a1', 'SE Hal.2 Angka 2.a.1 (6 Modul)') + '</div>' +
                    '<div class="se-demand-desc">SIMRS wajib terintegrasi langsung pada <b>6 modul inti</b>: (1) Pendaftaran &amp; Master Data (' + codeJumpBtn('lamp', 'item-M1', 'M1') + '), (2) Rawat Jalan (' + codeJumpBtn('lamp', 'item-M2', 'M2') + '), (3) Rawat Inap (' + codeJumpBtn('lamp', 'item-M3', 'M3') + '), (4) IGD (' + codeJumpBtn('lamp', 'item-M4', 'M4') + '), (5) Farmasi &amp; E-Resep (' + codeJumpBtn('lamp', 'item-M5', 'M5') + '), serta (6) Penunjang Laboratorium &amp; Radiologi (' + codeJumpBtn('lamp', 'item-M6', 'M6') + ').</div>' +
                '</div>' +
                '<div class="se-demand-card">' +
                    '<div class="se-demand-title"><span>3. Kelompok 10 Poin: 10 Resource FHIR Wajib 100% &amp; SSRME (Angka 2.a.2 &amp; 3.b)</span>' + citeBtn('se', 'se-hal2-2a2', 'SE Hal.2 Angka 2.a.2 (10 Resource)') + '</div>' +
                    '<div class="se-demand-desc">Rumah sakit wajib mengirim minimal <b>10 Resource FHIR</b> hingga <b>100%</b>: ' +
                        codeJumpBtn('lamp', 'item-R1', 'R1 Encounter') + ' ' +
                        codeJumpBtn('lamp', 'item-R2', 'R2 Condition') + ' ' +
                        codeJumpBtn('lamp', 'item-R3', 'R3 Observation') + ' ' +
                        codeJumpBtn('lamp', 'item-R4', 'R4 Procedure') + ' ' +
                        codeJumpBtn('lamp', 'item-R5', 'R5 MedicationRequest') + ' ' +
                        codeJumpBtn('lamp', 'item-R6', 'R6 MedicationDispense') + ' ' +
                        codeJumpBtn('lamp', 'item-R7', 'R7 ServiceRequest') + ' ' +
                        codeJumpBtn('lamp', 'item-R8', 'R8 Specimen') + ' ' +
                        codeJumpBtn('lamp', 'item-R9', 'R9 ImagingStudy') + ' ' +
                        codeJumpBtn('lamp', 'item-R10', 'R10 DiagnosticReport') +
                        ', serta kelengkapan alergi &amp; RME (' + codeJumpBtn('lamp', 'item-R11', 'R11') + ', ' + codeJumpBtn('bib', 'bib-satusehat-playbook', 'Playbook FHIR') + ').</div>' +
                '</div>' +
                '<div class="se-demand-card">' +
                    '<div class="se-demand-title"><span>4. Kesesuaian RME &harr; SATUSEHAT &harr; E-Klaim JKN &amp; Akreditasi (Angka 3.c, 5, &amp; 6)</span>' + citeBtn('se', 'se-hal4-3c', 'SE Hal.4 Angka 3.c (Klaim JKN)') + '</div>' +
                    '<div class="se-demand-desc">Kemenkes mewajibkan sinkronisasi <b>100%</b> antara data RME klinis, payload SATUSEHAT, dan klaim BPJS/E-Klaim JKN serta ekosistem rujukan/SIRS sebagai instrumen evaluasi Akreditasi Paripurna mulai <b>1 Januari 2027</b> (' + codeJumpBtn('lamp', 'item-R12', 'R12') + ', ' + codeJumpBtn('bib', 'bib-pmk-3-2023', 'PMK 3/2023') + ').</div>' +
                '</div>' +
            '</div>' +
            '</div>' +
            commentFooterHtml('BAB1-2') +
        '</div>';

        // Sub-bab 1.3: Gambaran Kondisi & Perkembangan Riil SIMRS Saat Ini (dengan tombol lompat pada SEMUA kode!)
        const rowsInd = [
            { grp: 'A. Kesiapan Master Data &amp; Registrasi Kunjungan (Prasyarat Integrasi)' },
            { no: 1, id: 'chap1-ind-px', name: 'Pasien Unik 2026 Ber-IHS (<code>pasien.ihs_number</code>)', real: fmtNum(px.ber_ihs) + ' / ' + fmtNum(px.total) + ' pasien', pct: fmtPct(px.ber_ihs, px.total), cls: 'warn', tgt: '100% pasien ber-IHS &rarr; ' + codeJumpBtn('lamp', 'item-M1', 'M1') + ' ' + codeJumpBtn('tech', 'tech-t1', 'T1') },
            { no: 2, id: 'chap1-ind-dr', name: 'Dokter Ber-IHS (<code>practitioner_ihs_number</code>)', real: fmtNum(dr.ber_ihs) + ' / ' + fmtNum(dr.total) + ' dokter', pct: fmtPct(dr.ber_ihs, dr.total), cls: 'warn', tgt: '100% DPJP/Dokter Jaga (sisa 15 dokter) &rarr; ' + codeJumpBtn('tech', 'tech-t1', 'Bab 4 T1') },
            { no: 3, id: 'chap1-ind-rg', name: 'Master Ruangan Ber-ID (<code>master_ruangan.ss_id</code>)', real: fmtNum(rg.ber_ihs) + ' / ' + fmtNum(rg.total) + ' ruangan', pct: fmtPct(rg.ber_ihs, rg.total), cls: 'fail', tgt: '100% Lokasi/Poli (sisa 13 ruangan NULL) &rarr; ' + codeJumpBtn('lamp', 'lamp-l2-ruangan', 'L2A') },
            { no: 4, id: 'chap1-ind-ob', name: 'Master Obat KFA (<code>kode_kfa</code>)', real: fmtNum(ob.ber_kfa) + ' / ' + fmtNum(ob.total) + ' item', pct: fmtPct(ob.ber_kfa, ob.total), cls: 'ok', tgt: '100% KFA (sisa ' + fmtNum((ob.total || 0) - (ob.ber_kfa || 0)) + ' item) &rarr; ' + codeJumpBtn('tech', 'tech-t1', 'T1') },
            { no: 5, id: 'chap1-ind-rj', name: 'Encounter Rawat Jalan 2026 (Rapor Nov: 75%)', real: fmtNum(rj.sent) + ' / ' + fmtNum(rj.total) + ' kunj.', pct: fmtPct(rj.sent, rj.total), cls: 'warn', tgt: '100% (' + fmtNum(rj.no_tgl_keluar) + ' belum isi <code>tgl_keluar</code>) &rarr; ' + codeJumpBtn('tech', 'tech-t2', 'T2') },
            { no: 6, id: 'chap1-ind-igd', name: 'Encounter IGD 2026 (Rapor Nov: 2,2%)', real: fmtNum(igd.sent) + ' / ' + fmtNum(igd.total) + ' kunj.', pct: fmtPct(igd.sent, igd.total), cls: 'fail', tgt: '100% Bridge IGD EMER &rarr; ' + codeJumpBtn('lamp', 'item-M4', 'Bab 2 M4') + ' ' + codeJumpBtn('tech', 'tech-t3', 'T3') },
            { no: 7, id: 'chap1-ind-ri', name: 'Encounter Rawat Inap 2026', real: fmtNum(ri.sent) + ' / ' + fmtNum(ri.total) + ' kunj.', pct: fmtPct(ri.sent, ri.total), cls: 'fail', tgt: '100% Bridge Ranap IMP &amp; SLA 2x24j &rarr; ' + codeJumpBtn('lamp', 'item-M3', 'M3') + ' ' + codeJumpBtn('tech', 'tech-t3', 'T3') },
            { grp: 'B. Pemenuhan Kelompok 6 Poin &mdash; 6 Modul Wajib SE (Klik kode M1&ndash;M6 menuju uraian Bab 2)' },
            { no: 8, name: 'Modul 1: Pendaftaran &amp; Master Data ' + codeJumpBtn('lamp', 'item-M1', 'M1'), real: fmtNum(rg.ber_ihs) + '/' + fmtNum(rg.total) + ' ruang, ' + fmtNum(dr.ber_ihs) + '/' + fmtNum(dr.total) + ' dr, ' + fmtNum(rm.tarif_mapped || 0) + '/' + fmtNum(rm.tarif_total || 0) + ' tarif', pct: fmtPct(rm.tarif_mapped || 0, rm.tarif_total || 1), cls: 'fail', tgt: '100% Master Terpeta &rarr; ' + codeJumpBtn('tech', 'tech-t1', 'T1') },
            { no: 9, name: 'Modul 2: Rawat Jalan ' + codeJumpBtn('lamp', 'item-M2', 'M2'), real: fmtNum(rj.sent) + ' Encounter &amp; ' + fmtNum(rm.rj_cond_2026 || 0) + ' Condition', pct: fmtPct(rj.sent, rj.total), cls: 'warn', tgt: '100% Kunjungan + TTV + Diagnosis hari sama &rarr; ' + codeJumpBtn('tech', 'tech-t2', 'T2') },
            { no: 10, name: 'Modul 3: Rawat Inap ' + codeJumpBtn('lamp', 'item-M3', 'M3'), real: '0 Encounter Ranap + SLA diag >48j: 30,5%', pct: '0%', cls: 'fail', tgt: '100% IMP + 47 tarif Ranap + 2x24j &rarr; ' + codeJumpBtn('tech', 'tech-t3', 'T3') },
            { no: 11, name: 'Modul 4: Instalasi Gawat Darurat / IGD ' + codeJumpBtn('lamp', 'item-M4', 'M4'), real: fmtNum(igd.sent) + ' Encounter IGD + 0/94 tarif IGD', pct: fmtPct(igd.sent, igd.total), cls: 'fail', tgt: '100% EMER + Triase + Diagnosa &lt;24j &rarr; ' + codeJumpBtn('tech', 'tech-t3', 'T3') },
            { no: 12, name: 'Modul 5: Farmasi &amp; E-Resep ' + codeJumpBtn('lamp', 'item-M5', 'M5'), real: fmtNum(rm.obat_rj_sent || 0) + ' baris RJ, ' + fmtNum(rm.obat_igd_sent || 0) + ' IGD, 0 RI', pct: 'Parsial RJ', cls: 'warn', tgt: '100% RJ/IGD/RI + 6 Fase E-Resep &rarr; ' + codeJumpBtn('tech', 'tech-t4', 'T4') },
            { no: 13, name: 'Modul 6: Penunjang Lab &amp; Radiologi ' + codeJumpBtn('lamp', 'item-M6', 'M6'), real: 'Lab spec ' + fmtNum(rm.lab_spec_sent || 0) + ' (46/53 kosong), Rad 0/' + fmtNum(rm.rad_2026_orders || 0) + ' order', pct: fmtPct(rm.lab_spec_sent || 0, rm.lab_srv_sent || 1), cls: 'fail', tgt: '100% Lab (46 LOINC) &amp; Rad (48 LOINC) &rarr; ' + codeJumpBtn('tech', 'tech-t5', 'T5') },
            { grp: 'C. Pemenuhan Kelompok 10 Poin &mdash; 10 Resource FHIR + Alergi &amp; E-Klaim (Klik kode R1&ndash;R12 menuju Bab 3)' },
            { no: 14, name: 'Resource 1: <code>Encounter</code> ' + codeJumpBtn('lamp', 'item-R1', 'R1'), real: 'RJ ' + fmtNum(rj.sent) + ', IGD ' + fmtNum(igd.sent) + ', RI 0 (Nov: 6.238)', pct: 'Baseline 75%', cls: 'warn', tgt: '100% semua unit tanpa gagal <code>tgl_keluar</code> &rarr; ' + codeJumpBtn('tech', 'tech-t2', 'T2') + ' ' + codeJumpBtn('tech', 'tech-t3', 'T3') },
            { no: 15, name: 'Resource 2: <code>Condition</code> Diagnosis ICD-10 ' + codeJumpBtn('lamp', 'item-R2', 'R2'), real: fmtNum(rm.rj_cond_2026 || 0) + ' baris RJ (Nov: 1.019) vs ' + fmtNum(rm.diag_reg_2026 || 0) + ' diag reg', pct: fmtPct(rm.rj_cond_2026 || 0, rm.diag_reg_2026 || 1), cls: 'warn', tgt: '100% RJ/IGD/RI + tutup crash &rarr; ' + codeJumpBtn('tech', 'tech-t3', 'T3') },
            { no: 16, name: 'Resource 3: <code>Observation</code> TTV &amp; Lab ' + codeJumpBtn('lamp', 'item-R3', 'R3'), real: fmtNum(rm.rj_ttv_2026 || 0) + ' TTV RJ, ' + fmtNum(rm.lab_obs_sent || 0) + ' Obs Lab', pct: fmtPct(rm.rj_ttv_2026 || 0, rj.total || 1), cls: 'warn', tgt: '100% TTV RJ/IGD/RI + Obs hasil Lab &rarr; ' + codeJumpBtn('tech', 'tech-t5', 'T5') },
            { no: 17, name: 'Resource 4: <code>Procedure</code> Tindakan ICD-9 ' + codeJumpBtn('lamp', 'item-R4', 'R4'), real: 'RJ ' + fmtNum(rm.tind_rj_sent || 0) + ', IGD ' + fmtNum(rm.tind_igd_sent || 0) + ', RI 0 (Nov: 0 Kosong)', pct: '0% (Nov)', cls: 'fail', tgt: '100% tindakan RJ/IGD/RI + hotfix <code>L591</code> &rarr; ' + codeJumpBtn('tech', 'tech-t2', 'T2') },
            { no: 18, name: 'Resource 5 &amp; 6: <code>Medication</code> &amp; <code>MedicationDispense</code> ' + codeJumpBtn('lamp', 'item-R5', 'R5') + ' ' + codeJumpBtn('lamp', 'item-R6', 'R6'), real: fmtNum(rm.obat_rj_sent || 0) + ' baris RJ vs ' + fmtNum(rm.resep_rj_2026 || 0) + ' resep RJ 2026', pct: 'Parsial RJ', cls: 'warn', tgt: '100% Resep + Penebusan lintas unit &rarr; ' + codeJumpBtn('tech', 'tech-t4', 'T4') },
            { no: 19, name: 'Resource 7&ndash;9: <code>ServiceRequest</code>, <code>Specimen</code>, <code>DiagnosticReport</code> ' + codeJumpBtn('lamp', 'item-R7', 'R7') + ' ' + codeJumpBtn('lamp', 'item-R8', 'R8') + ' ' + codeJumpBtn('lamp', 'item-R10', 'R10'), real: 'Srv ' + fmtNum(rm.lab_srv_sent || 0) + ', Spec ' + fmtNum(rm.lab_spec_sent || 0) + ', DRpt ' + fmtNum(rm.lab_diag_sent || 0) + ', Rad 0', pct: '0% Spec/DRpt (Nov)', cls: 'fail', tgt: '100% rantai Lab &amp; Rad &rarr; ' + codeJumpBtn('tech', 'tech-t5', 'T5') },
            { no: 20, name: 'Resource 10: <code>AllergyIntolerance</code> ' + codeJumpBtn('lamp', 'item-R11', 'R11'), real: fmtNum(rm.alergi_sent || 0) + ' terkirim / ' + fmtNum(rm.alergi_total || 0) + ' tercatat (Nov: 0)', pct: '0%', cls: 'fail', tgt: '100% alergi terintegrasi &rarr; ' + codeJumpBtn('tech', 'tech-t3', 'T3') },
            { no: 21, name: 'Pendukung SE: <code>ImagingStudy</code> Radiologi DICOM ' + codeJumpBtn('lamp', 'item-R9', 'R9'), real: fmtNum(rm.rad_rj_sent || 0) + ' sent / ' + fmtNum(rm.rad_2026_orders || 0) + ' order (Nov: 0)', pct: '0%', cls: 'fail', tgt: '100% Order Rad + PACS/DICOM &rarr; ' + codeJumpBtn('tech', 'tech-t5', 'T5') },
            { no: 22, name: 'Kepatuhan RME &harr; E-Klaim JKN &amp; Akreditasi ' + codeJumpBtn('lamp', 'item-R11', 'R11') + ' ' + codeJumpBtn('lamp', 'item-R12', 'R12'), real: 'Encounter JKN RJ 30,6%; <code>vclaim_sep</code> lokal ' + fmtNum(rm.sep_local_count || 0) + ' baris', pct: '30,6% RJ', cls: 'fail', tgt: '100% E-Klaim JKN + Track 2 PHP 8.4 &rarr; ' + codeJumpBtn('tech', 'tech-t6', 'T6') + ' ' + codeJumpBtn('tech', 'tech-t7', 'T7') }
        ];

        const indTableBody = rowsInd.map((row) => {
            if (row.grp) {
                return '<tr class="tbl-group-row"><td colspan="5">' + row.grp + '</td></tr>';
            }
            return '<tr' + (row.id ? ' id="' + esc(row.id) + '"' : '') + '>' +
                '<td style="text-align:center; font-weight:700;">' + row.no + '</td>' +
                '<td>' + row.name + '</td>' +
                '<td>' + row.real + '</td>' +
                '<td><span class="badge badge-' + row.cls + '">' + esc(row.pct) + '</span></td>' +
                '<td>' + row.tgt + '</td>' +
            '</tr>';
        }).join('');

        const prgTargetMap = {
            'PRG-01': { links: codeJumpBtn('lamp', 'chap-2', 'Bab 2') + ' ' + codeJumpBtn('lamp', 'chap-3', 'Bab 3') + ' ' + codeJumpBtn('tech', 'tech-t1', 'T1–T6'), desc: 'Jalur kritis SATUSEHAT 100% pra-31 Des 2026' },
            'PRG-02': { links: codeJumpBtn('lamp', 'item-R12', 'R12') + ' ' + codeJumpBtn('tech', 'tech-t7', 'Bab 4 T7'), desc: 'Pemetaan 4.261 file PHP >= 8.4 (eksekusi Track 2)' },
            'PRG-03': { links: codeJumpBtn('tech', 'tech-t7', 'T7') + ' ' + codeJumpBtn('lamp', 'lamp-l6-tem-48', 'L6 #48–#49'), desc: 'Kebersihan cangkang/.bak, 131 view DB, 61 raw MySQLi' },
            'PRG-04': { links: codeJumpBtn('lamp', 'item-M5', 'M5') + ' ' + codeJumpBtn('lamp', 'item-R6', 'R6') + ' ' + codeJumpBtn('lamp', 'lamp-l6-tem-31', 'L6 #31–#37'), desc: 'Audit hulu–hilir E-Resep &amp; plan perbaikan 6 fase' },
            'PRG-07': { links: codeJumpBtn('lamp', 'lamp-l5', 'L5 KRS & ADR'), desc: 'Konsolidasi kebijakan RS &amp; 8 kategori pemutihan data' }
        };

        const prgSummaryRows = prgs.map((p, idx) => {
            const kd = String(p.kode_progres || '');
            const pCls = pctClass(p.persentase);
            const mapInfo = prgTargetMap[kd] || { links: codeJumpBtn('lamp', 'chap-2', 'Bab 2–4'), desc: '-' };
            return '<tr id="prg-sum-' + esc(kd) + '">' +
                '<td style="text-align:center; font-weight:700;">' + (idx + 1) + '</td>' +
                '<td>' + codeJumpBtn('lamp', 'lamp-l5-prg-' + kd, kd) + '</td>' +
                '<td><b>' + esc(p.judul_progres) + '</b><div style="font-size:11.5px; color:#475569; margin-top:2px;">' + mapInfo.desc + '</div></td>' +
                '<td><span class="badge badge-' + pCls + '">' + esc(p.persentase) + '% &bull; ' + esc(p.status_progres) + '</span></td>' +
                '<td><button type="button" class="cite-pill doc-lamp" data-lamp-anchor="lamp-l5-prg-' + esc(kd) + '">&#128206; Detail di L5</button> ' + mapInfo.links + '</td>' +
            '</tr>';
        }).join('');

        const sub3Html = '<div class="subchap-block" id="chap1-indikator" data-toc-target="chap1-indikator" data-toc-chap="chap-1" data-hl-scope="BAB1-3">' +
            '<div class="subchap-head"><span class="subchap-num">1.3</span><h3 data-hl-scope="BAB1-3" data-hl-section="judul">Gambaran Kondisi &amp; Perkembangan Riil SIMRS Saat Ini (Baseline 75% vs Target 100%)</h3></div>' +
            '<div data-hl-scope="BAB1-3" data-hl-section="indikator_riil">' +
            '<p class="subchap-intro">Berdasarkan rapor resmi Kemenkes per November 2026 (Bab 5B), RSJD Provinsi Lampung (<code>1000266393</code>) tercatat mencapai <b>75%</b> namun masih memiliki kekosongan pada 4 resource utama (<code>Procedure</code>, <code>Specimen</code>, <code>DiagnosticReport</code>, dan <code>AllergyIntolerance</code>) serta celah di IGD/Ranap/Radiologi. Tabel bernomor di bawah merangkum kondisi empiris terkini dari database lokal (<code>0 PII</code>) beserta tombol kode klik-lompat menuju rincian masing-masing modul/resource:</p>' +
            '<div class="db-sync-strip">' +
                '<span>&#128338; <b>Snapshot Portal Terakhir:</b> <code>' + esc(m.generated_at || '-') + '</code></span>' +
                '<span>&#128197; <b>Data Kunjungan Terakhir DB Lokal (<code>pasien_registrasi</code>):</b> <code>' + esc(rm.latest_reg_at || '-') + '</code></span>' +
                '<span>&#128274; <b>Privasi:</b> <code>0 PII (Agregat Statistik)</code></span>' +
            '</div>' +
            '<div class="table-wrap" style="margin-bottom:14px;"><table class="data-table"><thead><tr><th style="width:42px;">No</th><th>Indikator Kepatuhan &amp; Poin Permintaan SE</th><th>Angka Riil DB Lokal &amp; Rapor (0 PII)</th><th>Capaian Saat Ini</th><th>Keterangan Target Riil 100% &amp; Rujukan</th></tr></thead><tbody>' + indTableBody + '</tbody></table></div>' +
            '<h4 style="margin:14px 0 6px; font-size:13.5px; color:#0f766e;">Ringkasan Status 5 Alur Kerja Progres SATUSEHAT (Tersaring Khusus Scope SATUSEHAT)</h4>' +
            '<p class="subchap-intro" style="margin-bottom:8px;">Catatan struktural: Rincian teknis 5 jalur pekerjaan (<code>PRG-01</code>, <code>PRG-02</code>, <code>PRG-03</code>, <code>PRG-04</code>, <code>PRG-07</code>) bersinggungan langsung dengan evaluasi modul di Bab 2&ndash;4 sehingga disajikan ringkas di sini agar tidak berulang, sementara uraian lengkap Non-Teknis &amp; Teknis ditempatkan di <b>Lampiran L5</b>. Alat eksternal seperti Web Portal dan modul MPP v2.1 di luar lingkup kesiapan SATUSEHAT tidak dimasukkan ke daftar skor.</p>' +
            '<div class="table-wrap"><table class="data-table"><thead><tr><th style="width:42px;">No</th><th>Kode</th><th>Judul Jalur Pekerjaan &amp; Cakupan</th><th>Progres Saat Ini</th><th>Rincian Lengkap &amp; Bab Terkait</th></tr></thead><tbody>' + prgSummaryRows + '</tbody></table></div>' +
            '</div>' +
            renderMediaStripHtml(['ss_satusehat_manajemen_gap_nov2026']) +
            commentFooterHtml('BAB1-3') +
        '</div>';

        return '<div class="chap-intro"><b>Pengantar Bab 1:</b> Bab pendahuluan ini menyajikan dasar regulasi dari Kementerian Kesehatan (Sub-bab 1.1), pemetaan poin kewajiban yang diminta dalam Surat Edaran sebagai jembatan menuju Bab 2 dan Bab 3 (Sub-bab 1.2), serta potret kondisi riil SIMRS Jasmine berdasarkan penarikan data terbaru (Sub-bab 1.3).</div>' +
            sub1Html + sub2Html + sub3Html;
    }

    function buildChapter4TechHtml(d) {
        const intro4 = '<div class="chap-intro"><b>Pengantar Bab 4:</b> Setelah membedah masalah pada 6 Modul Wajib (Bab 2) dan 10 Resource FHIR beserta kepatuhan pendukung (Bab 3), bab ini merinci langkah teknis implementasi per gelombang (<code>Gelombang S1</code> s.d. <code>S4B</code>) untuk Track 1 pra-31 Desember 2026, E-Resep 6 Fase (<code>T4</code>), serta pemetaan utuh migrasi runtime <code>PHP >= 8.4</code> pada <code>Quick-Fix #48 + Fase 0&ndash;5</code> (<code>T7 / Track 2</code>). <b>Secara bawaan seluruh rincian kartu dan tiap fasenya dalam posisi terlipat (<em>minimized</em>)</b>; klik <code>+ Tampilkan</code> untuk membuka kartu gelombang dan pilih fase yang ingin diperiksa.</div>';
        return intro4 + (d.technical_specs || []).map((t) => {
            const sc = String(t.kode || t.id);
            const phases = Array.isArray(t.phases) ? t.phases : [];
            const phasesHtml = phases.length
                ? '<div class="phase-toolbar">' +
                        '<div>&#128295; <b>Rincian Bertahap (' + phases.length + ' Fase) &mdash; Default Terlipat</b></div>' +
                        '<button type="button" class="btn btn-outline btn-sm" data-phases-toggle="0">+ Buka Semua Fase (' + phases.length + ')</button>' +
                    '</div>' +
                    (t.summary_html ? '<div class="phase-intro-note" data-hl-scope="' + esc(sc) + '" data-hl-section="summary">' + t.summary_html + '</div>' : '') +
                    '<div class="phase-list">' + phases.map((ph) =>
                        '<div class="phase-acc is-collapsed" id="' + esc(ph.id) + '" data-toc-target="' + esc(t.id) + '" data-toc-chap="chap-4" data-hl-scope="' + esc(sc) + '" data-hl-section="' + esc(ph.id) + '">' +
                            '<div class="phase-head">' +
                                '<div class="phase-title-wrap">' +
                                    '<span class="phase-kode-pill">' + esc(ph.kode) + '</span>' +
                                    '<span class="phase-title">' + (ph.judul_html || escCode(ph.judul)) + '</span>' +
                                '</div>' +
                                '<button type="button" class="btn btn-outline btn-sm" data-phase-toggle aria-expanded="false">+ Tampilkan Fase</button>' +
                            '</div>' +
                            '<div class="phase-body">' +
                                '<div class="phase-meta-row"><b>Target File / Modul:</b> ' + (ph.target_html || '-') + '</div>' +
                                '<div>' + (ph.langkah_html || '-') + '</div>' +
                                '<div class="phase-mitigasi-row"><b>Risiko &amp; Mitigasi:</b> ' + (ph.mitigasi_html || '-') + '</div>' +
                            '</div>' +
                        '</div>'
                    ).join('') + '</div>'
                : '<div class="aud-box-title">&#128295; Spesifikasi Detail Implementasi Kode</div>' + t.rincian_html;

            return '<article class="item-card card-collapsed" id="' + esc(t.id) + '" data-toc-target="' + esc(t.id) + '" data-toc-chap="chap-4" data-hl-scope="' + esc(sc) + '">' +
                '<div class="item-head">' +
                    '<div class="item-title-wrap"><span class="item-code-pill">' + esc(t.kode) + '</span><span class="item-title" data-hl-scope="' + esc(sc) + '" data-hl-section="judul">' + escCode(t.judul) + '</span></div>' +
                    '<div class="item-meta-right">' +
                        '<span class="badge badge-info">' + esc(t.wave) + (phases.length ? ' &bull; ' + phases.length + ' Fase' : '') + '</span>' +
                        '<button type="button" class="btn btn-outline btn-sm" data-card-toggle aria-expanded="false">+ Tampilkan</button>' +
                    '</div>' +
                '</div>' +
                '<div class="item-body">' +
                    renderLampBarHtml(t.lamp_refs) +
                    renderBibBarHtml(t.bib_refs) +
                    '<div class="spec-cell" data-hl-scope="' + esc(sc) + '" data-hl-section="files" style="margin-bottom:8px;"><div class="spec-lbl">&#128194; File Controller, View, Library, &amp; Tabel Target</div><div class="spec-val">' + t.files_html + '</div></div>' +
                    '<div class="aud-box tk"' + (phases.length ? '' : (' data-hl-scope="' + esc(sc) + '" data-hl-section="teknis"')) + ' style="margin-bottom:8px;">' + phasesHtml + '</div>' +
                    '<div class="spec-cell" data-hl-scope="' + esc(sc) + '" data-hl-section="verif" style="background:#f0fdf4; border-color:#86efac;"><div class="spec-lbl" style="color:#166534;">&#10004; Kriteria Verifikasi Deterministik (Zero-Trust QA)</div><div class="spec-val">' + t.verif_html + '</div></div>' +
                    commentFooterHtml(sc) +
                '</div>' +
            '</article>';
        }).join('') + renderMediaStripHtml(['ss_plan_satusehat_roadmap_2026']);
    }

    function buildChapter5DocsHtml(d) {
        const ref = d.reference_docs || {};
        const seUrl = String(ref.pdf_se_url || 'assets/docs/SuratEdaranDJKeslan-20261204.pdf');
        const novUrl = String(ref.pdf_nov_url || 'assets/docs/data_satusehat_nov_2026.pdf');
        const bibList = Array.isArray(ref.bibliography) ? ref.bibliography : [];
        if (STATE.docTab !== 'nov' && STATE.docTab !== 'bib') STATE.docTab = 'se';

        const seClausesHtml = (ref.se_8399 || []).map((cl) => {
            const subs = Array.isArray(cl.sub_points)
                ? cl.sub_points.map((sp) => '<div class="se-sub-pill" id="' + esc(sp.id) + '"><b>' + esc(sp.kode) + ':</b> ' + esc(sp.teks) + '</div>').join('')
                : '';
            return '<div class="se-clause-card" id="' + esc(cl.id) + '" data-hl-scope="SE-8399" data-hl-section="' + esc(cl.id) + '">' +
                '<div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:4px;">' +
                    '<strong style="color:#0369a1;">' + esc(cl.judul) + '</strong>' +
                    '<span class="badge badge-info">' + esc(cl.hal) + ' &bull; ' + esc(cl.pasal) + '</span>' +
                '</div>' +
                '<p style="margin:4px 0;">' + esc(cl.isi) + '</p>' +
                subs +
            '</div>';
        }).join('');

        const pageBtns = [1, 2, 3, 4, 5, 6].map((pg) =>
            '<button type="button" class="pdf-pg-btn' + (pg === STATE.sePdfPage ? ' active' : '') + '" data-pdf-page="' + pg + '">Hal ' + pg + '</button>'
        ).join('');

        const seHtml = '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">' +
            '<div><b>5A. Surat Edaran Dirjen Keslan Kemenkes RI No. RS.01.04/D/8399/2026</b> (4 Des 2026 &bull; Hal. 1&ndash;6 Utuh)</div>' +
            '<div style="display:flex; gap:6px; flex-wrap:wrap;">' +
                '<button type="button" class="btn btn-outline btn-sm" id="btnToggleSePdf">' + (STATE.sePdfHidden ? '+ Tampilkan Pratinjau PDF Asli' : '&minus; Sembunyikan Pratinjau PDF') + '</button>' +
                '<button type="button" class="btn btn-outline btn-sm" data-open-pdf="' + esc(seUrl) + '#page=' + STATE.sePdfPage + '&view=FitH&navpanes=0" data-open-pdf-title="PDF Resmi: Surat Edaran RS.01.04/D/8399/2026">&#128269; Perbesar PDF</button>' +
                '<a href="' + esc(seUrl) + '" target="_blank" rel="noopener" class="btn btn-teal btn-sm">&#128196; Buka Tab / Unduh PDF</a>' +
            '</div>' +
        '</div>' +
        '<div id="seDocSplit" class="pdf-doc-split' + (STATE.sePdfHidden ? ' pdf-hidden' : '') + '">' +
            '<div class="pdf-doc-text">' + seClausesHtml + '</div>' +
            '<div class="pdf-viewer-panel">' +
                '<div class="pdf-viewer-bar">' +
                    '<span><strong>Dokumen PDF Asli</strong> <span id="sePdfCurPageLbl" style="color:#fde047;">(Hal. ' + STATE.sePdfPage + ')</span></span>' +
                    '<div class="pdf-page-pills">' + pageBtns + '</div>' +
                '</div>' +
                '<iframe id="pdfViewerSe" class="pdf-embed-frame" data-base-url="' + esc(seUrl) + '" src="' + esc(seUrl) + '#page=' + STATE.sePdfPage + '&view=FitH&navpanes=0" title="PDF Resmi Surat Edaran RS.01.04/D/8399/2026"></iframe>' +
            '</div>' +
        '</div>';

        const cellZero = (v, idAttr, extraCls) => {
            const empty = !v || String(v).trim() === '' || String(v).trim() === '0';
            const cls = [empty ? 'cell-zero' : '', extraCls || ''].filter(Boolean).join(' ');
            return '<td' + (idAttr ? ' id="' + esc(idAttr) + '"' : '') + (cls ? ' class="' + cls + '"' : '') + '>' + (empty ? '0 / Kosong' : esc(v)) + '</td>';
        };
        const rowsHtml = (ref.nov_2026_rows || []).map((r, i) => {
            const isRsj = Boolean(r.is_rsj || r.kode === '1000266393');
            return '<tr' + (isRsj ? ' id="nov-row-1000266393" class="row-rsj-highlight"' : '') + '>' +
                '<td>' + (i + 1) + '</td>' +
                '<td><code>' + esc(r.kode) + '</code></td>' +
                '<td>' + esc(r.rs) + (isRsj ? ' <span class="badge badge-warn">RSJD KITA</span>' : '') + '</td>' +
                '<td>' + esc(r.bln) + '</td>' +
                '<td><b>' + esc(r.pct) + '</b></td>' +
                '<td' + (isRsj ? ' id="nov-rsj-kunj"' : '') + '>' + esc(r.kunj || '0') + '</td>' +
                '<td' + (isRsj ? ' id="nov-rsj-diag"' : '') + '>' + esc(r.diag || '0') + '</td>' +
                '<td' + (isRsj ? ' id="nov-rsj-obs"' : '') + '>' + esc(r.obs || '0') + '</td>' +
                cellZero(r.tind, isRsj ? 'nov-rsj-tindakan' : '') +
                cellZero(r.diet, isRsj ? 'nov-rsj-diet' : '', 'col-out-16') +
                '<td' + (isRsj ? ' id="nov-rsj-resep"' : '') + '>' + esc(r.resep || '0') + '</td>' +
                '<td' + (isRsj ? ' id="nov-rsj-tebus"' : '') + '>' + esc(r.tebus || '0') + '</td>' +
                '<td' + (isRsj ? ' id="nov-rsj-srv"' : '') + '>' + esc(r.srv || '0') + '</td>' +
                cellZero(r.spec, isRsj ? 'nov-rsj-specimen' : '') +
                cellZero(r.drpt, isRsj ? 'nov-rsj-drpt' : '') +
                cellZero(r.alergi, isRsj ? 'nov-rsj-alergi' : '', 'col-out-16') +
                '<td class="col-out-16"' + (isRsj ? ' id="nov-rsj-impresi"' : '') + '>' + esc(r.impresi || '0') + '</td>' +
                cellZero(r.rad, isRsj ? 'nov-rsj-rad' : '') +
                cellZero(r.imun, isRsj ? 'nov-rsj-imun' : '', 'col-out-16') +
                cellZero(r.ep, isRsj ? 'nov-rsj-ep' : '', 'col-out-16') +
                cellZero(r.gizi, isRsj ? 'nov-rsj-gizi' : '', 'col-out-16') +
            '</tr>';
        }).join('');

        const novHtml = '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">' +
            '<div><b>5B. Rekap Data SATUSEHAT per November 2026 &mdash; 22 RS Provinsi Lampung</b> (Baris kuning = RSJD Lampung <code>1000266393</code>)</div>' +
            '<div style="display:flex; gap:6px; flex-wrap:wrap;">' +
                '<button type="button" class="btn btn-outline btn-sm" id="btnToggleNovPdf">' + (STATE.novPdfHidden ? '+ Tampilkan Pratinjau PDF Asli' : '&minus; Sembunyikan Pratinjau PDF') + '</button>' +
                '<button type="button" class="btn btn-outline btn-sm" data-open-pdf="' + esc(novUrl) + '#page=1&view=FitH&navpanes=0" data-open-pdf-title="PDF Resmi: Data SATUSEHAT per Nov 2026 (22 RS Lampung)">&#128269; Perbesar PDF</button>' +
                '<a href="' + esc(novUrl) + '" target="_blank" rel="noopener" class="btn btn-teal btn-sm">&#128202; Buka Tab / Unduh PDF</a>' +
            '</div>' +
        '</div>' +
        '<div style="margin-bottom:8px; padding:6px 10px; border-radius:8px; border:2px solid #ea580c; background:#fff7ed; color:#9a3412; font-size:12px;">' +
            '&#128310; <b>Keterangan Kolom Berbingkai Oranye (6 Kolom):</b> <b>Diet</b>, <b>Alergi</b>, <b>Impresi</b>, <b>Imunisasi</b>, <b>Episode</b>, dan <b>Gizi</b> berada <b>di luar 16 Poin Wajib SE 8399/2026</b> (6 Modul + 10 Resource), namun tetap ditampilkan lengkap di Rapor Kemenkes (16 kolom). Lihat pemetaan &amp; strategi tercepat 100% di <a href="dashboard.html#strategi100" style="color:#c2410c; font-weight:800;">Dashboard Progres SATUSEHAT</a>.' +
        '</div>' +
        '<div id="novPdfWrap"' + (STATE.novPdfHidden ? ' class="hidden"' : '') + '><iframe id="pdfViewerNov" class="pdf-embed-frame pdf-nov-frame" src="' + esc(novUrl) + '#page=1&view=FitH&navpanes=0" title="PDF Resmi Data SATUSEHAT per Nov 2026"></iframe></div>' +
        '<div class="table-wrap" data-hl-scope="NOV-2026" data-hl-section="tabel_22rs"><table class="data-table"><thead><tr>' +
            '<th>No</th><th>Kode</th><th>Nama Fasyankes</th><th>Bulan Terakhir</th><th>Capaian</th>' +
            '<th>Kunjungan</th><th>Diagnosis</th><th>Observasi</th><th>Tindakan</th><th class="col-out-16" title="Di luar 16 Poin Wajib SE 8399/2026">Diet*</th>' +
            '<th>Resep</th><th>Penebusan</th><th>ServiceReq</th><th>Specimen</th><th>DiagReport</th>' +
            '<th class="col-out-16" title="Di luar 16 Poin Wajib SE 8399/2026">Alergi*</th><th class="col-out-16" title="Di luar 16 Poin Wajib SE 8399/2026">Impresi*</th><th>Radiologi</th><th class="col-out-16" title="Di luar 16 Poin Wajib SE 8399/2026">Imunisasi*</th><th class="col-out-16" title="Di luar 16 Poin Wajib SE 8399/2026">Episode*</th><th class="col-out-16" title="Di luar 16 Poin Wajib SE 8399/2026">Gizi*</th>' +
        '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' +
        '<div data-hl-notes-slot="NOV-2026"></div>' +
        commentFooterHtml('BAB5-NOV');

        const bibCardsHtml = bibList.map((b) => {
            const isMissing = b.kategori === 'missing';
            const pdfUrl = String(b.pdf_url || '');
            const pdfAlt = String(b.pdf_url_alt || '');
            const hasAnyPdf = Boolean(pdfUrl || pdfAlt);
            const stCls = hasAnyPdf ? 'ok' : (isMissing ? 'fail' : 'info');
            const jInt = b.jump_internal;
            return '<div class="bib-card' + (isMissing ? ' is-missing' : '') + '" id="' + esc(b.id) + '" data-bib-cat="' + esc(b.kategori) + '" data-hl-scope="BIB" data-hl-section="' + esc(b.id) + '">' +
                '<div class="bib-card-head">' +
                    '<div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">' +
                        '<span class="bib-kode-pill">' + esc(b.kode) + '</span>' +
                        '<strong style="font-size:13.5px; color:#0f172a;">' + escCode(b.judul) + '</strong>' +
                    '</div>' +
                    '<span class="badge badge-' + stCls + '">' + esc(b.status_sumber) + '</span>' +
                '</div>' +
                '<div class="bib-meta"><b>Jenis &amp; Penerbit:</b> ' + esc(b.jenis) + ' &bull; ' + esc(b.penerbit) + '</div>' +
                '<div class="bib-meta"><b>Dirujuk Pada:</b> ' + (b.digunakan_html || esc(b.digunakan_pada || '-')) + '</div>' +
                '<div class="bib-summary">' + (b.ringkasan_html || '-') + '</div>' +
                '<div class="bib-actions">' +
                    (jInt ? '<button type="button" class="btn btn-outline btn-sm" data-cite-doc="' + esc(jInt.doc) + '" data-cite-anchor="' + esc(jInt.anchor) + '">&#128214; ' + esc(jInt.label) + '</button>' : '') +
                    (pdfUrl || pdfAlt ? '<button type="button" class="btn btn-outline btn-sm" data-bib-pdf-toggle="' + esc(b.id) + '" data-pdf-src="' + esc(pdfUrl || pdfAlt) + '#page=1&view=FitH&navpanes=0">+ Pratinjau PDF Inline</button>' : '') +
                    (pdfUrl ? '<button type="button" class="btn btn-warn btn-sm" data-open-pdf="' + esc(pdfUrl) + '#page=1&view=FitH&navpanes=0" data-open-pdf-title="' + esc(b.judul) + '">&#128269; Perbesar PDF</button>' : '') +
                    (pdfUrl ? '<a href="' + esc(pdfUrl) + '" target="_blank" rel="noopener" class="btn btn-teal btn-sm">&#128196; ' + esc(b.pdf_label || 'Unduh PDF Lokal') + '</a>' : '') +
                    (pdfAlt ? '<button type="button" class="btn btn-warn btn-sm" data-open-pdf="' + esc(pdfAlt) + '#page=1&view=FitH&navpanes=0" data-open-pdf-title="' + esc(b.pdf_alt_label || b.judul) + '">&#128269; ' + esc('Perbesar ' + String(b.pdf_alt_label || 'PDF Ke-2').replace(/^Unduh\s+/i, '')) + '</button>' : '') +
                    (pdfAlt ? '<a href="' + esc(pdfAlt) + '" target="_blank" rel="noopener" class="btn btn-teal btn-sm">&#128196; ' + esc(b.pdf_alt_label || 'Unduh PDF Ke-2') + '</a>' : '') +
                    (b.ext_url ? '<a href="' + esc(b.ext_url) + '" target="_blank" rel="noopener" class="btn btn-outline btn-sm">&#8599; ' + esc(b.ext_label || 'Situs Resmi Utama') + '</a>' : '') +
                    (b.ext_url_alt ? '<a href="' + esc(b.ext_url_alt) + '" target="_blank" rel="noopener" class="btn btn-outline btn-sm">&#8599; ' + esc(b.ext_alt_label || 'Sumber Resmi Tambahan') + '</a>' : '') +
                '</div>' +
                (pdfUrl || pdfAlt ? '<div class="bib-pdf-wrap hidden" id="bibPdfWrap-' + esc(b.id) + '"></div>' : '') +
            '</div>';
        }).join('');

        const bibHtml = '<p class="subchap-intro">Tab <b>5C</b> menghimpun seluruh dasar aturan hukum, standar interoperabilitas FHIR/terminologi, dokumentasi resmi PHP 8.4, serta aset PDF laporan yang valid untuk disitasi dari Bab 1&ndash;4 maupun Lampiran <code>KRS</code>. <i>Catatan transparansi:</i> Portal JDIH BPK &amp; JDIH Kemenkes menerapkan pengaman <em>Cloudflare Turnstile</em> sehingga PDF-nya ditautkan ke situs resmi (atau otomatis tampil di portal begitu file PDF resmi diletakkan di <code>assets/docs/</code>), sementara SOP internal RSJD yang belum tersedia dicatat jujur sebagai <code>[MISSING_DOCUMENT]</code>.</p>' +
            '<div class="tab-bar no-print" style="margin-bottom:10px;">' +
                '<button type="button" class="tab-btn active" data-bib-filter="all">Semua Rujukan (' + bibList.length + ')</button>' +
                '<button type="button" class="tab-btn" data-bib-filter="regulasi">Regulasi Kemenkes &amp; UU</button>' +
                '<button type="button" class="tab-btn" data-bib-filter="standar">Standar RME &amp; FHIR</button>' +
                '<button type="button" class="tab-btn" data-bib-filter="php84">PHP 8.4 &amp; PDF Internal</button>' +
                '<button type="button" class="tab-btn" data-bib-filter="missing">[MISSING_DOCUMENT] RSJD</button>' +
            '</div>' +
            '<div id="bibCardsList">' + bibCardsHtml + '</div>';

        const intro5 = '<div class="chap-intro"><b>Pengantar Bab 5:</b> Bab ini menghimpun naskah rujukan utama dan daftar pustaka valid dalam <b>3 tab terstruktur</b>: <code>5A</code> (Surat Edaran Menkes), <code>5B</code> (Rapor Data SATUSEHAT Nov 2026), dan <code>5C</code> (<b>Daftar Pustaka &amp; Sumber Aturan Resmi</b>). Setiap sitasi pasal atau aturan pada Bab 1&ndash;4 &amp; Lampiran langsung membuka tab yang tepat serta menyalakan frame merah menyala yang bergetar pada bagian pustaka terkait.</div>';

        return intro5 + '<div class="tab-bar no-print">' +
            '<button type="button" class="tab-btn' + (STATE.docTab === 'se' ? ' active' : '') + '" data-doc-tab="se">5A. Surat Edaran RS.01.04/D/8399/2026</button>' +
            '<button type="button" class="tab-btn' + (STATE.docTab === 'nov' ? ' active' : '') + '" data-doc-tab="nov">5B. Data SATUSEHAT per Nov 2026 (22 RS)</button>' +
            '<button type="button" class="tab-btn' + (STATE.docTab === 'bib' ? ' active' : '') + '" data-doc-tab="bib">5C. Daftar Pustaka &amp; Sumber Aturan (' + bibList.length + ')</button>' +
        '</div>' +
        '<div id="docPanelSe"' + (STATE.docTab !== 'se' ? ' class="hidden"' : '') + '>' + seHtml + '<div data-hl-notes-slot="SE-8399"></div>' + commentFooterHtml('BAB5-SE') + '</div>' +
        '<div id="docPanelNov"' + (STATE.docTab !== 'nov' ? ' class="hidden"' : '') + ' style="margin-top:8px;">' + novHtml + '</div>' +
        '<div id="docPanelBib"' + (STATE.docTab !== 'bib' ? ' class="hidden"' : '') + ' style="margin-top:8px;">' + bibHtml + '<div data-hl-notes-slot="BIB"></div>' + commentFooterHtml('BAB5-BIB') + '</div>';
    }

    function buildChapter6ForensicHtml(d) {
        const fc = d.forensic_chapter6 || {};
        const ov = fc.overview || {};
        const igd = fc.igd_case || {};
        const prios = Array.isArray(fc.priority_four) ? fc.priority_four : [];
        const l7 = (d.live_summary && d.live_summary.forensic_l7) || {};
        const docs = Array.isArray(l7.igd_doctors) ? l7.igd_doctors : [];
        const months = Array.isArray(l7.igd_monthly) ? l7.igd_monthly : [];

        const renderFlowHtml = (title, steps) => {
            if (!Array.isArray(steps) || !steps.length) return '';
            return '<div class="flow-box">' +
                '<div class="flow-box-title">&#128260; ' + esc(title) + '</div>' +
                '<div class="flow-steps-list">' +
                    steps.map((s) =>
                        '<div class="flow-step-item">' +
                            '<div class="flow-step-title">' + escCode(s.step || '') + '</div>' +
                            '<div class="flow-step-desc">' + (s.detail_html || escCode(s.detail || '')) + '</div>' +
                        '</div>'
                    ).join('') +
                '</div>' +
            '</div>';
        };

        const patHtml = Array.isArray(ov.patterns) && ov.patterns.length
            ? '<div class="pattern-grid">' + ov.patterns.map((p) =>
                '<div class="pattern-card is-' + esc(p.badge_cls || 'info') + '">' +
                    '<div style="display:flex; justify-content:space-between; gap:6px; align-items:center; margin-bottom:5px; flex-wrap:wrap;">' +
                        '<span class="badge badge-' + esc(p.badge_cls || 'info') + '">' + esc(p.kode) + '</span>' +
                        '<span style="font-size:11px; font-weight:700; color:#475569;">' + esc(p.status) + '</span>' +
                    '</div>' +
                    '<div style="font-weight:800; font-size:12.5px; color:#0f172a; margin-bottom:4px;">' + esc(p.judul) + '</div>' +
                    '<div style="font-size:11.5px; color:#334155; margin-bottom:4px;"><b>Contoh:</b> ' + escCode(p.contoh) + '</div>' +
                    '<div style="font-size:11.5px; color:#475569;"><b>Akar Masalah:</b> ' + escCode(p.akar) + '</div>' +
                '</div>'
            ).join('') + '</div>'
            : '';

        const card61Html = '<article class="item-card" id="bab6-klarifikasi-75" data-toc-target="bab6-klarifikasi-75" data-toc-chap="chap-6" data-hl-scope="BAB6-1">' +
            '<div class="item-head"><div class="item-title-wrap"><span class="item-code-pill">6.1</span><span class="item-title">Klarifikasi Angka 75% &amp; 3 Pola Penyebab Item &gt; 0% Tetapi Capaian &lt; 10%</span></div>' +
            '<div class="item-meta-right"><span class="badge badge-info">Audit Empiris 16 Des 2026</span><button type="button" class="btn btn-outline btn-sm" data-card-toggle>&minus; Sembunyikan</button></div></div>' +
            '<div class="item-body">' +
                renderCitationBarHtml([{ doc: 'nov', anchor: 'nov-row-1000266393', label: 'Rapor Nov 2026 (75%)' }, { doc: 'se', anchor: 'se-hal2-2a2', label: 'SE Hal.2 (10 Resource)' }]) +
                renderLampBarHtml([{ anchor: 'lamp-l3', label: 'L3: Peta 15 Tabel & Periode Data' }, { anchor: 'lamp-l7', label: 'L7: Bukti Forensik' }]) +
                (ov.intisari_html ? '<div class="intisari-box" data-hl-scope="BAB6-1" data-hl-section="intisari"><div class="intisari-title">&#128161; Intisari</div>' + ov.intisari_html + '</div>' : '') +
                patHtml +
                '<div class="aud-grid">' +
                    '<div class="aud-box nt" data-hl-scope="BAB6-1" data-hl-section="nonteknis"><div class="aud-box-title"><span>&#128188; Penjelasan Non-Teknis (Manajemen)</span></div>' + (ov.non_teknis_html || '-') + '</div>' +
                    '<div class="aud-box tk" data-hl-scope="BAB6-1" data-hl-section="teknis"><div class="aud-box-title"><span>&#9881; Penjelasan Teknis (Tim IT)</span></div>' + (ov.teknis_html || '-') + '</div>' +
                '</div>' +
                commentFooterHtml('BAB6-1') +
            '</div></article>';

        const syaratRows = (igd.syarat_berantai || []).map((s) =>
            '<tr><td style="text-align:center;">' + s.no + '</td><td><b>' + esc(s.umum) + '</b></td><td><code>' + esc(s.kolom) + '</code></td><td>' + escCode(s.kondisi) + '</td></tr>'
        ).join('');

        const docRows = docs.map((dr, i) => {
            const isEmpty = dr.status_ihs !== 'ADA_IHS';
            return '<tr>' +
                '<td style="text-align:center;">' + (i + 1) + '</td>' +
                '<td><code>' + esc(dr.id_dokter || '-') + '</code> / <code>' + esc(dr.id_pegawai || '-') + '</code></td>' +
                '<td><b>' + esc(dr.nama_dokter || '-') + '</b></td>' +
                '<td><span class="badge badge-' + (isEmpty ? 'fail' : 'ok') + '">' + (isEmpty ? 'KOSONG' : 'ADA_IHS') + '</span></td>' +
                '<td style="text-align:right;">' + fmtNum(dr.kunj_h1) + '</td>' +
                '<td style="text-align:right;"><b>' + fmtNum(dr.kunj_h2) + '</b></td>' +
                '<td style="text-align:right;">' + fmtNum(dr.kunj_tot) + '</td>' +
                '<td style="text-align:right;">' + fmtNum(dr.sent_tot) + '</td>' +
            '</tr>';
        }).join('');

        const monRows = months.map((mr) => {
            const isDrop = mr.ym >= '2026-07';
            return '<tr' + (isDrop ? ' style="background:#fffafb;"' : '') + '>' +
                '<td><b>' + esc(mr.bulan_nama || mr.ym) + ' 2026</b></td>' +
                '<td style="text-align:right;">' + fmtNum(mr.tot) + '</td>' +
                '<td style="text-align:right;"><span class="badge badge-' + (Number(mr.sent) > 0 ? 'warn' : 'fail') + '">' + fmtNum(mr.sent) + ' kunjungan</span></td>' +
                '<td style="text-align:right;">' + fmtNum(mr.dok_ihs) + '</td>' +
                '<td style="text-align:right;">' + fmtNum(mr.pas_ihs) + '</td>' +
                '<td style="text-align:right;">' + fmtNum(mr.has_keluar) + '</td>' +
                '<td style="text-align:right;"><b>' + fmtNum(mr.all_4_ok) + '</b></td>' +
            '</tr>';
        }).join('');

        const card62Html = '<article class="item-card" id="bab6-forensik-igd" data-toc-target="bab6-forensik-igd" data-toc-chap="chap-6" data-hl-scope="BAB6-2">' +
            '<div class="item-head"><div class="item-title-wrap"><span class="item-code-pill">6.2</span><span class="item-title">Bedah Forensik IGD (7,74%): Alur Prosedur, 4 Syarat Berantai, &amp; Anjloknya Kiriman Mulai Bulan Juli 2026</span></div>' +
            '<div class="item-meta-right"><span class="badge badge-fail">697/698 Kunj. Jul&ndash;Des Tanpa IHS Dokter</span><button type="button" class="btn btn-outline btn-sm" data-card-toggle>&minus; Sembunyikan</button></div></div>' +
            '<div class="item-body">' +
                renderCitationBarHtml([{ doc: 'se', anchor: 'se-hal2-2a1d', label: 'SE Hal.2 (Modul IGD)' }, { doc: 'nov', anchor: 'nov-row-1000266393', label: 'Rapor Nov 2026' }]) +
                renderLampBarHtml([{ anchor: 'lamp-l7-dokter', label: 'L7A: Daftar Dokter IGD' }, { anchor: 'lamp-l7-bulanan', label: 'L7B: Tren Bulanan IGD' }, { anchor: 'lamp-l4-sla-rj', label: 'L4: Backlog tgl_keluar RJ' }]) +
                (igd.intisari_html ? '<div class="intisari-box" data-hl-scope="BAB6-2" data-hl-section="intisari"><div class="intisari-title">&#128161; Intisari</div>' + igd.intisari_html + '</div>' : '') +
                renderFlowHtml('Alur Prosedur Pengiriman Kunjungan IGD & Efek Domino Obat IGD', igd.flow_steps || []) +
                '<div class="lamp-block" style="margin-top:8px;"><h4>4 Syarat Wajib Sekaligus (Penyebutan Umum &amp; Kolom Database)</h4>' +
                '<div class="table-wrap"><table class="data-table"><thead><tr><th style="width:36px;">No</th><th>Penyebutan Umum</th><th>Kolom Database SIMRS</th><th>Kondisi Riil Tahun 2026</th></tr></thead><tbody>' + syaratRows + '</tbody></table></div></div>' +
                '<div class="lamp-block"><h4>Daftar Dokter Jaga IGD 2026 (ID Dokter, ID Pegawai, Nama Dokter, &amp; Status Nomor IHS)</h4>' +
                '<div class="table-wrap"><table class="data-table"><thead><tr><th>No</th><th>ID Dokter / Pegawai</th><th>Nama Dokter / Pegawai</th><th>Nomor IHS Dokter (<code>practitioner_ihs_number</code>)</th><th>Kunj. Jan&ndash;Jun</th><th>Kunj. Jul&ndash;Des</th><th>Total</th><th>Terkirim</th></tr></thead><tbody>' + docRows + '</tbody></table></div></div>' +
                '<div class="lamp-block"><h4>Tren Bulanan Kunjungan IGD 2026 (Anjlok Mulai Bulan Juli 2026)</h4>' +
                '<div class="table-wrap"><table class="data-table"><thead><tr><th>Bulan</th><th>Total Kunjungan</th><th>Terkirim (<code>ss_id_encounter</code>)</th><th>Punya Nomor IHS Dokter</th><th>Punya Nomor IHS Pasien</th><th>Punya Tgl Pulang / Pindah (<code>tgl_keluar</code>)</th><th>Lolos 4 Syarat Sekaligus</th></tr></thead><tbody>' + monRows + '</tbody></table></div></div>' +
                '<div class="aud-grid">' +
                    '<div class="aud-box nt" data-hl-scope="BAB6-2" data-hl-section="nonteknis"><div class="aud-box-title"><span>&#128188; Penjelasan Non-Teknis (Manajemen)</span></div>' + (igd.non_teknis_html || '-') + '</div>' +
                    '<div class="aud-box tk" data-hl-scope="BAB6-2" data-hl-section="teknis"><div class="aud-box-title"><span>&#9881; Penjelasan Teknis (Tim IT)</span></div>' + (igd.teknis_html || '-') + '</div>' +
                '</div>' +
                commentFooterHtml('BAB6-2') +
            '</div></article>';

        const prioCardsHtml = prios.map((it) => {
            const pCls = pctClass(it.pct);
            const sc = String(it.id || '');
            return '<article class="item-card" id="prio-' + esc(sc) + '" data-toc-target="prio-' + esc(sc) + '" data-toc-chap="chap-6" data-hl-scope="' + esc(sc) + '">' +
                '<div class="item-head">' +
                    '<div class="item-title-wrap"><span class="item-code-pill">' + esc(sc) + '</span><span class="item-title" data-hl-scope="' + esc(sc) + '" data-hl-section="judul">' + esc(it.judul) + '</span></div>' +
                    '<div class="item-meta-right">' +
                        '<span class="badge badge-' + esc(it.badge_cls || pCls) + '">' + esc(it.status_label) + '</span>' +
                        '<span class="prog-mini ' + pCls + '" title="' + esc(it.pct) + '%"><span style="width:' + Math.max(3, Number(it.pct || 0)) + '%;"></span></span>' +
                        '<button type="button" class="btn btn-outline btn-sm" data-card-toggle>&minus; Sembunyikan</button>' +
                    '</div>' +
                '</div>' +
                '<div class="item-body">' +
                    renderCitationBarHtml(it.citations) +
                    renderLampBarHtml(it.lamp_refs) +
                    renderBibBarHtml(it.bib_refs) +
                    (it.tech_ref ? '<div style="margin-bottom:8px;"><button type="button" class="btn btn-teal btn-sm" data-jump-tech="' + esc(it.tech_ref) + '">&#128295; Lihat Rincian Teknis (' + esc(it.tech_ref.replace('tech-', '').toUpperCase()) + ') di Bab 4</button></div>' : '') +
                    (it.intisari_html ? '<div class="intisari-box" data-hl-scope="' + esc(sc) + '" data-hl-section="intisari"><div class="intisari-title">&#128161; Intisari</div>' + it.intisari_html + '</div>' : '') +
                    renderFlowHtml('Alur Prosedur Kerja End-to-End per Unit & Tahapan', it.flow_steps || []) +
                    '<div class="aud-grid">' +
                        '<div class="aud-box nt" data-hl-scope="' + esc(sc) + '" data-hl-section="nonteknis"><div class="aud-box-title"><span>&#128188; Penjelasan Non-Teknis (Manajemen &amp; Unit Layanan)</span></div>' + (it.non_teknis_html || '-') + '</div>' +
                        '<div class="aud-box tk" data-hl-scope="' + esc(sc) + '" data-hl-section="teknis"><div class="aud-box-title"><span>&#9881; Penjelasan Teknis (Tim IT &amp; Service Bridging)</span></div>' + (it.teknis_html || '-') + '</div>' +
                    '</div>' +
                    commentFooterHtml(sc) +
                '</div>' +
            '</article>';
        }).join('');

        const sub3Wrap = '<div id="bab6-prioritas-4" style="margin-top:12px;">' +
            '<h3 style="margin:6px 0 8px; font-size:15px; color:#0f766e;">6.3 Fokus Percepatan 4 Item Prioritas Agar Data Segera Terkirim (<code>F1&ndash;F4</code>)</h3>' +
            '<p class="subchap-intro">Keempat item di bawah ini merupakan komponen berstatus merah/kosong pada rapor Kemenkes November 2026 (<b>Tindakan Medis</b>, <b>Sampel/Spesimen Lab</b>, <b>Laporan Diagnostik</b>, dan <b>Intoleransi Alergi</b>) yang diprioritaskan alur perbaikannya agar data riil yang sudah ada di SIMRS segera mengalir ke SATUSEHAT.</p>' +
            prioCardsHtml +
        '</div>';

        const intro6 = '<div class="chap-intro" data-hl-scope="BAB6-INTRO"><b>Pengantar Bab 6:</b> Bab ini menjawab secara forensik mengapa item yang sudah berstatus di atas <code>0%</code> masih tertahan di bawah <code>10%</code>, membedah lengkap alur prosedur IGD beserta nama dokter &amp; tren bulanannya (Sub-bab 6.1&ndash;6.2), serta menyusun peta alur kerja dan langkah percepatan khusus untuk <b>4 item prioritas</b> agar segera terkirim (<code>F1</code> Tindakan, <code>F2</code> Lab Specimen, <code>F3</code> Laporan Diagnostik, dan <code>F4</code> Intoleransi Alergi).</div>';

        return intro6 + card61Html + card62Html + sub3Wrap;
    }

    function buildChapter7AppendicesHtml(d) {
        const ls = d.live_summary || {};
        const app = d.appendices || {};
        const galleryEntries = Object.entries(app.media_gallery || {}).map(([k, v]) => Object.assign({ key: k }, v));
        const unshownGallery = galleryEntries.filter((m) => !STATE.renderedImgKeys || !STATE.renderedImgKeys.has(m.key));
        const refDocs = d.reference_docs || {};
        const seUrl = String(refDocs.pdf_se_url || 'assets/docs/SuratEdaranDJKeslan-20261204.pdf');
        const novUrl = String(refDocs.pdf_nov_url || 'assets/docs/data_satusehat_nov_2026.pdf');
        const pemRjUrl = String(refDocs.pdf_pemutihan_rj_url || 'assets/docs/DAFTAR_PEMUTIHAN_TGL_KELUAR_RJ_JAN_AGU_2026_SIAP_CETAK.pdf');

        // L1: Unduhan 2 PDF Resmi Kemenkes + HANYA Gambar Pendukung yang BELUM Ditampilkan pada Bab 1-6
        const l1MediaHtml = renderMediaStripHtml(unshownGallery.map((m) => m.key));
        const l1Html = '<article class="item-card" id="lamp-l1" data-toc-target="lamp-l1" data-toc-chap="chap-7" data-hl-scope="L1">' +
            '<div class="item-head"><div class="item-title-wrap"><span class="item-code-pill">L1</span><span class="item-title">Unduhan PDF Resmi Kemenkes &amp; Galeri Bukti Visual Tambahan (Di Luar Bab 1&ndash;4)</span></div>' +
            '<div class="item-meta-right"><button type="button" class="btn btn-outline btn-sm" data-card-toggle>&minus; Sembunyikan</button></div></div>' +
            '<div class="item-body">' +
                '<p class="subchap-intro" data-hl-scope="L1" data-hl-section="intro">Lampiran ini hanya menampilkan gambar pendukung yang <b>belum ditampilkan</b> pada Bab 1&ndash;4 (yaitu infografik kepatuhan runtime PHP &gt;= 8.4 dan kebersihan kode), beserta tautan pratinjau/unduhan resmi kedua dokumen Kemenkes (pembacaan penuh PDF tersedia di Bab 5).</p>' +
                '<div class="pdf-preview-grid">' +
                    '<div class="pdf-preview-card">' +
                        '<div class="pdf-preview-head">' +
                            '<span>&#128196; <b>Surat Edaran RS.01.04/D/8399/2026</b> (Hal. 1&ndash;6)</span>' +
                            '<div style="display:flex; gap:4px; flex-wrap:wrap;">' +
                                '<button type="button" class="btn btn-outline btn-sm" data-cite-doc="se" data-cite-anchor="se-hal1-header">Buka di Bab 5A</button>' +
                                '<button type="button" class="btn btn-warn btn-sm" data-open-pdf="' + esc(seUrl) + '#page=1&view=FitH&navpanes=0" data-open-pdf-title="PDF Resmi: Surat Edaran RS.01.04/D/8399/2026">Perbesar</button>' +
                                '<a href="' + esc(seUrl) + '" target="_blank" rel="noopener" class="btn btn-teal btn-sm">Unduh PDF</a>' +
                            '</div>' +
                        '</div>' +
                    '</div>' +
                    '<div class="pdf-preview-card">' +
                        '<div class="pdf-preview-head">' +
                            '<span>&#128202; <b>Data SATUSEHAT per Nov 2026</b> (22 RS Lampung)</span>' +
                            '<div style="display:flex; gap:4px; flex-wrap:wrap;">' +
                                '<button type="button" class="btn btn-outline btn-sm" data-cite-doc="nov" data-cite-anchor="nov-row-1000266393">Buka di Bab 5B</button>' +
                                '<button type="button" class="btn btn-warn btn-sm" data-open-pdf="' + esc(novUrl) + '#page=1&view=FitH&navpanes=0" data-open-pdf-title="PDF Resmi: Data SATUSEHAT per Nov 2026 (22 RS Lampung)">Perbesar</button>' +
                                '<a href="' + esc(novUrl) + '" target="_blank" rel="noopener" class="btn btn-teal btn-sm">Unduh PDF</a>' +
                            '</div>' +
                        '</div>' +
                    '</div>' +
                    '<div class="pdf-preview-card">' +
                        '<div class="pdf-preview-head">' +
                            '<span>&#128221; <b>Daftar Pemutihan tgl_keluar RJ Jan&ndash;Agu 2026</b> (22.441 PULANG + 3 Transfer)</span>' +
                            '<div style="display:flex; gap:4px; flex-wrap:wrap;">' +
                                '<a href="#lamp-l8" class="btn btn-outline btn-sm">Buka di L8</a>' +
                                '<button type="button" class="btn btn-warn btn-sm" data-open-pdf="' + esc(pemRjUrl) + '#page=1&view=FitH&navpanes=0" data-open-pdf-title="PDF Siap Cetak: Daftar Pemutihan tgl_keluar RJ Jan-Agu 2026 (0 PII)">Perbesar</button>' +
                                '<a href="' + esc(pemRjUrl) + '" target="_blank" rel="noopener" class="btn btn-teal btn-sm">Unduh PDF</a>' +
                            '</div>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
                (l1MediaHtml || '<div style="font-size:12px; color:#64748b; padding:6px 0;">Seluruh gambar telah ditampilkan pada bab terkait sebelumnya.</div>') +
                commentFooterHtml('L1') +
            '</div></article>';

        // L2: Master Data Kosong (13 Ruangan, Tarif ss_code per Type, 46 Lab Specimen)
        const roomRows = (ls.ruangan_null || []).map((r, i) => '<tr><td>' + (i + 1) + '</td><td><code>' + esc(r.id_ruangan) + '</code></td><td>' + esc(r.nama_ruangan) + '</td><td><span class="badge badge-fail">ss_id NULL</span></td></tr>').join('');
        const tarifRows = (ls.tarif_type || []).map((t) => {
            const pct = t.total > 0 ? Math.round((t.punya_ss_code / t.total) * 100) : 0;
            const tSlug = slugifyKey(t.kategori_tarif);
            return '<tr id="lamp-l2-tarif-' + esc(tSlug) + '"><td>' + esc(t.kategori_tarif) + '</td><td>' + fmtNum(t.total) + '</td><td>' + fmtNum(t.punya_ss_code) + '</td><td><span class="badge badge-' + pctClass(pct) + '">' + pct + '%</span></td></tr>';
        }).join('');
        const specRows = (ls.lab_specimen || []).map((s) => '<tr><td><code>' + esc(s.id_pm) + '</code></td><td>' + esc(s.nama_pelayanan) + '</td><td><code>' + esc(s.ss_code) + '</code></td><td><span class="badge badge-' + (s.status_spec === 'TERPETA' ? 'ok' : 'fail') + '">' + esc(s.status_spec) + '</span></td><td>' + esc(s.contoh_spesimen) + '</td></tr>').join('');

        const l2Html = '<article class="item-card" id="lamp-l2" data-toc-target="lamp-l2" data-toc-chap="chap-7" data-hl-scope="L2">' +
            '<div class="item-head"><div class="item-title-wrap"><span class="item-code-pill">L2</span><span class="item-title">Rincian Kekosongan Master Data (13 Ruangan, Tarif per Unit, &amp; Pemetaan Spesimen Lab)</span></div>' +
            '<div class="item-meta-right"><button type="button" class="btn btn-outline btn-sm" data-card-toggle>&minus; Sembunyikan</button></div></div>' +
            '<div class="item-body" data-hl-scope="L2" data-hl-section="master">' +
            '<p class="subchap-intro">Daftar tabel di bawah memuat inventaris rinci elemen master data SIMRS yang masih kosong ID standar Kemenkes sehingga menjadi target prioritas Gelombang S1 pada Bab 4.</p>' +
            '<div class="lamp-block" id="lamp-l2-ruangan"><h4>2A. Daftar 13 Ruangan Belum Punya <code>ss_id</code> (<code>master_ruangan</code>)</h4>' +
            '<div class="table-wrap"><table class="data-table"><thead><tr><th>No</th><th>ID Ruangan</th><th>Nama Ruangan</th><th>Status</th></tr></thead><tbody>' + roomRows + '</tbody></table></div></div>' +
            '<div class="lamp-block" id="lamp-l2-tarif"><h4>2B. Cakupan <code>tarif_pelayanan_master.ss_code</code> per Jenis Layanan (LOINC / SNOMED / ICD-9)</h4>' +
            '<div class="table-wrap"><table class="data-table"><thead><tr><th>Kategori Tarif</th><th>Total Item</th><th>Terisi <code>ss_code</code></th><th>Cakupan %</th></tr></thead><tbody>' + tarifRows + '</tbody></table></div></div>' +
            '<div class="lamp-block" id="lamp-l2-spesimen"><h4>2C. Status Pemetaan Spesimen Laboratorium Klinis (<code>lab_layanan_pasien_spesimen</code>)</h4>' +
            '<div class="table-wrap"><table class="data-table"><thead><tr><th>id_pm</th><th>Nama Layanan Lab</th><th>LOINC (<code>ss_code</code>)</th><th>Status Mapping</th><th>Contoh Spesimen</th></tr></thead><tbody>' + specRows + '</tbody></table></div></div>' +
            commentFooterHtml('L2') +
        '</div></article>';

        // L3: 15 Tabel Integrasi SATUSEHAT di DB (+ Periode Data & Status Aktivitas)
        const tblRows = (ls.ss_tables || []).map((tb, i) => {
            const act = String(tb.activity_status || (tb.row_count === 0 ? 'Kosong (0)' : 'Terisi'));
            const cls = act.indexOf('Aktif') !== -1 ? 'ok' : (tb.row_count > 0 ? 'warn' : 'fail');
            const rng = (tb.min_at || tb.max_at) ? (String(tb.min_at || '-').slice(0, 10) + ' s.d. ' + String(tb.max_at || '-').slice(0, 10)) : '-';
            return '<tr id="lamp-l3-tbl-' + esc(tb.table_name) + '"><td>' + (i + 1) + '</td><td><code>' + esc(tb.table_name) + '</code></td><td><b>' + fmtNum(tb.row_count) + '</b></td><td><code>' + esc(rng) + '</code></td><td><span class="badge badge-' + cls + '">' + esc(act) + '</span></td></tr>';
        }).join('');
        const l3Html = '<article class="item-card" id="lamp-l3" data-toc-target="lamp-l3" data-toc-chap="chap-7" data-hl-scope="L3">' +
            '<div class="item-head"><div class="item-title-wrap"><span class="item-code-pill">L3</span><span class="item-title">Peta 15 Tabel Integrasi SATUSEHAT di Database &amp; 4 Controller Aktif</span></div>' +
            '<div class="item-meta-right"><button type="button" class="btn btn-outline btn-sm" data-card-toggle>&minus; Sembunyikan</button></div></div>' +
            '<div class="item-body" data-hl-scope="L3" data-hl-section="tabel">' +
            '<p class="subchap-intro">Pemetaan 15 tabel log dan jembatan SATUSEHAT pada database lokal <code>jasminersj_lokal</code> (lengkap dengan rentang tanggal data untuk membedakan mana yang masih aktif hingga Desember 2026 vs sisa uji coba 2025) serta 4 controller PHP yang menyebut <code>resourceType</code>.</p>' +
            '<p style="margin:0 0 8px;">Controller sumber kode SATUSEHAT yang terdeteksi memakai <code>resourceType</code>: <code>Service_integrasi.php</code>, <code>Mc_master_data.php</code>, <code>Pendaftaran.php</code>, dan <code>Pendaftaran_detail_proses.php</code> (catatan: <code>0</code> file di <code>application/</code> menulis ke tabel <code>integrasi_satusehat_*</code>).</p>' +
            '<div class="table-wrap"><table class="data-table"><thead><tr><th>No</th><th>Nama Tabel (<code>jasminersj_lokal</code>)</th><th>Jumlah Baris</th><th>Periode Data (Awal &ndash; Terakhir)</th><th>Status Aktivitas</th></tr></thead><tbody>' + tblRows + '</tbody></table></div>' +
            commentFooterHtml('L3') +
        '</div></article>';

        // L4: SLA RME & E-Klaim + E-Resep Pendukung
        const l4Html = '<article class="item-card" id="lamp-l4" data-toc-target="lamp-l4" data-toc-chap="chap-7" data-hl-scope="L4">' +
            '<div class="item-head"><div class="item-title-wrap"><span class="item-code-pill">L4</span><span class="item-title">Ringkasan Backlog SLA RME (1x24 / 2x24 Jam), E-Resep, &amp; Konflik Collation E-Klaim JKN</span></div>' +
            '<div class="item-meta-right"><button type="button" class="btn btn-outline btn-sm" data-card-toggle>&minus; Sembunyikan</button></div></div>' +
            '<div class="item-body" data-hl-scope="L4" data-hl-section="sla">' +
            '<p class="subchap-intro">Ringkasan kuantitatif backlog SLA RME, bug hulu&ndash;hilir E-Resep yang memengaruhi integrasi obat, dan anomali teknis database terkait klaim JKN.</p>' +
            '<div class="table-wrap"><table class="data-table"><thead><tr><th>Domain</th><th>Temuan Kuantitatif Empiris (0 PII)</th><th>Dampak Regulasi SE</th></tr></thead><tbody>' +
                '<tr id="lamp-l4-sla-rj"><td>SLA RME Rajal</td><td><code>' + fmtNum((ls.encounter && ls.encounter.rajal && ls.encounter.rajal.no_tgl_keluar) || 25748) + '</code> kunjungan 2026 belum punya <code>tgl_keluar</code></td><td>SE Hal.2 Angka 1.b (<code>1x24</code> jam) &amp; <code>Service_integrasi.php:44 die()</code></td></tr>' +
                '<tr id="lamp-l4-sla-ranap"><td>SLA RME Ranap &amp; IGD</td><td><code>191/627</code> (<code>30,5%</code>) Ranap pulang &gt;48j &amp; <code>44,2%</code> IGD &gt;24j belum isi <code>pasien_diagnosa</code></td><td>SE Hal.2 Angka 1.b (<code>2x24</code> jam Ranap) &amp; Resource <code>Condition</code></td></tr>' +
                '<tr id="lamp-l4-eklaim"><td>E-Klaim JKN &amp; BPJS</td><td>Encounter JKN: RJ <code>30,6%</code>, IGD <code>7,7%</code>, Ranap <code>0%</code>; <code>bridging_bpjs_vclaim_sep</code> 0 baris lokal + bentrok collation <code>latin1</code> vs <code>utf8</code> pada <code>no_reg</code></td><td>SE Hal.4–5 Angka 3.c &amp; 4 (100% RME &harr; SATUSEHAT &harr; E-Klaim)</td></tr>' +
                '<tr id="lamp-l4-orphan"><td>Unit Pendaftaran Orphan</td><td><code>40</code> registrasi tahun 2026 memakai <code>unit = 12, 14, 16, 17</code> tanpa baris di <code>master_unit</code></td><td>Registrasi gagal terpetakan ke organisasi unit SATUSEHAT</td></tr>' +
                '<tr id="lamp-l4-eresep"><td>E-Resep Hulu&ndash;Hilir</td><td><code>14/30</code> (<code>46,7%</code>) resep <code>REQUEST</code> (sampel 2026-12-08) terjebak <em>Dead Zone</em> <code>selesai=\'N\'</code> + <code>CURDATE()</code> + Kasir tak update IGD/Ranap</td><td>Ketepatan pengiriman <code>MedicationDispense</code> &amp; layanan Apotek</td></tr>' +
            '</tbody></table></div>' +
            commentFooterHtml('L4') +
        '</div></article>';

        // L5: Keputusan ADR, Konfirmasi Manajemen (KRS-01..15), & Arsip Rincian Progres PRG SATUSEHAT (Opsi A)
        const krsBibMap = {
            'KRS-01': [
                { doc: 'bib', anchor: 'bib-uu-17-2023', label: 'UU 17/2023 & PP 28/2024 (Delegasi Request)' },
                { doc: 'bib', anchor: 'bib-missing-spo-rsj', label: '[MISSING_DOCUMENT] SPO Standing Order' }
            ],
            'KRS-03': [
                { doc: 'bib', anchor: 'bib-pmk-24-2022', label: 'PMK 24/2022 (CPPT <= 24j)' },
                { doc: 'bib', anchor: 'bib-kmk-1596-2024', label: 'KMK 1596/2024 (Verifikasi DPJP)' }
            ],
            'KRS-04': [{ doc: 'bib', anchor: 'bib-pmk-3-2023', label: 'PMK 3/2023 (Standar Tarif JKN)' }],
            'KRS-05': [{ doc: 'bib', anchor: 'bib-pmk-3-2023', label: 'PMK 3/2023 (Standar Tarif JKN)' }],
            'KRS-06': [{ doc: 'bib', anchor: 'bib-pmk-3-2023', label: 'PMK 3/2023 (Standar Tarif JKN)' }],
            'KRS-07': [
                { doc: 'bib', anchor: 'bib-kmk-1596-2024', label: 'KMK 1596/2024 (SKP 2 Komunikasi TBaK)' },
                { doc: 'bib', anchor: 'bib-missing-spo-rsj', label: '[MISSING_DOCUMENT] SPO TBaK' }
            ],
            'KRS-13': [{ doc: 'bib', anchor: 'bib-satusehat-playbook', label: 'Playbook FHIR (ImagingStudy DICOM)' }],
            'KRS-14': [{ doc: 'bib', anchor: 'bib-php84-manual', label: 'PHP 8.4 Migration & PDF AST Scan' }],
            'KRS-15': [{ doc: 'bib', anchor: 'bib-pmk-72-2016', label: 'PMK 72/2016 (Pasal 3: Pelayanan Resep)' }]
        };
        const krsCards = (app.konfirmasi_rs || []).map((k) => {
            const hl = (k.kode_konfirmasi === 'KRS-13' || k.kode_konfirmasi === 'KRS-14' || k.kode_konfirmasi === 'KRS-15') ? 'badge-fail' : 'badge-info';
            const kb = krsBibMap[k.kode_konfirmasi] || [];
            const kScope = String(k.kode_konfirmasi || '');
            return '<div id="lamp-l5-krs-' + esc(kScope) + '" class="tem-row-card" style="border:1px solid #cbd5e1; border-radius:7px; padding:9px 12px; margin-bottom:8px; background:#fff;" data-hl-scope="' + esc(kScope) + '">' +
                '<div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:4px;">' +
                    '<div><span class="badge ' + hl + '">' + esc(kScope) + '</span> <b data-hl-scope="' + esc(kScope) + '" data-hl-section="judul">' + esc(k.judul_pertanyaan) + '</b></div>' +
                    '<span class="badge badge-warn">' + esc(k.status_konfirmasi) + '</span>' +
                '</div>' +
                renderBibBarHtml(kb) +
                (k.intisari_html ? '<div class="intisari-box" style="margin:6px 0;" data-hl-scope="' + esc(kScope) + '" data-hl-section="intisari"><div class="intisari-title">&#128161; Intisari</div>' + k.intisari_html + '</div>' : '') +
                '<div class="aud-grid">' +
                    '<div class="aud-box nt" data-hl-scope="' + esc(kScope) + '" data-hl-section="nonteknis"><div class="aud-box-title"><span>&#128188; Penjelasan Non-Teknis (Manajemen)</span></div>' + (k.non_teknis_html || '-') + '</div>' +
                    '<div class="aud-box tk" data-hl-scope="' + esc(kScope) + '" data-hl-section="teknis"><div class="aud-box-title"><span>&#9881; Penjelasan Teknis (Tim IT)</span></div>' + (k.teknis_html || '-') + '</div>' +
                '</div>' +
                commentFooterHtml(kScope) +
            '</div>';
        }).join('');
        const adrRows = (app.keputusan_adr || []).map((a) => '<tr id="lamp-l5-adr-' + esc(a.kode_keputusan) + '"><td><code>' + esc(a.kode_keputusan) + '</code></td><td>' + esc(a.tanggal_keputusan) + '</td><td><b>' + esc(a.judul_keputusan) + '</b></td><td>' + esc(a.status_keputusan) + '</td></tr>').join('');
        const prgDetailCards = (app.progres_kerja || []).map((p) => {
            const pCls = pctClass(p.persentase);
            const kd = String(p.kode_progres || '');
            return '<div id="lamp-l5-prg-' + esc(kd) + '" class="tem-row-card" style="border:1px solid #cbd5e1; border-radius:7px; padding:10px 12px; margin-bottom:10px; background:#fff;" data-hl-scope="' + esc(kd) + '">' +
                '<div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:6px; align-items:center;">' +
                    '<div><span class="item-code-pill">' + esc(kd) + '</span> <b>' + esc(p.judul_progres) + '</b></div>' +
                    '<div style="display:flex; gap:6px; align-items:center;">' +
                        '<span class="badge badge-' + pCls + '">' + esc(p.persentase) + '% &bull; ' + esc(p.status_progres) + '</span>' +
                        '<span class="prog-mini ' + pCls + '" title="' + esc(p.persentase) + '%"><span style="width:' + Math.max(3, p.persentase) + '%;"></span></span>' +
                    '</div>' +
                '</div>' +
                '<div style="font-size:12px; color:#475569; margin-bottom:8px;"><b>Target:</b> ' + escCode(p.target_selesai || '-') + ' &bull; <b>Kendala/Dependensi:</b> ' + escCode(p.kendala_atau_dependensi || '-') + '</div>' +
                (p.intisari_html ? '<div class="intisari-box" data-hl-scope="' + esc(kd) + '" data-hl-section="intisari"><div class="intisari-title">&#128161; Intisari</div>' + p.intisari_html + '</div>' : '') +
                '<div class="aud-grid">' +
                    '<div class="aud-box nt" data-hl-scope="' + esc(kd) + '" data-hl-section="nonteknis"><div class="aud-box-title"><span>&#128188; Penjelasan Non-Teknis (Manajemen)</span></div>' + (p.non_teknis_html || '-') + '</div>' +
                    '<div class="aud-box tk" data-hl-scope="' + esc(kd) + '" data-hl-section="teknis"><div class="aud-box-title"><span>&#9881; Penjelasan Teknis (Tim IT)</span></div>' + (p.teknis_html || '-') + '</div>' +
                '</div>' +
                commentFooterHtml(kd) +
            '</div>';
        }).join('');

        const l5Html = '<article class="item-card" id="lamp-l5" data-toc-target="lamp-l5" data-toc-chap="chap-7" data-hl-scope="L5">' +
            '<div class="item-head"><div class="item-title-wrap"><span class="item-code-pill">L5</span><span class="item-title">Keputusan ADR (ADR-001..008), Konfirmasi RS (KRS-01..15), &amp; Rincian Progres PRG SATUSEHAT</span></div>' +
            '<div class="item-meta-right"><button type="button" class="btn btn-outline btn-sm" data-card-toggle>&minus; Sembunyikan</button></div></div>' +
            '<div class="item-body">' +
            '<p class="subchap-intro" data-hl-scope="L5" data-hl-section="intro">Lampiran ini mengarsipkan keputusan arsitektur tim IT (ADR), 15 daftar pertanyaan kebijakan untuk persetujuan manajemen (KRS), serta rincian lengkap 5 jalur pekerjaan SATUSEHAT (<code>PRG-01, 02, 03, 04, 07</code>) yang diringkas pada Bab 1.3.</p>' +
            '<h4 style="margin:6px 0 6px;">5A. Daftar Keputusan Arsitektur (ADR-001 s/d ADR-008)</h4>' +
            '<div class="table-wrap" data-hl-scope="L5" data-hl-section="adr"><table class="data-table"><thead><tr><th>ADR</th><th>Tanggal</th><th>Keputusan Arsitektur</th><th>Status</th></tr></thead><tbody>' + adrRows + '</tbody></table></div>' +
            '<h4 style="margin:12px 0 6px;">5B. 15 Butir Konfirmasi Pihak RS (KRS-01 s/d KRS-15)</h4>' + krsCards +
            '<div id="lamp-l5-prg" style="margin-top:14px;"><h4 style="margin:0 0 6px;">5C. Arsip Rincian Progres Jalur Pekerjaan SATUSEHAT (Dipindah dari Bab 1 untuk Anti-Duplikasi)</h4>' + prgDetailCards + '</div>' +
            commentFooterHtml('L5') +
        '</div></article>';

        // L6: Temuan Terkait SATUSEHAT & Arsip Seluruh Temuan SIMRS (#1 - #50)
        const temAll = app.temuan_simrs || [];
        const temCards = temAll.map((t) => {
            const grpLbl = {
                utama_satusehat: 'Utama SATUSEHAT',
                terkait_langsung: 'Berdampak Langsung (Resep/Billing/CPPT)',
                infrastruktur_php84: 'Infrastruktur PHP 8.4 & Hygiene',
                lainnya: 'Modul SIMRS Lainnya'
            }[t.impact_group] || 'Lainnya';
            const stCls = (t.status_perbaikan.toLowerCase().includes('selesai')) ? 'ok' : 'warn';
            const tScope = 'TEM-' + String(t.id_temuan || '');
            return '<div id="lamp-l6-tem-' + esc(t.id_temuan) + '" class="tem-row-card" data-tem-group="' + esc(t.impact_group) + '" data-hl-scope="' + esc(tScope) + '" style="border:1px solid #e2e8f0; border-radius:7px; padding:8px 11px; margin-bottom:8px; background:#fff;">' +
                '<div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:4px;">' +
                    '<div><span class="item-code-pill">#' + esc(t.id_temuan) + '</span> <b data-hl-scope="' + esc(tScope) + '" data-hl-section="judul">' + esc(t.nama_temuan) + '</b></div>' +
                    '<div style="display:flex; gap:5px;"><span class="badge badge-info">' + esc(grpLbl) + '</span><span class="badge badge-' + stCls + '">' + esc(t.status_perbaikan) + '</span></div>' +
                '</div>' +
                '<div style="font-size:11.5px; color:#475569; margin-bottom:4px;" data-hl-scope="' + esc(tScope) + '" data-hl-section="modul"><b>Modul:</b> ' + esc(t.modul_terkait) + '</div>' +
                (t.intisari_html ? '<div class="intisari-box" style="margin:4px 0 6px; padding:6px 9px;" data-hl-scope="' + esc(tScope) + '" data-hl-section="intisari"><div class="intisari-title">&#128161; Intisari</div>' + t.intisari_html + '</div>' : '') +
                '<div class="aud-grid" style="margin-bottom:0;">' +
                    '<div class="aud-box nt" data-hl-scope="' + esc(tScope) + '" data-hl-section="nonteknis"><div class="aud-box-title"><span>&#128188; Penjelasan Non-Teknis (Manajemen)</span></div>' + (t.non_teknis_html || '-') + '</div>' +
                    '<div class="aud-box tk" data-hl-scope="' + esc(tScope) + '" data-hl-section="teknis"><div class="aud-box-title"><span>&#9881; Penjelasan Teknis (Tim IT)</span></div>' + (t.teknis_html || '-') + '</div>' +
                '</div>' +
                commentFooterHtml(tScope) +
            '</div>';
        }).join('');

        const l6Html = '<article class="item-card" id="lamp-l6" data-toc-target="lamp-l6" data-toc-chap="chap-7" data-hl-scope="L6">' +
            '<div class="item-head"><div class="item-title-wrap"><span class="item-code-pill">L6</span><span class="item-title">Lampiran Seluruh Temuan SIMRS (#1 s/d #50): Kaitan SATUSEHAT, E-Resep, PHP 8.4, Billing, &amp; Modul Klinis (0 PII)</span></div>' +
            '<div class="item-meta-right"><button type="button" class="btn btn-outline btn-sm" data-card-toggle>&minus; Sembunyikan</button></div></div>' +
            '<div class="item-body">' +
            '<p class="subchap-intro" data-hl-scope="L6" data-hl-section="intro">Seluruh daftar temuan hasil audit kode dan database SIMRS (#1 s/d #50) beserta ringkasan Intisari, dampak bagi layanan Non-Teknis, serta akar masalah Teknis. Gunakan tombol filter kategori untuk menyaring temuan.</p>' +
            '<div class="tab-bar no-print">' +
                '<button type="button" class="tab-btn active" data-tem-filter="all">Semua Temuan (' + temAll.length + ')</button>' +
                '<button type="button" class="tab-btn" data-tem-filter="terkait_langsung">Berdampak Langsung: E-Resep/Billing/CPPT</button>' +
                '<button type="button" class="tab-btn" data-tem-filter="infrastruktur_php84">Track 2: PHP 8.4 &amp; Hygiene (#47-#49)</button>' +
                '<button type="button" class="tab-btn" data-tem-filter="lainnya">Modul SIMRS Lainnya</button>' +
            '</div>' +
            '<div id="temuanListWrap">' + temCards + '</div>' +
            commentFooterHtml('L6') +
        '</div></article>';

        // L7: Bukti Forensik Capaian <10% (Dokter IGD, Tren Bulanan, & Matriks 4 Prioritas)
        const fL7 = ls.forensic_l7 || {};
        const l7Docs = (fL7.igd_doctors || []).map((dr, i) => {
            const isEmpty = dr.status_ihs !== 'ADA_IHS';
            return '<tr><td>' + (i + 1) + '</td><td><code>' + esc(dr.id_dokter || '-') + '</code> / <code>' + esc(dr.id_pegawai || '-') + '</code></td><td><b>' + esc(dr.nama_dokter || '-') + '</b></td><td><span class="badge badge-' + (isEmpty ? 'fail' : 'ok') + '">' + (isEmpty ? 'KOSONG' : 'ADA_IHS') + '</span></td><td>' + fmtNum(dr.kunj_h1) + '</td><td><b>' + fmtNum(dr.kunj_h2) + '</b></td><td>' + fmtNum(dr.kunj_tot) + '</td><td>' + fmtNum(dr.sent_tot) + '</td></tr>';
        }).join('');
        const l7Mon = (fL7.igd_monthly || []).map((mr) =>
            '<tr><td><b>' + esc(mr.bulan_nama || mr.ym) + ' 2026</b></td><td>' + fmtNum(mr.tot) + '</td><td><span class="badge badge-' + (Number(mr.sent) > 0 ? 'warn' : 'fail') + '">' + fmtNum(mr.sent) + ' kunjungan</span></td><td>' + fmtNum(mr.dok_ihs) + '</td><td>' + fmtNum(mr.pas_ihs) + '</td><td>' + fmtNum(mr.has_keluar) + '</td><td><b>' + fmtNum(mr.all_4_ok) + '</b></td></tr>'
        ).join('');
        const pm = fL7.priority4_metrics || {};
        const l7Html = '<article class="item-card" id="lamp-l7" data-toc-target="lamp-l7" data-toc-chap="chap-7" data-hl-scope="L7">' +
            '<div class="item-head"><div class="item-title-wrap"><span class="item-code-pill">L7</span><span class="item-title">Bukti Forensik Capaian &lt; 10%: Daftar Dokter IGD, Tren Bulanan 2026, &amp; Data 4 Item Prioritas</span></div>' +
            '<div class="item-meta-right"><button type="button" class="btn btn-outline btn-sm" data-card-toggle>&minus; Sembunyikan</button></div></div>' +
            '<div class="item-body" data-hl-scope="L7" data-hl-section="forensik">' +
                '<p class="subchap-intro">Lampiran bukti empiris pendukung Bab 6 (0 PII pasien, tanpa NIK/HP/NIP). Klik kode ' + codeJumpBtn('lamp', 'bab6-forensik-igd', 'Bab 6.2') + ' atau ' + codeJumpBtn('lamp', 'prio-F1', 'F1') + ' ' + codeJumpBtn('lamp', 'prio-F2', 'F2') + ' ' + codeJumpBtn('lamp', 'prio-F3', 'F3') + ' ' + codeJumpBtn('lamp', 'prio-F4', 'F4') + ' untuk kembali ke narasi analisisnya.</p>' +
                '<div class="lamp-block" id="lamp-l7-dokter"><h4>7A. Daftar Dokter Jaga IGD 2026 &amp; Status Nomor IHS (<code>practitioner_ihs_number</code>)</h4>' +
                '<div class="table-wrap"><table class="data-table"><thead><tr><th>No</th><th>ID Dokter / Pegawai</th><th>Nama Dokter / Pegawai</th><th>Status Nomor IHS</th><th>Jan&ndash;Jun</th><th>Jul&ndash;Des</th><th>Total</th><th>Terkirim</th></tr></thead><tbody>' + l7Docs + '</tbody></table></div></div>' +
                '<div class="lamp-block" id="lamp-l7-bulanan"><h4>7B. Tren Bulanan Kunjungan IGD 2026 (Januari s.d. Desember)</h4>' +
                '<div class="table-wrap"><table class="data-table"><thead><tr><th>Bulan</th><th>Total Kunjungan</th><th>Terkirim (<code>ss_id_encounter</code>)</th><th>Nomor IHS Dokter</th><th>Nomor IHS Pasien</th><th>Tgl Pulang / Pindah</th><th>Lolos 4 Syarat</th></tr></thead><tbody>' + l7Mon + '</tbody></table></div></div>' +
                '<div class="lamp-block" id="lamp-l7-prio"><h4>7C. Matriks Data Aktual &amp; Titik Sumbatan 4 Item Prioritas Terkirim</h4>' +
                '<div class="table-wrap"><table class="data-table"><thead><tr><th>Kode</th><th>Item Prioritas</th><th>Volume Data Siap di DB (2026)</th><th>Terkirim di Tabel Integrasi</th><th>Titik Sumbatan Utama</th></tr></thead><tbody>' +
                    '<tr><td>' + codeJumpBtn('lamp', 'prio-F1', 'F1') + '</td><td><b>Tindakan Medis (<code>Procedure</code>)</b></td><td><code>' + fmtNum(pm.tindakan_rj_2026_has_ss) + '</code> / <code>' + fmtNum(pm.tindakan_rj_2026_tot) + '</code> tindakan RJ punya <code>ss_code</code></td><td>RJ <code>' + fmtNum(pm.tindakan_rj_sent) + '</code>, IGD <code>' + fmtNum(pm.tindakan_igd_sent) + '</code> (terakhir <code>' + esc(String(pm.tindakan_rj_last_at || '-').slice(0, 10)) + '</code>)</td><td>Bug <code>Service_integrasi.php</code> (<code>L519 die()</code>, array 2D, <code>L591 bodySite</code>, <code>Display</code>) + tarif IGD/Ranap/Rad 0%</td></tr>' +
                    '<tr><td>' + codeJumpBtn('lamp', 'prio-F2', 'F2') + '</td><td><b>Sampel Lab (<code>Specimen</code>)</b></td><td><code>' + fmtNum(pm.lab_antrian_2026_aktif) + '</code> antrean Lab 2026 non-batal; <code>' + fmtNum(pm.lab_srv_sent || 0) + '</code> <code>ServiceRequest</code></td><td><code>' + fmtNum(pm.lab_spec_sent) + '</code> baris (<code>' + esc(String(pm.lab_spec_min || '-').slice(0, 10)) + '</code> s.d. <code>' + esc(String(pm.lab_spec_max || '-').slice(0, 10)) + '</code>)</td><td>Mapping <code>lab_layanan_pasien_spesimen</code> baru 7 tes + worker <code>Specimen</code> terhenti sejak Agu 2025</td></tr>' +
                    '<tr><td>' + codeJumpBtn('lamp', 'prio-F3', 'F3') + '</td><td><b>Laporan Diagnostik (<code>DiagnosticReport</code>)</b></td><td><code>' + fmtNum(pm.lab_periksa_2026_selesai) + '</code> hasil Lab selesai (<code>status_periksa=Y</code>)</td><td>Obs <code>' + fmtNum(pm.lab_obs_sent) + '</code>, DiagRpt <code>' + fmtNum(pm.lab_diag_sent) + '</code> (<code>' + esc(String(pm.lab_diag_min || '-').slice(0, 10)) + '</code> s.d. <code>' + esc(String(pm.lab_diag_max || '-').slice(0, 10)) + '</code>)</td><td><code>Observation</code> Lab (LOINC+UCUM) <code>0</code> + worker <code>DiagnosticReport</code> terhenti Agu 2025 + Radiologi 0 hasil</td></tr>' +
                    '<tr><td>' + codeJumpBtn('lamp', 'prio-F4', 'F4') + '</td><td><b>Intoleransi Alergi (<code>AllergyIntolerance</code>)</b></td><td><code>' + fmtNum(pm.alergi_total) + '</code> catatan historis (<code>' + esc(String(pm.alergi_min_dt || '-').slice(0, 10)) + '</code> s.d. <code>' + esc(String(pm.alergi_max_dt || '-').slice(0, 10)) + '</code>); <code>0</code> di 2026</td><td><code>' + fmtNum(pm.alergi_sent) + '</code> (<code>ss_id</code> NULL semua)</td><td>Enum <code>medicine</code> vs FHIR <code>medication</code> + bug array 2D <code>Service_integrasi.php L611/L671</code> + belum diisi rutin</td></tr>' +
                '</tbody></table></div></div>' +
                commentFooterHtml('L7') +
            '</div></article>';

        // L8: Daftar Pemutihan tgl_keluar RJ Jan-Agu 2026 (22.441 PULANG + 3 Transfer Ranap + PDF)
        const pL8 = ls.pemutihan_rj_l8 || {};
        const pL8Pdf = String(pL8.pdf_url || pemRjUrl);
        const pL8Csv = String(pL8.csv_local_url || '');
        const pL8Months = (pL8.monthly || []).map((mr) => {
            const isFocus = mr.status === 'MASUK_PEMUTIHAN';
            return '<tr><td><code>' + esc(mr.ym) + '</code></td><td>' + esc(mr.bulan) + '</td><td style="text-align:right;"><b>' + fmtNum(mr.jumlah) + '</b></td><td><span class="badge badge-' + (isFocus ? 'ok' : 'warn') + '">' + (isFocus ? 'MASUK PEMUTIHAN (PULANG)' : 'DIBIARKAN DULU (Masuk Laporan)') + '</span></td></tr>';
        }).join('');
        const pL8Tiers = (pL8.tiers || []).map((tr) => {
            const pct = pL8.total_pulang_jan_agu > 0 ? ((Number(tr.jumlah) / Number(pL8.total_pulang_jan_agu)) * 100).toFixed(1) : '0.0';
            return '<tr><td>' + esc(tr.urutan) + '</td><td><code>' + esc(tr.kode) + '</code></td><td style="text-align:right;"><b>' + fmtNum(tr.jumlah) + '</b></td><td style="text-align:right;">' + pct.replace('.', ',') + '%</td><td>' + esc(tr.dasar) + '</td></tr>';
        }).join('');
        const pL8Transfers = (pL8.transfer_ranap || []).map((tr, i) => {
            const isRanap = tr.status_badge === 'ADA_LANJUTAN_RANAP';
            return '<tr><td>' + (i + 1) + '</td><td><code>' + esc(tr.no_reg) + '</code></td><td><code>' + esc(tr.tgl_reg) + '</code></td><td>' + esc(tr.ruangan) + '</td><td>' + esc(tr.surat_pengantar) + '</td><td><span class="badge badge-' + (isRanap ? 'ok' : 'info') + '">' + (isRanap ? 'ADA LANJUTAN RANAP' : '0 DATA RANAP 2026') + '</span><div style="margin-top:3px; font-size:11.5px;">' + esc(tr.hasil_lacak) + '</div></td></tr>';
        }).join('');
        const pL8Samples = (pL8.sample_rows || []);
        let pL8SampleHtml = '';
        if (pL8Samples.length) {
            pL8SampleHtml = pL8Samples.map((sr, idx) => {
                const gapRow = (idx === 10 && Number(sr.no_urut) > 11)
                    ? '<tr style="background:#f1f5f9;"><td colspan="6" style="text-align:center; font-style:italic; color:#475569;">&bull;&bull;&bull; Baris lainnya tersimpan utuh pada berkas CSV (22.441 baris) &bull;&bull;&bull;</td></tr>'
                    : '';
                return gapRow + '<tr><td style="text-align:right;">' + fmtNum(sr.no_urut) + '</td><td><code>' + esc(sr.no_reg) + '</code></td><td><code>' + esc(sr.tgl_reg) + '</code></td><td>' + esc(sr.status_rawat) + '</td><td><code>' + esc(sr.usulan_tgl_keluar) + '</code></td><td><code>' + esc(sr.sumber_bukti) + '</code></td></tr>';
            }).join('');
        } else {
            pL8SampleHtml = '<tr><td colspan="6" style="text-align:center; color:#64748b;">Cuplikan tersedia pada PDF siap cetak dan berkas CSV lengkap.</td></tr>';
        }
        const l8Html = '<article class="item-card" id="lamp-l8" data-toc-target="lamp-l8" data-toc-chap="chap-7" data-hl-scope="L8">' +
            '<div class="item-head"><div class="item-title-wrap"><span class="item-code-pill">L8</span><span class="item-title">Daftar Pemutihan <code>tgl_keluar</code> Rawat Jalan Jan&ndash;Agu 2026 (22.441 PULANG + 3 Transfer Ranap &amp; PDF)</span></div>' +
            '<div class="item-meta-right"><span class="badge badge-warn">READ-ONLY &bull; MENUNGGU ACC</span> <button type="button" class="btn btn-outline btn-sm" data-card-toggle>&minus; Sembunyikan</button></div></div>' +
            '<div class="item-body" data-hl-scope="L8" data-hl-section="pemutihan">' +
                '<p class="subchap-intro">Bahan pengajuan izin / ACC manajemen untuk pemutihan <code>tgl_keluar IS NULL</code> Rawat Jalan <b>Januari&ndash;Agustus 2026</b> (<b>0 PII, 0 No. RM, 0 lintas hari, 0 DML</b>). Aturan baku eksekusi: bila disetujui, dijalankan ke <b>DB Online <code>jasminersj_simrs</code> terlebih dahulu</b> lalu disalin ke DB Lokal.</p>' +
                '<div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:10px;" class="no-print">' +
                    '<button type="button" class="btn btn-warn btn-sm" data-open-pdf="' + esc(pL8Pdf) + '#page=1&view=FitH&navpanes=0" data-open-pdf-title="PDF Siap Cetak: Daftar Pemutihan tgl_keluar RJ Jan-Agu 2026 (0 PII)">&#128196; Pratinjau PDF Siap Cetak</button>' +
                    '<a href="' + esc(pL8Pdf) + '" target="_blank" rel="noopener" class="btn btn-teal btn-sm">&#11015; Unduh PDF Siap Cetak (A4)</a>' +
                    (pL8Csv ? '<a href="' + esc(pL8Csv) + '" target="_blank" rel="noopener" class="btn btn-outline btn-sm">&#128202; Berkas CSV Lengkap (22.441 Baris, Lokal)</a>' : '') +
                '</div>' +
                '<div class="kpi-grid" style="margin-bottom:10px;">' +
                    '<div class="kpi-box ok"><div class="kpi-num">' + fmtNum(pL8.total_pulang_jan_agu || 22441) + '</div><div class="kpi-lbl">PULANG Jan&ndash;Agu 2026 (0 lintas hari)</div></div>' +
                    '<div class="kpi-box info"><div class="kpi-num">' + esc(String(pL8.pct_bukti_asli || 98.0).replace('.', ',')) + '%</div><div class="kpi-lbl">Bukti Asli (' + fmtNum(pL8.total_bukti_asli || 21994) + ' / ' + fmtNum(pL8.total_fallback || 447) + ' fallback)</div></div>' +
                    '<div class="kpi-box warn"><div class="kpi-num">' + fmtNum(pL8.total_transfer_ranap || 3) + '</div><div class="kpi-lbl">Transfer Ranap Dipisah &amp; Dilacak</div></div>' +
                    '<div class="kpi-box"><div class="kpi-num">' + fmtNum(pL8.total_sep_des_ditahan || 2977) + '</div><div class="kpi-lbl">Sep&ndash;Des 2026 Ditahan</div></div>' +
                '</div>' +
                '<div class="intisari-box" style="margin-bottom:10px;"><div class="intisari-title">&#128202; Dasar Validasi Empiris Jam Pulang</div>' + esc(pL8.validasi_empiris || '') + '</div>' +
                '<div class="lamp-block" id="lamp-l8-bulanan"><h4>8A. Ringkasan Per Bulan (Jan&ndash;Agu 2026 Fokus vs Sep&ndash;Des 2026 Ditahan)</h4>' +
                '<div class="table-wrap"><table class="data-table"><thead><tr><th>Periode</th><th>Nama Bulan</th><th style="text-align:right;">Jumlah Record</th><th>Status Tindak Lanjut</th></tr></thead><tbody>' + pL8Months + '</tbody></table></div></div>' +
                '<div class="lamp-block" id="lamp-l8-tier"><h4>8B. Hierarki 8 Tingkat Bukti Penentuan Jam Pulang (<code>usulan_tgl_keluar</code>, Terkunci 1 Hari)</h4>' +
                '<div class="table-wrap"><table class="data-table"><thead><tr><th>Urutan</th><th>Kode Sumber Bukti</th><th style="text-align:right;">Record</th><th style="text-align:right;">Porsi</th><th>Dasar Kolom &amp; Aturan</th></tr></thead><tbody>' + pL8Tiers + '</tbody></table></div></div>' +
                '<div class="lamp-block" id="lamp-l8-transfer"><h4>8C. Pemisahan &amp; Pelacakan Rawat Inap 3 Record <code>TRANSFER KE RAWAT INAP</code> (0 No. RM)</h4>' +
                '<div class="table-wrap"><table class="data-table"><thead><tr><th>No</th><th><code>no_reg</code> RJ</th><th>Tgl Reg RJ</th><th>Ruangan RJ</th><th>Surat Pengantar</th><th>Hasil Pelacakan Rawat Inap</th></tr></thead><tbody>' + pL8Transfers + '</tbody></table></div></div>' +
                '<div class="lamp-block" id="lamp-l8-sample"><h4>8D. Cuplikan Daftar Record (10 Pertama &amp; 10 Terakhir dari 22.441 Baris)</h4>' +
                '<div class="table-wrap"><table class="data-table"><thead><tr><th style="text-align:right;">No</th><th><code>no_reg</code></th><th><code>tgl_reg</code></th><th>Status</th><th>Usulan <code>tgl_keluar</code></th><th>Sumber Bukti</th></tr></thead><tbody>' + pL8SampleHtml + '</tbody></table></div></div>' +
                commentFooterHtml('L8') +
            '</div></article>';

        const intro7 = '<div class="chap-intro"><b>Pengantar Bab 7:</b> Bab lampiran ini menghimpun seluruh data bukti rinci di luar badan naskah utama (Bab 1&ndash;6), mencakup bukti gambar tambahan yang belum ditayangkan pada bab sebelumnya serta tautan unduh PDF (<code>L1</code>), rincian master kosong (<code>L2</code>), peta 15 tabel integrasi beserta periode aktifnya (<code>L3</code>), ringkasan backlog SLA &amp; E-Klaim (<code>L4</code>), arsip keputusan/kebijakan/PRG (<code>L5</code>), arsip lengkap temuan #1&ndash;#50 (<code>L6</code>), bukti forensik dokter IGD/tren bulanan/4 item prioritas (<code>L7</code>), hingga daftar pemutihan <code>tgl_keluar</code> RJ Jan&ndash;Agu 2026 lengkap dengan PDF siap cetak (<code>L8</code>).</div>';

        return intro7 + l1Html + l2Html + l3Html + l4Html + l5Html + l6Html + l7Html + l8Html;
    }

    function renderToc() {
        const d = STATE.data;
        const wrapGroup = (chapId, labelHtml, pctHtml, subLinksHtml) => {
            const collapsed = Boolean(STATE.tocCollapsed[chapId]);
            return '<div class="toc-group' + (collapsed ? ' toc-collapsed' : '') + '" data-toc-group="' + esc(chapId) + '">' +
                '<div class="toc-chap-row" data-toc-chap-row="' + esc(chapId) + '">' +
                    '<button type="button" class="toc-sub-toggle" data-toc-sub="' + esc(chapId) + '" aria-expanded="' + (!collapsed) + '" title="' + (collapsed ? 'Tampilkan sub-bab' : 'Sembunyikan sub-bab') + '">' + (collapsed ? '+' : '&minus;') + '</button>' +
                    '<a class="toc-chap-link" href="#' + esc(chapId) + '" data-toc-chap="' + esc(chapId) + '"><span>' + labelHtml + '</span>' + (pctHtml || '') + '</a>' +
                '</div>' +
                '<div class="toc-sub-list" data-toc-sublist="' + esc(chapId) + '">' + subLinksHtml + '</div>' +
            '</div>';
        };

        const bab1Sub =
            '<a class="toc-sub-link" href="#chap1-sub-1" data-toc-item="chap1-sub-1"><span><b>1.1</b> Latar Belakang &amp; Intisari SE</span></a>' +
            '<a class="toc-sub-link" href="#chap1-sub-2" data-toc-item="chap1-sub-2"><span><b>1.2</b> Rincian Pokok Permintaan SE</span></a>' +
            '<a class="toc-sub-link" href="#chap1-indikator" data-toc-item="chap1-indikator"><span><b>1.3</b> Kondisi &amp; Progres Riil DB (22 Item)</span></a>';

        const makeSub = (arr) => arr.map((it) =>
            '<a class="toc-sub-link" href="#item-' + esc(it.id) + '" data-toc-item="item-' + esc(it.id) + '">' +
                '<span><b>' + esc(it.id) + '</b> ' + esc(it.judul.replace(/^\d+\.\s*/, '').slice(0, 36)) + '</span>' +
                '<span class="toc-pct ' + pctClass(it.pct) + '">' + it.pct + '%</span>' +
            '</a>'
        ).join('');

        const techSub = (d.technical_specs || []).map((t) =>
            '<a class="toc-sub-link" href="#' + esc(t.id) + '" data-toc-item="' + esc(t.id) + '"><span><b>' + esc(t.kode) + '</b> ' + esc(t.judul.replace(/^Detail Teknis\s*/i, '').replace(/`/g, '').slice(0, 36)) + '</span></a>'
        ).join('');

        const docSub =
            '<a class="toc-sub-link" href="#docPanelSe" data-toc-item="docPanelSe" data-cite-doc="se" data-cite-anchor="se-hal1-header"><span>5A. Surat Edaran RS.01.04/D/8399/2026</span></a>' +
            '<a class="toc-sub-link" href="#docPanelNov" data-toc-item="docPanelNov" data-cite-doc="nov" data-cite-anchor="nov-row-1000266393"><span>5B. Data SATUSEHAT Nov 2026 (22 RS)</span></a>' +
            '<a class="toc-sub-link" href="#docPanelBib" data-toc-item="docPanelBib" data-cite-doc="bib" data-cite-anchor="bib-pmk-24-2022"><span>5C. Daftar Pustaka &amp; Sumber Aturan</span></a>';

        const prios6 = ((d.forensic_chapter6 || {}).priority_four) || [];
        const bab6Sub =
            '<a class="toc-sub-link" href="#bab6-klarifikasi-75" data-toc-item="bab6-klarifikasi-75"><span><b>6.1</b> Klarifikasi 75% &amp; 3 Pola &lt;10%</span></a>' +
            '<a class="toc-sub-link" href="#bab6-forensik-igd" data-toc-item="bab6-forensik-igd"><span><b>6.2</b> Forensik IGD &amp; Nama Dokter</span></a>' +
            prios6.map((p) =>
                '<a class="toc-sub-link" href="#prio-' + esc(p.id) + '" data-toc-item="prio-' + esc(p.id) + '">' +
                    '<span><b>' + esc(p.id) + '</b> ' + esc(String(p.judul || '').replace(/^\d+\.\s*/, '').slice(0, 34)) + '</span>' +
                    '<span class="toc-pct fail">' + esc(p.pct) + '%</span>' +
                '</a>'
            ).join('');

        const appSub =
            '<a class="toc-sub-link" href="#lamp-l1" data-toc-item="lamp-l1"><span>L1. Unduhan PDF &amp; Galeri Tambahan</span></a>' +
            '<a class="toc-sub-link" href="#lamp-l2" data-toc-item="lamp-l2"><span>L2. Master Kosong (13 Ruang/Tarif/Lab)</span></a>' +
            '<a class="toc-sub-link" href="#lamp-l3" data-toc-item="lamp-l3"><span>L3. Peta 15 Tabel &amp; Periode Data</span></a>' +
            '<a class="toc-sub-link" href="#lamp-l4" data-toc-item="lamp-l4"><span>L4. Backlog SLA RME &amp; E-Klaim</span></a>' +
            '<a class="toc-sub-link" href="#lamp-l5" data-toc-item="lamp-l5"><span>L5. ADR, KRS-01..15, &amp; Detail PRG</span></a>' +
            '<a class="toc-sub-link" href="#lamp-l6" data-toc-item="lamp-l6"><span>L6. Temuan #1&ndash;#50 SIMRS (Filterable)</span></a>' +
            '<a class="toc-sub-link" href="#lamp-l7" data-toc-item="lamp-l7"><span>L7. Forensik Dokter IGD &amp; 4 Prioritas</span></a>' +
            '<a class="toc-sub-link" href="#lamp-l8" data-toc-item="lamp-l8"><span>L8. Pemutihan tgl_keluar RJ (22.441 + PDF)</span></a>';

        $('tocNav').innerHTML =
            '<div class="toc-group"><div class="toc-chap-row"><a class="toc-chap-link" href="dashboard.html" title="Buka Halaman Mandiri Dashboard Progres 16 Poin"><span>&#128202; Dashboard Progres 16 Poin &#8599;</span><span class="toc-pct ok">6+10</span></a></div></div>' +
            wrapGroup('chap-1', 'Bab 1. Pendahuluan &amp; Kondisi', '<span class="toc-pct warn">75%</span>', bab1Sub) +
            wrapGroup('chap-2', 'Bab 2. Kelompok 6 Poin (Modul)', '<span class="toc-pct warn">6</span>', makeSub(d.six_modules || [])) +
            wrapGroup('chap-3', 'Bab 3. Kelompok 10 Poin (Resource)', '<span class="toc-pct fail">10+2</span>', makeSub(d.ten_resources || [])) +
            wrapGroup('chap-4', 'Bab 4. Rincian Detail Teknis', '<span class="toc-pct">7</span>', techSub) +
            wrapGroup('chap-5', 'Bab 5. Rujukan &amp; Daftar Pustaka', '<span class="toc-pct ok">3 Tab</span>', docSub) +
            wrapGroup('chap-6', 'Bab 6. Analisis &lt;10% &amp; 4 Prioritas', '<span class="toc-pct fail">F1-F4</span>', bab6Sub) +
            wrapGroup('chap-7', 'Bab 7. Lampiran Pendukung', '<span class="toc-pct">L1-L8</span>', appSub);
    }

    function buildDashboard16Html(d) {
        const d16 = (d.live_summary && d.live_summary.dashboard_16) || null;
        if (!d16 || !Array.isArray(d16.items) || !d16.items.length) return '';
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
        const itemCards = d16.items.map((it, idx) => {
            const pBef = Math.max(0, Math.min(100, Number(it.pct_sebelum || 0)));
            const pReal = Math.max(0, Math.min(100, Number(it.pct_real !== undefined ? it.pct_real : (it.pct_sekarang || 0))));
            const pProj = Math.max(0, Math.min(100, Number(it.pct_proyeksi !== undefined ? it.pct_proyeksi : (it.pct_sekarang || 0))));
            const grpLbl = it.group === 'modul' ? '6 Modul' : '10 Resource';
            return '<article class="dash16-item-card" data-d16-group="' + esc(it.group) + '" data-d16-anchor="' + esc(it.anchor) + '" title="Klik kartu untuk melompat ke detail ' + esc(it.id) + '">' +
                '<div>' +
                    '<div class="dash16-icard-top"><div class="dash16-icard-left"><span class="dash16-icard-no">#' + Number(it.no || (idx + 1)) + '</span><span class="item-code-pill">' + esc(it.id) + '</span><span class="dash16-grp-tag ' + esc(it.group) + '">' + grpLbl + '</span></div></div>' +
                    '<div class="dash16-icard-title" style="margin-top:5px;">' + esc(it.judul) + '</div>' +
                '</div>' +
                '<div class="dash16-tri-pills">' +
                    '<div class="dash16-tri-pill"><span>Awal</span>' + pBef + '%</div>' +
                    '<div class="dash16-tri-pill real"><span>Real</span>' + pReal + '%</div>' +
                    '<div class="dash16-tri-pill proj"><span>Proyeksi</span>' + pProj + '%</div>' +
                '</div>' +
                '<div class="dash16-dual-wrap">' +
                    '<div class="dash16-dual-row"><span style="width:40px;">Awal</span><div class="dash16-dual-track"><div class="dash16-dual-before" style="width:' + pBef + '%;"></div></div></div>' +
                    '<div class="dash16-dual-row"><span style="width:40px; color:#1d4ed8;">Real</span><div class="dash16-dual-track"><div class="dash16-dual-real" style="width:' + pReal + '%;"></div></div></div>' +
                    '<div class="dash16-dual-row"><span style="width:40px; color:#047857;">Proy</span><div class="dash16-dual-track"><div class="dash16-dual-proj" style="width:' + pProj + '%;"></div></div></div>' +
                '</div>' +
                '<div class="dash16-icard-status">' + esc(it.card_status || it.pct_label || '') + '</div>' +
            '</article>';
        }).join('');
        const rows = d16.items.map((it, idx) => {
            const pBef = Math.max(0, Math.min(100, Number(it.pct_sebelum || 0)));
            const pReal = Math.max(0, Math.min(100, Number(it.pct_real !== undefined ? it.pct_real : (it.pct_sekarang || 0))));
            const pProj = Math.max(0, Math.min(100, Number(it.pct_proyeksi !== undefined ? it.pct_proyeksi : (it.pct_sekarang || 0))));
            const grpLbl = it.group === 'modul' ? '6 Modul Wajib' : '10 Resource FHIR';
            return '<tr class="dash16-row" data-d16-group="' + esc(it.group) + '" data-d16-anchor="' + esc(it.anchor) + '" title="Klik untuk melompat ke detail ' + esc(it.id) + '">' +
                '<td style="text-align:center; font-weight:800;">' + Number(it.no || (idx + 1)) + '</td>' +
                '<td><div><span class="item-code-pill">' + esc(it.id) + '</span> <b>' + esc(it.judul) + '</b></div>' +
                    '<div class="dash16-item-meta"><span class="dash16-grp-tag ' + esc(it.group) + '">' + grpLbl + '</span>' + (it.item_dimaksud ? '<span class="dash16-item-spec">' + esc(it.item_dimaksud) + '</span>' : '') + '</div>' +
                    (it.cakupan_terkait ? '<div class="dash16-item-rel">&#128279; ' + esc(it.cakupan_terkait) + '</div>' : '') +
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
        return '<section class="dash16-card" id="dashboard-16" data-hl-scope="DASH16">' +
            '<div class="dash16-head">' +
                '<div>' +
                    '<h2 class="dash16-title">Dashboard Progres Keseluruhan 16 Poin Wajib (6 Modul + 10 Resource FHIR)</h2>' +
                    '<div class="dash16-sub">Perbandingan 3 nilai (Awal vs Real DB Online vs Proyeksi Sekarang) &bull; Diperbarui: <b>' + esc(d16.updated_at || '-') + '</b> &bull; Klik item untuk membuka detail lengkap</div>' +
                '</div>' +
                '<div class="dash16-filter-bar no-print">' +
                    '<button type="button" class="tab-btn active" data-d16-filter="all">Semua (16)</button>' +
                    '<button type="button" class="tab-btn" data-d16-filter="modul">6 Modul (M1&ndash;M6)</button>' +
                    '<button type="button" class="tab-btn" data-d16-filter="resource">10 Resource (R1&ndash;R10)</button>' +
                '</div>' +
            '</div>' +
            overallHtml +
            '<div class="dash16-cards-grid" style="margin:10px 0 12px;">' + itemCards + '</div>' +
            '<div class="dash16-note">&#8505; ' + esc(d16.note_policy || '') + '</div>' +
            '<div class="table-wrap"><table class="data-table" id="dash16Table">' +
                '<thead><tr><th style="width:4%; text-align:center;">No</th><th style="width:20%;">Kode &amp; Rincian Item Wajib</th><th style="width:5%; text-align:right;">% Awal</th><th style="width:15%;">Progres (Awal / Real / Proy)</th><th style="width:22%;">Alasan Belum Bisa Sinkron (Bahasa Awam)</th><th style="width:16%;">Penyebab Sebelumnya</th><th style="width:18%;">Volume Progres Sekarang &amp; Sisa</th></tr></thead>' +
                '<tbody>' + rows + '</tbody>' +
            '</table></div>' +
        '</section>';
    }

    function renderAll() {
        const d = STATE.data;
        const m = d.meta || {};
        STATE.renderedImgKeys = new Set();
        $('tbMetaSub').textContent = 'Kode ' + (m.fasyankes_code || '1000266393') + ' • Sync: ' + (m.generated_at || '-') + ' • 0 PII';

        $('heroBanner').innerHTML =
            '<div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:10px;">' +
                '<div>' +
                    '<h1 style="margin:0 0 4px; font-size:20px; color:#0f172a;">' + esc(m.title) + '</h1>' +
                    '<div style="font-size:12.5px; color:#475569;">' + esc(m.subtitle) + ' &bull; Terakhir diperbarui: <b>' + esc(m.generated_at) + '</b></div>' +
                '</div>' +
                '<span class="badge badge-fail">Batas Peralihan: 31 Des 2026 &rarr; Efektif 1 Jan 2027</span>' +
            '</div>' +
            '<div class="kpi-grid">' +
                '<div class="kpi-box info"><div class="kpi-num">75% &rarr; 100%</div><div class="kpi-lbl">Capaian Rapor Nov 2026</div></div>' +
                '<div class="kpi-box warn"><div class="kpi-num">6 Modul Wajib</div><div class="kpi-lbl">Daftar Isi Kelompok 6 Poin</div></div>' +
                '<div class="kpi-box fail"><div class="kpi-num">10 Resource FHIR</div><div class="kpi-lbl">4 Resource Masih 0 di Nov 2026</div></div>' +
                '<div class="kpi-box"><div class="kpi-num">3 Tab Rujukan &amp; Pustaka</div><div class="kpi-lbl">SE, Nov 2026, Pustaka, Bab 6 &amp; L1–L8</div></div>' +
            '</div>';

        const dash16Html = buildDashboard16Html(d);

        const intro2 = '<div class="chap-intro"><b>Pengantar Bab 2:</b> Menindaklanjuti kewajiban pada Sub-bab 1.2 mengenai integrasi 6 modul inti SIMRS, bab ini membahas satu per satu tingkat kesiapan 6 modul wajib (<code>M1&ndash;M6</code>) lengkap dengan bukti empiris Non-Teknis &amp; Teknis, unit terdampak, dampak akreditasi/klaim, serta rencana solusi dan tahapannya.</div>';
        const intro3 = '<div class="chap-intro"><b>Pengantar Bab 3:</b> Melanjutkan pembahasan tingkat modul pada Bab 2, bab ini mengaudit kelengkapan pengiriman per jenis data klinis berstandar HL7 FHIR (10 Resource wajib 100% beserta penunjang <code>ImagingStudy</code>, kepatuhan SSRME/SSM, serta sinkronisasi E-Klaim JKN dan kepatuhan sistem pada <code>R1&ndash;R12</code>).</div>';

        const ch1 = buildChapterShell('chap-1', 'Bab 1 — Pendahuluan: Intisari Surat Edaran, Pokok Permintaan, & Kondisi Riil SIMRS', 'Sub-bab 1.1 Intisari SE RS.01.04/D/8399/2026, 1.2 Pemetaan Pokok Permintaan, & 1.3 Baseline 75% Live DB', buildChapter1Html(d), false);
        const ch2 = buildChapterShell('chap-2', 'Bab 2 — Kelompok Permintaan 6 Poin (6 Modul Wajib Terintegrasi)', 'SE Dirjen Keslan RS.01.04/D/8399/2026 Hal. 2 Angka 2.a.1 • Bukti, Bagian Terkait, Dampak, Solusi, & Tahapan', intro2 + (d.six_modules || []).map(buildStructuredPointCardHtml).join(''), false);
        const ch3 = buildChapterShell('chap-3', 'Bab 3 — Kelompok Permintaan 10 Poin (10 Resource FHIR 100%) & Kewajiban RME / E-Klaim', 'SE Dirjen Keslan RS.01.04/D/8399/2026 Hal. 2–5 • Sitasi langsung ke pasal & data Nov 2026', intro3 + (d.ten_resources || []).map(buildStructuredPointCardHtml).join(''), false);
        const ch4 = buildChapterShell('chap-4', 'Bab 4 — Strategi Eksekusi & Rincian Detail Teknis Pengerjaan Solusi (T1–T7)', 'Spesifikasi pemrograman, file target, perbaikan array Service_integrasi.php, OOP Service, SQL COLLATE, & batas Track 2 PHP 8.4', buildChapter4TechHtml(d), false);
        const ch5 = buildChapterShell('chap-5', 'Bab 5 — Dokumen Rujukan Utuh & Daftar Pustaka Resmi (5A, 5B, & 5C)', 'Menampilkan Surat Edaran, Data SATUSEHAT Nov 2026, serta Daftar Pustaka Regulasi/Standar FHIR/PHP 8.4 dalam 3 tab', buildChapter5DocsHtml(d), false);
        const ch6 = buildChapterShell('chap-6', 'Bab 6 — Analisis Forensik Capaian <10%, Alur IGD, & Fokus 4 Item Prioritas (F1–F4)', 'Klarifikasi 75%, nama 5 dokter IGD tanpa Nomor IHS, tren bulanan Jan–Des 2026, & alur percepatan Tindakan, Lab Specimen, Laporan Diagnostik, serta Alergi', buildChapter6ForensicHtml(d), false);
        const ch7 = buildChapterShell('chap-7', 'Bab 7 — Lampiran Pendukung Lengkap (L1–L8): Bukti Tambahan, Master Kosong, PRG, KRS, Temuan #1–#50, Forensik, & Pemutihan RJ', 'Data pendukung terverifikasi 0-PII di luar ringkasan utama', buildChapter7AppendicesHtml(d), false);

        $('chaptersRoot').innerHTML = ch1 + ch2 + ch3 + ch4 + ch5 + ch6 + ch7;
        renderToc();
        linkInlineEvidenceInChapters();
        renderAllCommentSlots();
        initInteractiveHighlighter();
        applyToggleBodyClasses();
        bindDynamicEvents();
        assignFigureNumbers();
        updateScrollSpyNow();

        const initHash = String(global.location.hash || '').replace(/^#/, '').trim();
        if (initHash === 'dashboard-16') {
            global.location.replace('dashboard.html');
            return;
        }
        if (initHash && $(initHash)) {
            const targetEl = $(initHash);
            const chapEl = targetEl.closest('.chapter-sec');
            setTimeout(() => flashAndScrollTo(targetEl, initHash, chapEl ? chapEl.id : ''), 90);
        }

        if (urlParams.get('view') === 'cetak' && STATE.reportView) {
            enterReportPreview(false);
        }
    }

    function initReportViewController() {
        if (STATE.reportView || typeof global.SimrsSatusehatReportView !== 'function') return;
        STATE.reportView = new global.SimrsSatusehatReportView({
            containerId: 'reportPrintRoot',
            pageStyleId: 'rptPageStyle',
            getData: () => STATE.data,
            getState: () => STATE,
            setAudMode: (m) => {
                STATE.audMode = m || 'all';
                document.body.classList.toggle('aud-nonteknis', STATE.audMode === 'nonteknis');
                document.body.classList.toggle('aud-teknis', STATE.audMode === 'teknis');
                document.body.classList.toggle('sb-aud-nonteknis', STATE.audMode === 'nonteknis');
                document.body.classList.toggle('sb-aud-teknis', STATE.audMode === 'teknis');
                if ($('selAudMode')) $('selAudMode').value = STATE.audMode;
            },
            loadComments: () => loadJsonLs(LS_CMT_KEY, []),
            loadHighlights: () => loadJsonLs(LS_HL_KEY, []),
            hlAdapter: createLocalHighlighterAdapter(),
            openImgLightbox: (src, title, cap) => openLightbox(src, title, cap),
            onAfterExit: () => {
                applyToggleBodyClasses();
                renderAllCommentSlots();
                initInteractiveHighlighter();
                global.requestAnimationFrame(updateScrollSpyNow);
            }
        });
    }

    function enterReportPreview(fromCtrlP) {
        initReportViewController();
        if (!STATE.reportView) {
            if (!fromCtrlP) global.print();
            return;
        }
        if (STATE.highlighter && typeof STATE.highlighter.destroy === 'function') {
            STATE.highlighter.destroy();
            STATE.highlighter = null;
        }
        STATE.reportView.enter(Boolean(fromCtrlP));
    }

    // ---- Left TOC Active Sync & Scroll-Spy ----
    function syncTocHighlight(subId, chapId, scrollToc) {
        const nav = $('tocNav');
        const sidebar = $('tocSidebar');
        if (!nav) return;

        nav.querySelectorAll('.toc-chap-row.toc-active').forEach((el) => el.classList.remove('toc-active'));
        nav.querySelectorAll('.toc-sub-link.toc-active').forEach((el) => el.classList.remove('toc-active'));

        let activeSubEl = null;
        if (subId) {
            activeSubEl = nav.querySelector('.toc-sub-link[data-toc-item="' + CSS.escape(subId) + '"]');
            if (activeSubEl) activeSubEl.classList.add('toc-active');
        }
        const resolvedChap = chapId || (activeSubEl && activeSubEl.closest('.toc-group') ? activeSubEl.closest('.toc-group').getAttribute('data-toc-group') : '') || STATE.activeChapId;
        if (resolvedChap) {
            const chapRow = nav.querySelector('.toc-chap-row[data-toc-chap-row="' + CSS.escape(resolvedChap) + '"]');
            if (chapRow) chapRow.classList.add('toc-active');
            STATE.activeChapId = resolvedChap;
        }
        STATE.activeSubId = subId || '';

        if (scrollToc !== false && sidebar && !sidebar.classList.contains('collapsed')) {
            const focusEl = (activeSubEl && activeSubEl.offsetParent !== null)
                ? activeSubEl
                : nav.querySelector('.toc-chap-row[data-toc-chap-row="' + CSS.escape(resolvedChap) + '"]');
            if (focusEl && focusEl.offsetParent !== null) {
                const sbRect = sidebar.getBoundingClientRect();
                const elRect = focusEl.getBoundingClientRect();
                if (elRect.top < sbRect.top + 48 || elRect.bottom > sbRect.bottom - 14) {
                    const delta = elRect.top - sbRect.top - (sidebar.clientHeight * 0.42);
                    sidebar.scrollTop += delta;
                }
            }
        }
    }

    function updateScrollSpyNow() {
        const topbar = $('topToolbar');
        const headerBottom = topbar ? Math.round(topbar.getBoundingClientRect().bottom) : 96;
        const zoneTop = headerBottom + 8;
        const zoneBottom = Math.min(
            global.innerHeight - 16,
            zoneTop + Math.max(240, (global.innerHeight - zoneTop) * 0.56)
        );
        const targets = Array.from(document.querySelectorAll('#chaptersRoot [data-toc-target]'))
            .filter((el) => el.offsetParent !== null);

        let chosenSub = '';
        let chosenChap = '';
        let bestOverlap = -1;
        let bestDist = Infinity;

        targets.forEach((el) => {
            const rect = el.getBoundingClientRect();
            if (rect.height === 0) return;
            const ov = Math.max(0, Math.min(rect.bottom, zoneBottom) - Math.max(rect.top, zoneTop));
            const dist = Math.abs(rect.top - zoneTop);
            if (ov > bestOverlap + 4 || (Math.abs(ov - bestOverlap) <= 4 && dist < bestDist)) {
                bestOverlap = ov;
                bestDist = dist;
                chosenSub = el.getAttribute('data-toc-target') || '';
                chosenChap = el.getAttribute('data-toc-chap') || '';
            }
        });

        // Edge case: sudah mentok paling bawah dokumen -> sorot item terakhir yang tampak
        const docH = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
        if ((global.scrollY + global.innerHeight) >= docH - 12 && targets.length) {
            for (let i = targets.length - 1; i >= 0; i--) {
                const r = targets[i].getBoundingClientRect();
                if (r.top < global.innerHeight - 24 && r.bottom > headerBottom) {
                    chosenSub = targets[i].getAttribute('data-toc-target') || '';
                    chosenChap = targets[i].getAttribute('data-toc-chap') || '';
                    break;
                }
            }
        }

        // Cek apakah sedang berada di dalam Bab 5 (5A / 5B)
        const chaps = Array.from(document.querySelectorAll('#chaptersRoot .chapter-sec'))
            .filter((c) => c.offsetParent !== null);
        let activeChapEl = null;
        let bestChapOv = 0;
        chaps.forEach((c) => {
            const r = c.getBoundingClientRect();
            const cov = Math.max(0, Math.min(r.bottom, zoneBottom) - Math.max(r.top, zoneTop));
            if (cov > bestChapOv) {
                bestChapOv = cov;
                activeChapEl = c;
            }
        });
        if (!chosenSub && activeChapEl) {
            chosenChap = activeChapEl.id;
        }
        if (activeChapEl && activeChapEl.id === 'chap-5' && !chosenSub) {
            chosenChap = 'chap-5';
            const pSe = $('docPanelSe');
            const pNov = $('docPanelNov');
            const pBib = $('docPanelBib');
            const ov = (el) => {
                if (!el || el.classList.contains('hidden')) return -1;
                const r = el.getBoundingClientRect();
                return Math.max(0, Math.min(r.bottom, zoneBottom) - Math.max(r.top, zoneTop));
            };
            const scores = [
                { id: 'docPanelSe', v: ov(pSe) },
                { id: 'docPanelNov', v: ov(pNov) },
                { id: 'docPanelBib', v: ov(pBib) }
            ].sort((a, b) => b.v - a.v);
            chosenSub = scores[0].v >= 0 ? scores[0].id : 'docPanelSe';
        }
        if (chosenChap === 'chap-5' && !chosenSub) {
            chosenSub = (STATE.docTab === 'nov') ? 'docPanelNov' : (STATE.docTab === 'bib' ? 'docPanelBib' : 'docPanelSe');
        }
        syncTocHighlight(chosenSub, chosenChap, true);
    }

    function onWindowScrollSpy() {
        if (Date.now() < STATE.spyLockUntil) return;
        if (STATE.spyRafPending) return;
        STATE.spyRafPending = true;
        global.requestAnimationFrame(() => {
            STATE.spyRafPending = false;
            updateScrollSpyNow();
        });
    }

    function syncToggleAllChapsBtn() {
        const btn = $('btnToggleAllChaps');
        if (!btn) return;
        const chaps = Array.from(document.querySelectorAll('.chapter-sec'));
        const allCollapsed = chaps.length > 0 && chaps.every((c) => c.classList.contains('is-collapsed'));
        btn.setAttribute('data-all-collapsed', allCollapsed ? '1' : '0');
        btn.textContent = allCollapsed ? 'Buka Semua Bab' : 'Tutup Semua Bab';
    }

    function syncSePdfPage(pageNum) {
        const p = Math.max(1, Math.min(6, parseInt(pageNum, 10) || 1));
        STATE.sePdfPage = p;
        const frame = $('pdfViewerSe');
        if (frame) {
            const base = frame.getAttribute('data-base-url') || 'assets/docs/SuratEdaranDJKeslan-20261204.pdf';
            const nextSrc = base + '#page=' + p + '&view=FitH&navpanes=0';
            if (frame.getAttribute('src') !== nextSrc && frame.parentNode) {
                const clone = frame.cloneNode(false);
                clone.setAttribute('src', nextSrc);
                frame.parentNode.replaceChild(clone, frame);
            }
        }
        const lbl = $('sePdfCurPageLbl');
        if (lbl) lbl.textContent = '(Hal. ' + p + ')';
        document.querySelectorAll('.pdf-pg-btn[data-pdf-page]').forEach((b) => {
            b.classList.toggle('active', parseInt(b.getAttribute('data-pdf-page'), 10) === p);
        });
    }

    function resolveSePageFromAnchor(anchorId) {
        const m = String(anchorId || '').match(/hal(\d)/i);
        return m ? parseInt(m[1], 10) : 1;
    }

    function openPdfLightbox(url, title) {
        const modal = $('pdfLightbox');
        const frame = $('pdfLbFrame');
        if (!modal || !frame) return;
        frame.setAttribute('src', url || 'about:blank');
        if ($('pdfLbTitle')) $('pdfLbTitle').textContent = title || 'Pratinjau Dokumen PDF Resmi (0 PII)';
        if ($('btnPdfOpenNew')) $('btnPdfOpenNew').setAttribute('href', String(url || '#').split('#')[0]);
        modal.classList.remove('hidden');
    }

    function renderRefReturnUi() {
        const wrap = $('refReturnWrap');
        const lbl = $('refReturnLabel');
        if (!wrap || !lbl) return;
        if (!STATE.refReturnStack.length) {
            wrap.classList.add('hidden');
            return;
        }
        const top = STATE.refReturnStack[STATE.refReturnStack.length - 1];
        lbl.textContent = top.label || 'Kembali ke Item Asal';
        wrap.classList.remove('hidden');
    }

    function pushRefReturnOrigin(triggerEl) {
        if (!triggerEl || !triggerEl.closest || !triggerEl.closest('#chaptersRoot')) return;
        const bibCard = triggerEl.closest('.bib-card');
        const krsCard = triggerEl.closest('[id^="lamp-l5-krs-"]');
        const prgCard = triggerEl.closest('[id^="lamp-l5-prg-"]');
        const temCard = triggerEl.closest('.tem-row-card[id^="lamp-l6-tem-"]');
        const phaseAcc = triggerEl.closest('.phase-acc');
        const card = triggerEl.closest('.item-card');
        const subBlock = krsCard || prgCard || temCard || bibCard || phaseAcc || card || triggerEl.closest('[data-toc-target]');
        const chap = triggerEl.closest('.chapter-sec');
        let codeTxt = '';
        if (krsCard) {
            const b = krsCard.querySelector('.badge');
            codeTxt = b ? b.textContent.trim() : krsCard.id.replace('lamp-l5-krs-', '');
        } else if (bibCard) {
            const b = bibCard.querySelector('.bib-kode-pill');
            codeTxt = b ? b.textContent.trim() : bibCard.id;
        } else if (temCard) {
            const b = temCard.querySelector('.item-code-pill');
            codeTxt = b ? b.textContent.trim() : temCard.id;
        } else if (prgCard) {
            const b = prgCard.querySelector('.item-code-pill');
            codeTxt = b ? b.textContent.trim() : prgCard.id;
        } else if (phaseAcc) {
            const b = phaseAcc.querySelector('.phase-kode-pill');
            codeTxt = b ? b.textContent.trim() : phaseAcc.id;
        } else {
            const codeEl = card ? card.querySelector('.item-code-pill') : (subBlock ? subBlock.querySelector('.subchap-num') : null);
            codeTxt = codeEl ? codeEl.textContent.trim() : (chap ? chap.id.toUpperCase() : 'Item');
        }
        const trigTxt = (triggerEl.textContent || '').trim().replace(/\s+/g, ' ').replace(/^[\u2197\s]+/, '').replace(/[\u2197\s]+$/, '').slice(0, 26);
        const label = 'Kembali ke ' + codeTxt + (trigTxt && trigTxt !== codeTxt ? ' (' + trigTxt + ')' : '');
        const tocCard = triggerEl.closest('[data-toc-target]');
        STATE.refReturnStack.push({
            triggerEl,
            cardId: subBlock ? subBlock.id : '',
            tocSubId: tocCard ? (tocCard.getAttribute('data-toc-target') || tocCard.id) : (bibCard ? 'docPanelBib' : (subBlock ? subBlock.id : '')),
            chapId: chap ? chap.id : '',
            scrollY: Math.round(global.scrollY || 0),
            label
        });
        if (STATE.refReturnStack.length > 12) STATE.refReturnStack.shift();
        renderRefReturnUi();
    }

    function popAndReturnOrigin() {
        if (!STATE.refReturnStack.length) return;
        const origin = STATE.refReturnStack.pop();
        renderRefReturnUi();
        const originCard = origin.cardId ? $(origin.cardId) : null;
        const restoreEl = (origin.triggerEl && origin.triggerEl.isConnected)
            ? origin.triggerEl
            : (originCard || $(origin.chapId));
        if (!restoreEl) return;
        ensureElementVisible(restoreEl);
        STATE.spyLockUntil = Date.now() + 550;
        syncTocHighlight(origin.tocSubId, origin.chapId, true);

        const hlEl = (origin.triggerEl && origin.triggerEl.isConnected) ? origin.triggerEl : (originCard || restoreEl);
        document.querySelectorAll('.is-ref-target, .cite-flash-target').forEach((el) => el.classList.remove('is-ref-target', 'cite-flash-target'));
        hlEl.classList.remove('cite-flash-target');
        void hlEl.offsetWidth;
        hlEl.classList.add('is-ref-target', 'cite-flash-target');

        global.requestAnimationFrame(() => {
            global.scrollTo({ top: Math.max(0, origin.scrollY), behavior: 'instant' });
            const topbar = $('topToolbar');
            const topH = (topbar ? Math.round(topbar.getBoundingClientRect().bottom) : 100) + 12;
            const r = restoreEl.getBoundingClientRect();
            if (r.top < topH || r.bottom > global.innerHeight - 20) {
                scrollToRefTarget(restoreEl, { skipSpyUpdate: true });
            }
        });
    }

    // ---- Expand Helpers & Citation Jump ----
    function ensureElementVisible(el) {
        if (!el) return;
        const chap = el.closest('.chapter-sec');
        if (chap && chap.id === 'chap-7' && !STATE.showLampiran) {
            STATE.showLampiran = true;
            persistPrefs();
            applyToggleBodyClasses();
        }
        if (chap && chap.classList.contains('is-collapsed')) {
            chap.classList.remove('is-collapsed');
            const btn = chap.querySelector('[data-chap-toggle]');
            if (btn) btn.innerHTML = '&minus; Sembunyikan Bab';
        }
        const docPanel = el.closest('#docPanelSe, #docPanelNov, #docPanelBib');
        if (docPanel && docPanel.classList.contains('hidden')) {
            const targetMode = (docPanel.id === 'docPanelNov') ? 'nov' : (docPanel.id === 'docPanelBib' ? 'bib' : 'se');
            STATE.docTab = targetMode;
            const pSe = $('docPanelSe');
            const pNov = $('docPanelNov');
            const pBib = $('docPanelBib');
            if (pSe) pSe.classList.toggle('hidden', targetMode !== 'se');
            if (pNov) pNov.classList.toggle('hidden', targetMode !== 'nov');
            if (pBib) pBib.classList.toggle('hidden', targetMode !== 'bib');
            document.querySelectorAll('[data-doc-tab]').forEach((tb) => {
                tb.classList.toggle('active', tb.getAttribute('data-doc-tab') === targetMode);
            });
        }
        const bibCard = el.closest('.bib-card.hidden');
        if (bibCard) {
            const allBibBtn = document.querySelector('[data-bib-filter="all"]');
            if (allBibBtn) allBibBtn.click();
        }
        const temCard = el.closest('.tem-row-card.hidden');
        if (temCard) {
            const allBtn = document.querySelector('[data-tem-filter="all"]');
            if (allBtn) allBtn.click();
        }
        const card = el.closest('.item-card');
        if (card && card.classList.contains('card-collapsed')) {
            card.classList.remove('card-collapsed');
            const btn = card.querySelector('[data-card-toggle]');
            if (btn) {
                btn.innerHTML = '&minus; Sembunyikan';
                btn.setAttribute('aria-expanded', 'true');
            }
        }
        const phaseAcc = el.closest('.phase-acc');
        if (phaseAcc && phaseAcc.classList.contains('is-collapsed')) {
            phaseAcc.classList.remove('is-collapsed');
            const pBtn = phaseAcc.querySelector('[data-phase-toggle]');
            if (pBtn) {
                pBtn.innerHTML = '&minus; Sembunyikan Fase';
                pBtn.setAttribute('aria-expanded', 'true');
            }
        }
        syncToggleAllChapsBtn();
    }

    function expandTocGroupIfHidden(chapId) {
        if (!chapId) return;
        const grp = document.querySelector('.toc-group[data-toc-group="' + CSS.escape(chapId) + '"]');
        if (grp && grp.classList.contains('toc-collapsed')) {
            grp.classList.remove('toc-collapsed');
            STATE.tocCollapsed[chapId] = false;
            persistPrefs();
            const btn = grp.querySelector('[data-toc-sub]');
            if (btn) {
                btn.innerHTML = '&minus;';
                btn.setAttribute('aria-expanded', 'true');
            }
        }
    }

    function scrollToRefTarget(targetEl, opts) {
        if (!targetEl) return;
        const alignNow = () => {
            const topbar = $('topToolbar');
            const topH = (topbar ? Math.round(topbar.getBoundingClientRect().bottom) : 100) + 14;
            const wrap = targetEl.closest('.table-wrap');
            if (wrap && wrap.scrollWidth > wrap.clientWidth) {
                const tRect = targetEl.getBoundingClientRect();
                const wRect = wrap.getBoundingClientRect();
                if (targetEl.tagName === 'TD' || tRect.width <= wrap.clientWidth) {
                    const desiredLeft = wrap.scrollLeft + (tRect.left - wRect.left) - Math.max(24, (wrap.clientWidth - tRect.width) / 2);
                    wrap.scrollLeft = Math.max(0, desiredLeft);
                } else {
                    wrap.scrollLeft = 0;
                }
            }
            const rect = targetEl.getBoundingClientRect();
            const availH = Math.max(220, global.innerHeight - topH - 24);
            const isBlockSection = targetEl.matches('section.chapter-sec, article.item-card, .se-clause-card, .lamp-block, .tem-row-card, .table-wrap');
            let desiredY;
            if (isBlockSection || rect.height >= availH) {
                desiredY = global.scrollY + rect.top - topH;
            } else {
                const padTop = Math.min(110, Math.max(16, (availH - rect.height) * 0.25));
                desiredY = global.scrollY + rect.top - topH - padTop;
            }
            global.scrollTo({ top: Math.max(0, Math.round(desiredY)), behavior: 'instant' });
        };

        if (STATE.refScrollTimer) {
            clearTimeout(STATE.refScrollTimer);
            STATE.refScrollTimer = null;
        }
        global.requestAnimationFrame(() => {
            alignNow();
            STATE.refScrollTimer = setTimeout(() => {
                STATE.refScrollTimer = null;
                alignNow();
                if (!opts || !opts.skipSpyUpdate) updateScrollSpyNow();
            }, 60);
        });
    }

    function flashAndScrollTo(targetEl, tocSubId, tocChapId) {
        if (!targetEl) return;
        ensureElementVisible(targetEl);
        const subCard = targetEl.closest('[data-toc-target]');
        const resolvedSub = tocSubId || (subCard ? subCard.getAttribute('data-toc-target') : '') || targetEl.id;
        const chapEl = targetEl.closest('.chapter-sec');
        const resolvedChap = tocChapId || (chapEl ? chapEl.id : '');
        if (resolvedChap) expandTocGroupIfHidden(resolvedChap);
        STATE.spyLockUntil = Date.now() + 550;
        syncTocHighlight(resolvedSub, resolvedChap, true);

        document.querySelectorAll('.is-ref-target, .cite-flash-target').forEach((el) => el.classList.remove('is-ref-target', 'cite-flash-target'));
        targetEl.classList.remove('cite-flash-target');
        void targetEl.offsetWidth;
        targetEl.classList.add('is-ref-target', 'cite-flash-target');
        scrollToRefTarget(targetEl, { skipSpyUpdate: true });
    }

    function jumpToCitation(docType, anchorId) {
        const chap5 = $('chap-5');
        if (chap5 && chap5.classList.contains('is-collapsed')) {
            chap5.classList.remove('is-collapsed');
            const btn = chap5.querySelector('[data-chap-toggle]');
            if (btn) btn.innerHTML = '&minus; Sembunyikan Bab';
        }
        if (docType === 'se' || docType === 'nov' || docType === 'bib') {
            STATE.docTab = docType;
            const pSe = $('docPanelSe');
            const pNov = $('docPanelNov');
            const pBib = $('docPanelBib');
            if (pSe) pSe.classList.toggle('hidden', docType !== 'se');
            if (pNov) pNov.classList.toggle('hidden', docType !== 'nov');
            if (pBib) pBib.classList.toggle('hidden', docType !== 'bib');
            document.querySelectorAll('[data-doc-tab]').forEach((tb) => {
                tb.classList.toggle('active', tb.getAttribute('data-doc-tab') === STATE.docTab);
            });
            if (docType === 'se') {
                syncSePdfPage(resolveSePageFromAnchor(anchorId));
            }
        }
        const subId = (docType === 'nov') ? 'docPanelNov' : (docType === 'bib' ? 'docPanelBib' : 'docPanelSe');
        const target = $(anchorId);
        if (target) flashAndScrollTo(target, subId, 'chap-5');
    }

    function jumpToPortalTarget(targetId) {
        if (!targetId) return;
        const target = $(targetId);
        if (!target) return;
        const inBib = target.closest('#docPanelBib');
        const inSe = target.closest('#docPanelSe');
        const inNov = target.closest('#docPanelNov');
        if (inSe || inNov || inBib) {
            const docType = inNov ? 'nov' : (inBib ? 'bib' : 'se');
            jumpToCitation(docType, targetId);
            return;
        }
        const chap = target.closest('.chapter-sec');
        if (chap && chap.id === 'chap-7') {
            jumpToLampiran(targetId);
            return;
        }
        const phaseAcc = target.closest('.phase-acc');
        const card = target.closest('.item-card');
        const subId = (card && card.getAttribute('data-toc-target'))
            || (phaseAcc && phaseAcc.getAttribute('data-toc-target'))
            || target.getAttribute('data-toc-target')
            || (targetId.startsWith('chap1-ind-') ? 'chap1-indikator' : targetId);
        flashAndScrollTo(target, subId, chap ? chap.id : '');
    }

    function jumpToLampiran(anchorId) {
        if (!anchorId) return;
        const target = $(anchorId);
        if (!target) return;
        if (!STATE.showLampiran && anchorId.startsWith('lamp-')) {
            STATE.showLampiran = true;
            persistPrefs();
            applyToggleBodyClasses();
        }
        if (anchorId.startsWith('lamp-l6-tem-') && target.classList.contains('hidden')) {
            const allBtn = document.querySelector('[data-tem-filter="all"]');
            if (allBtn) allBtn.click();
        }
        const card = target.closest('.item-card');
        const chap = target.closest('.chapter-sec');
        let subId = (card && card.getAttribute('data-toc-target')) || target.getAttribute('data-toc-target') || '';
        if (!subId && anchorId.startsWith('chap1-ind-')) subId = 'chap1-indikator';
        flashAndScrollTo(target, subId, chap ? chap.id : '');
    }

    // ---- Universal Cross-Reference Code & Evidence Auto-Linker (0 Dead Code Refs) ----
    function linkInlineEvidenceInChapters() {
        const scopes = document.querySelectorAll(
            '#chap-1 .se-demand-card, #chap-1 .subchap-intro, #chap-1 td, ' +
            '#chap-2 .item-card .item-title, #chap-2 .item-card .item-body, ' +
            '#chap-3 .item-card .item-title, #chap-3 .item-card .item-body, ' +
            '#chap-4 .item-card .item-title, #chap-4 .item-card .item-body, ' +
            '#chap-5 .chap-intro, #chap-5 .subchap-intro, #chap-5 .se-clause-card, #docPanelBib .bib-card, ' +
            '#chap-6 .chap-intro, #chap-6 .subchap-intro, #chap-6 .item-card .item-title, #chap-6 .item-card .item-body, ' +
            '#chap-7 .chap-intro, #chap-7 .item-card .item-title, #chap-7 .item-card .item-body'
        );
        if (!scopes.length) return;

        const bibMap = {};
        (((STATE.data || {}).reference_docs || {}).bibliography || []).forEach((b) => {
            if (b && b.kode && b.id) bibMap[String(b.kode).toUpperCase()] = String(b.id);
        });

        const phase14Map = (pStr) => {
            if (/^1\.[1-3]$/.test(pStr)) return 'tech-t1-f' + pStr.split('.')[1];
            if (/^2\.[1-4]$/.test(pStr)) return 'tech-t2-f' + pStr.split('.')[1];
            if (/^3\.[1-4]$/.test(pStr)) return 'tech-t3-f' + pStr.split('.')[1];
            if (/^4A\.[1-4]$/.test(pStr)) return 'tech-t5-f' + pStr.split('.')[1];
            if (/^4B\.[1-3]$/.test(pStr)) return 'tech-t6-f' + pStr.split('.')[1];
            if (/^[0-5]$/.test(pStr)) return 'tech-t7-f' + pStr;
            return '';
        };

        const RULES = [
            // 1. Kode Daftar Pustaka, Konfirmasi RS, Keputusan ADR, Pemutihan, & Progres
            { re: /\b(?:PUSTAKA-(?:0[1-9]|1[0-9])|MISSING-SPO)\b/g, cls: 'code-jump-pill bib', resolve: (m) => bibMap[m[0].toUpperCase()] || '', hint: (m) => 'Buka ' + m[0] + ' di Daftar Pustaka (Tab 5C)' },
            { re: /\bKRS-(0[1-9]|1[0-5])\b/g, cls: 'code-jump-pill lamp', resolve: (m) => 'lamp-l5-krs-KRS-' + m[1], hint: (m) => 'Lompat ke butir konfirmasi ' + m[0] + ' (Lampiran L5)' },
            { re: /\bADR-(00[1-8])\b/g, cls: 'code-jump-pill lamp', resolve: (m) => 'lamp-l5-adr-ADR-' + m[1], hint: (m) => 'Lompat ke keputusan ' + m[0] + ' (Lampiran L5)' },
            { re: /\bPRG-(0[1-47])\b/g, cls: 'code-jump-pill lamp', resolve: (m) => 'lamp-l5-prg-PRG-' + m[1], hint: (m) => 'Lompat ke rincian progres ' + m[0] + ' (Lampiran L5)' },
            { re: /\bPMT-0[1-8]\b/g, cls: 'code-jump-pill lamp', resolve: () => 'lamp-l5-krs-KRS-09', hint: () => 'Lihat rincian Pemutihan Data [PMT-01..08] pada KRS-09 (Lampiran L5)' },

            // 2. Kode Bab 4 & Sub-Fase Teknis (Quick-Fix, E-Resep E1..E6, Fase 1.1..4B.3, T1..T7)
            { re: /\bQuick-Fix\s+#48\b/gi, cls: 'code-jump-pill tech', resolve: () => 'tech-t7-qf', hint: () => 'Lompat ke Quick-Fix #48 (Bab 4 T7)' },
            { re: /#tech-t([1-7])\b/g, cls: 'code-jump-pill tech', resolve: (m) => 'tech-t' + m[1], hint: (m) => 'Lompat ke Rincian Teknis T' + m[1] + ' (Bab 4)' },
            { re: /\bFase\s+(1\.[1-3]|2\.[1-4]|3\.[1-4]|4A\.[1-4]|4B\.[1-3]|[0-5])\b/g, cls: 'code-jump-pill tech', resolve: (m) => phase14Map(m[1]), hint: (m) => 'Lompat ke ' + m[0] + ' (Bab 4)' },
            { re: /(?:\bFase\s+)?\b(E[1-6])\b/g, cls: 'code-jump-pill tech', resolve: (m) => 'tech-t4-' + m[1].toLowerCase(), hint: (m) => 'Lompat ke Fase ' + m[1] + ' E-Resep (Bab 4 T4)' },
            { re: /\bT([1-7])\b/g, cls: 'code-jump-pill tech', resolve: (m) => 'tech-t' + m[1], hint: (m) => 'Lompat ke Rincian Teknis ' + m[0] + ' (Bab 4)' },

            // 3. Kode Bab 2 (M1..M6) & Bab 3 (R1..R12; lindungi "FHIR R4")
            { re: /\bM([1-6])\b/g, cls: 'code-jump-pill', resolve: (m) => 'item-M' + m[1], hint: (m) => 'Lompat ke Modul Wajib ' + m[0] + ' (Bab 2)' },
            {
                re: /\bR(1[0-2]|[1-9])\b/g,
                cls: 'code-jump-pill',
                resolve: (m, raw, idx) => {
                    const prev = raw.slice(Math.max(0, idx - 8), idx);
                    if (/FHIR\s+$/i.test(prev)) return '';
                    return 'item-R' + m[1];
                },
                hint: (m) => 'Lompat ke Resource / Kepatuhan ' + m[0] + ' (Bab 3)'
            },

            // 3B. Kode Fokus Prioritas Bab 6 (F1..F4)
            { re: /\bF([1-4])\b/g, cls: 'code-jump-pill', resolve: (m) => 'prio-F' + m[1], hint: (m) => 'Lompat ke Fokus Prioritas ' + m[0] + ' (Bab 6)' },

            // 4. Lampiran L1..L8 (L2A/B/C, L7A/B/C) & Nomor Temuan #1..#50 (aman terhadap L591/L1626 & SE #1)
            {
                re: /\bL(2[ABC]|7[ABC]|[1-8])\b/g,
                cls: 'code-jump-pill lamp',
                resolve: (m) => {
                    const k = m[1];
                    if (k === '2A') return 'lamp-l2-ruangan';
                    if (k === '2B') return 'lamp-l2-tarif';
                    if (k === '2C') return 'lamp-l2-spesimen';
                    if (k === '7A') return 'lamp-l7-dokter';
                    if (k === '7B') return 'lamp-l7-bulanan';
                    if (k === '7C') return 'lamp-l7-prio';
                    return 'lamp-l' + k.toLowerCase();
                },
                hint: (m) => 'Lompat ke Lampiran ' + m[0] + ' (Bab 7)'
            },
            {
                re: /\bTemuan\s+#(50|[1-4]?\d)\b|#(1[478]|3[1-9]|4[1-57-9]|50)\b/g,
                cls: 'code-jump-pill lamp',
                resolve: (m, raw, idx) => {
                    const prev = idx > 0 ? raw[idx - 1] : '';
                    if (/[a-zA-Z0-9_]/.test(prev)) return '';
                    const num = m[1] || m[2];
                    return num ? 'lamp-l6-tem-' + num : '';
                },
                hint: (m) => 'Lompat ke Detail Temuan #' + (m[1] || m[2]) + ' (Lampiran L6)'
            },

            // 5. Nama Tabel DB & Metrik Bukti Kontekstual
            { re: /\bintegrasi_satu_?sehat_[a-z_]+\b/g, cls: 'lamp-inline-link', resolve: (m) => 'lamp-l3-tbl-' + m[0], hint: () => 'Lihat tabel integrasi di Lampiran L3' },
            { re: /\bbridging_bpjs_vclaim_sep\b/g, cls: 'lamp-inline-link', resolve: () => 'lamp-l4-eklaim', hint: () => 'Lihat backlog E-Klaim JKN di Lampiran L4' },
            { re: /\blab_layanan_pasien_spesimen\b/g, cls: 'lamp-inline-link', resolve: () => 'lamp-l2-spesimen', hint: () => 'Lihat pemetaan spesimen di Lampiran L2C' },
            { re: /\btarif_pelayanan_master(?:\.ss_code)?\b/g, cls: 'lamp-inline-link', resolve: () => 'lamp-l2-tarif', hint: () => 'Lihat cakupan tarif ss_code di Lampiran L2B' },
            { re: /\bmaster_ruangan(?:\.ss_id)?\b/g, cls: 'lamp-inline-link', resolve: () => 'lamp-l2-ruangan', hint: () => 'Lihat 13 ruangan ss_id NULL di Lampiran L2A' },
            { re: /\b94\s+jenis\s+tarif\s+tindakan\s+IGD\b|\b94\s+tarif\s+IGD\b|\b0\/94\b/gi, cls: 'lamp-inline-link', resolve: () => 'lamp-l2-tarif-instalasi_gawat_darurat', hint: () => 'Lihat baris IGD (0/94) di Lampiran L2B' },
            { re: /\b48\s+(?:tarif\s+Radiologi|kode\s+LOINC|LOINC\s+Rad)\b|\b0\/48\b/gi, cls: 'lamp-inline-link', resolve: () => 'lamp-l2-tarif-radiologi_dan_diagnostik', hint: () => 'Lihat baris Radiologi (0/48) di Lampiran L2B' },
            { re: /\b47\s+tarif\s+Ranap\b|\b0\/47\b/gi, cls: 'lamp-inline-link', resolve: () => 'lamp-l2-tarif-rawat_inap', hint: () => 'Lihat baris Rawat Inap (0/47) di Lampiran L2B' },
            { re: /\b(?:Lab\s+)?38\/53\b|\b15\s+sisa\s+ss_code\b|\b15\s+LOINC\s+Lab\b/gi, cls: 'lamp-inline-link', resolve: () => 'lamp-l2-tarif-laboratorium_klinis', hint: () => 'Lihat baris Lab Klinis (38/53) di Lampiran L2B' },
            { re: /\b14\s+dari\s+27\s+ruangan\b/gi, cls: 'lamp-inline-link', resolve: () => 'chap1-ind-rg', hint: () => 'Lihat indikator Master Ruangan (14/27) di Bab 1' },
            { re: /\b13\s+(?:dari\s+27\s+)?ruangan(?:\s+NULL)?\b|\b13\s+ruang\b/gi, cls: 'lamp-inline-link', resolve: () => 'lamp-l2-ruangan', hint: () => 'Lihat 13 ruangan ss_id NULL di Lampiran L2A' },
            { re: /\b(?:46\s+(?:item|pemeriksaan)\s+Lab|7\s+(?:jenis\s+tes|id_pm))\b/gi, cls: 'lamp-inline-link', resolve: () => 'lamp-l2-spesimen', hint: () => 'Lihat status 53 spesimen Lab di Lampiran L2C' },
            { re: /\b(?:17\s+dari\s+32\s+dokter|15\s+dari\s+32\s+dokter|15\s+dokter|17\/32)\b/gi, cls: 'lamp-inline-link', resolve: () => 'chap1-ind-dr', hint: () => 'Lihat indikator dokter ber-IHS di Bab 1' },
            { re: /\b(?:113\s+(?:item\s+)?obat|sisa\s+113(?:\s+kode\s+KFA)?)\b/gi, cls: 'lamp-inline-link', resolve: () => 'chap1-ind-ob', hint: () => 'Lihat indikator obat KFA di Bab 1' },
            { re: /\b111\/1\.?428\b|\b1\.428\b/g, cls: 'lamp-inline-link', resolve: () => 'chap1-ind-igd', hint: () => 'Lihat indikator Encounter IGD 2026 (111/1.428) di Bab 1' },
            { re: /\b44,2%(?!\d)/g, cls: 'lamp-inline-link', resolve: () => 'lamp-l4-sla-ranap', hint: () => 'Lihat bukti backlog SLA IGD >24j di Lampiran L4' },
            { re: /\b30,5%(?!\d)|\b191\/627\b/g, cls: 'lamp-inline-link', resolve: () => 'lamp-l4-sla-ranap', hint: () => 'Lihat bukti backlog SLA Ranap >48j di Lampiran L4' },
            { re: /\b(?:25\.758|25\.748|25\.569)\b/g, cls: 'lamp-inline-link', resolve: () => 'lamp-l4-sla-rj', hint: () => 'Lihat bukti tgl_keluar RJ di Lampiran L4' },
            { re: /\b(?:46,7%(?!\d)|14\/30\b)/g, cls: 'lamp-inline-link', resolve: () => 'lamp-l4-eresep', hint: () => 'Lihat bukti Dead Zone E-Resep di Lampiran L4' },
            { re: /\b(?:40\s+registrasi(?:\s+kunjungan)?|unit\s*=?\s*12[\/,]?\s*14[\/,]?\s*16[\/,]?\s*17)\b/gi, cls: 'lamp-inline-link', resolve: () => 'lamp-l4-orphan', hint: () => 'Lihat bukti 40 unit orphan di Lampiran L4' },
            { re: /\b(?:30,6%(?!\d)|11\.376\/37\.124\b|7,7%(?!\d)|0\/770\b)/g, cls: 'lamp-inline-link', resolve: () => 'lamp-l4-eklaim', hint: () => 'Lihat bukti klaim JKN per unit di Lampiran L4' }
        ];

        const makeJumpEl = (label, anchor, cls, hint) => {
            const isBtn = cls.indexOf('code-jump-pill') !== -1;
            const el = document.createElement(isBtn ? 'button' : 'a');
            if (isBtn) {
                el.type = 'button';
                el.innerHTML = esc(label) + ' &#8599;';
            } else {
                el.href = '#' + anchor;
                el.textContent = label;
            }
            el.className = cls;
            el.setAttribute('data-jump-target', anchor);
            el.setAttribute('title', hint || 'Klik untuk melompat ke bagian terkait');
            return el;
        };

        const isSelfContainer = (node, anchor) => {
            const p = node.parentElement;
            if (!p || !anchor) return false;
            const host = p.closest('[id]');
            if (host && host.id === anchor) return true;
            // Jika node di dalam #lamp-l5-krs-KRS-01 dll, jangan tautkan ke diri sendiri
            const tgt = $(anchor);
            if (tgt && tgt.contains(node)) return true;
            return false;
        };

        const wrapNodeMatches = (textNode, cardId) => {
            const raw = textNode.nodeValue || '';
            const trimmed = raw.trim();
            if (!trimmed) return;
            const p = textNode.parentElement;
            const matches = [];

            // Cek kontekstual angka pendek di dalam <code> (contoh: `94` atau `111` atau `2,2%`)
            if (p && p.tagName === 'CODE') {
                if (trimmed === '94' && (cardId === 'item-M4' || cardId === 'item-R4' || cardId === 'tech-t1')) {
                    matches.push({ start: raw.indexOf('94'), end: raw.indexOf('94') + 2, anchor: 'lamp-l2-tarif-instalasi_gawat_darurat', cls: 'lamp-inline-link', hint: 'Lihat tarif IGD (0/94) di Lampiran L2B' });
                } else if (trimmed === '111' && (cardId === 'item-M4' || cardId === 'item-R1')) {
                    matches.push({ start: raw.indexOf('111'), end: raw.indexOf('111') + 3, anchor: 'chap1-ind-igd', cls: 'lamp-inline-link', hint: 'Lihat indikator IGD (111/1.428) di Bab 1' });
                } else if (trimmed === '2,2%' && (cardId === 'item-M4' || cardId === 'item-R1')) {
                    matches.push({ start: raw.indexOf('2,2%'), end: raw.indexOf('2,2%') + 4, anchor: 'lamp-l6-tem-50', cls: 'lamp-inline-link', hint: 'Lihat rincian IGD Nov 2,2% di Lampiran L6 (#50)' });
                } else if (trimmed === '48' && (cardId === 'item-M6' || cardId === 'item-R7' || cardId === 'item-R9' || cardId === 'tech-t5')) {
                    matches.push({ start: raw.indexOf('48'), end: raw.indexOf('48') + 2, anchor: 'lamp-l2-tarif-radiologi_dan_diagnostik', cls: 'lamp-inline-link', hint: 'Lihat tarif Radiologi (0/48) di Lampiran L2B' });
                } else if (trimmed === '47' && (cardId === 'item-M3' || cardId === 'item-R4')) {
                    matches.push({ start: raw.indexOf('47'), end: raw.indexOf('47') + 2, anchor: 'lamp-l2-tarif-rawat_inap', cls: 'lamp-inline-link', hint: 'Lihat tarif Ranap (0/47) di Lampiran L2B' });
                } else if (trimmed === '13' && (cardId === 'item-M1' || cardId === 'tech-t1')) {
                    matches.push({ start: raw.indexOf('13'), end: raw.indexOf('13') + 2, anchor: 'lamp-l2-ruangan', cls: 'lamp-inline-link', hint: 'Lihat daftar 13 ruangan ss_id NULL di Lampiran L2A' });
                } else if (trimmed === '46' && (cardId === 'item-M6' || cardId === 'item-R8' || cardId === 'tech-t1')) {
                    matches.push({ start: raw.indexOf('46'), end: raw.indexOf('46') + 2, anchor: 'lamp-l2-spesimen', cls: 'lamp-inline-link', hint: 'Lihat 46 spesimen Lab belum terpeta di Lampiran L2C' });
                } else if ((trimmed === '807' || trimmed === '804') && (cardId === 'item-M3' || cardId === 'item-R1')) {
                    matches.push({ start: 0, end: raw.length, anchor: 'chap1-ind-ri', cls: 'lamp-inline-link', hint: 'Lihat indikator Encounter Rawat Inap 0% di Bab 1' });
                } else if (trimmed === '113' && (cardId === 'item-M5' || cardId === 'item-R5' || cardId === 'tech-t1')) {
                    matches.push({ start: raw.indexOf('113'), end: raw.indexOf('113') + 3, anchor: 'chap1-ind-ob', cls: 'lamp-inline-link', hint: 'Lihat indikator obat KFA (2.820/2.933) di Bab 1' });
                }
            }

            if (!matches.length) {
                RULES.forEach((rule) => {
                    rule.re.lastIndex = 0;
                    let m;
                    while ((m = rule.re.exec(raw)) !== null) {
                        const anchor = rule.resolve(m, raw, m.index);
                        if (!anchor || !$(anchor) || isSelfContainer(textNode, anchor)) continue;
                        const overlap = matches.some((x) => !(m.index + m[0].length <= x.start || m.index >= x.end));
                        if (!overlap) {
                            const hintTxt = typeof rule.hint === 'function' ? rule.hint(m) : rule.hint;
                            matches.push({ start: m.index, end: m.index + m[0].length, anchor, cls: rule.cls || 'lamp-inline-link', hint: hintTxt });
                        }
                    }
                });
            }

            const validMatches = matches.filter((x) => x.start >= 0 && $(x.anchor));
            if (!validMatches.length) return;
            validMatches.sort((a, b) => a.start - b.start);

            // Jika node tunggal di dalam <code> murni merupakan 1 kode lompat (mis. <code>KRS-01</code>), ganti tag <code>-nya menjadi tombol pil rapi
            if (p && p.tagName === 'CODE' && p.childNodes.length === 1 && validMatches.length === 1 &&
                raw.slice(0, validMatches[0].start).trim() === '' && raw.slice(validMatches[0].end).trim() === '' &&
                validMatches[0].cls.indexOf('code-jump-pill') !== -1 && p.parentNode) {
                const mk = validMatches[0];
                const btn = makeJumpEl(raw.slice(mk.start, mk.end), mk.anchor, mk.cls, mk.hint);
                p.parentNode.replaceChild(btn, p);
                return;
            }

            const frag = document.createDocumentFragment();
            let pos = 0;
            validMatches.forEach((mk) => {
                if (mk.start < pos) return;
                if (mk.start > pos) frag.appendChild(document.createTextNode(raw.slice(pos, mk.start)));
                frag.appendChild(makeJumpEl(raw.slice(mk.start, mk.end), mk.anchor, mk.cls, mk.hint));
                pos = mk.end;
            });
            if (pos < raw.length) frag.appendChild(document.createTextNode(raw.slice(pos)));
            if (textNode.parentNode) textNode.parentNode.replaceChild(frag, textNode);
        };

        scopes.forEach((bodyEl) => {
            const card = bodyEl.closest('.item-card, .bib-card');
            const cardId = card ? card.id : '';
            const walker = document.createTreeWalker(bodyEl, NodeFilter.SHOW_TEXT, {
                acceptNode: (n) => {
                    if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
                    const p = n.parentElement;
                    if (!p) return NodeFilter.FILTER_REJECT;
                    if (p.closest('a, button, script, style, .cite-bar, .bib-actions, .tab-bar, .ss-strip, .comments-slot, .sb-hl-notes-panel, .item-code-pill, .bib-kode-pill, .phase-kode-pill, .subchap-num, .badge, .search-hl, .phase-toolbar')) {
                        return NodeFilter.FILTER_REJECT;
                    }
                    return NodeFilter.FILTER_ACCEPT;
                }
            });
            const nodes = [];
            let cur;
            while ((cur = walker.nextNode())) nodes.push(cur);
            nodes.forEach((tn) => wrapNodeMatches(tn, cardId));
        });
    }

    // ---- Safe Live Search + Highlight (Zero HTML Corruption) ----
    function clearSearchMarks(root) {
        root.querySelectorAll('mark.search-hl').forEach((mk) => {
            const parent = mk.parentNode;
            if (!parent) return;
            parent.replaceChild(document.createTextNode(mk.textContent || ''), mk);
            parent.normalize();
        });
    }

    function applyLiveSearch(queryStr) {
        const root = $('chaptersRoot');
        clearSearchMarks(root);
        STATE.hits = [];
        STATE.activeHitIdx = -1;
        const q = String(queryStr || '').trim();
        $('btnSearchClear').classList.toggle('hidden', q.length === 0);

        if (q.length < 2) {
            $('searchHitCounter').textContent = '0 / 0';
            return;
        }
        const qLower = q.toLowerCase();
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode: function (node) {
                const p = node.parentElement;
                if (!p) return NodeFilter.FILTER_REJECT;
                const tag = p.tagName;
                if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BUTTON' || p.closest('button')) return NodeFilter.FILTER_REJECT;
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
            STATE.hits.forEach((mk) => ensureElementVisible(mk));
            focusSearchHit(0);
        } else {
            $('searchHitCounter').textContent = '0 / 0';
        }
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
        ensureElementVisible(activeMark);
        const subCard = activeMark.closest('[data-toc-target]');
        const chapEl = activeMark.closest('.chapter-sec');
        STATE.spyLockUntil = Date.now() + 550;
        syncTocHighlight(
            subCard ? subCard.getAttribute('data-toc-target') : '',
            chapEl ? chapEl.id : '',
            true
        );
        scrollToRefTarget(activeMark, { skipSpyUpdate: true });
        $('searchHitCounter').textContent = (nextIdx + 1) + ' / ' + n;
    }

    // ---- Lightbox Zoom In/Out & Pan ----
    function setLbZoom(mode, scaleVal) {
        const img = $('lbImg');
        const body = $('lightboxBody');
        const badge = $('lbZoomPct');
        const btnFit = $('btnLbZoomFit');
        const btn100 = $('btnLbZoom100');
        if (!img || !body) return;

        const natW = STATE.lb.natW || img.naturalWidth || img.clientWidth || 1100;
        if (mode === 'fit') {
            STATE.lb.fit = true;
            STATE.lb.scale = 1;
            img.classList.remove('zoomed-mode', 'dragging');
            img.classList.add('fit-mode');
            img.style.width = '';
            if (badge) badge.textContent = 'Pas';
            if (btnFit) btnFit.classList.add('active');
            if (btn100) btn100.classList.remove('active');
            body.scrollTop = 0;
            body.scrollLeft = 0;
            return;
        }

        const prevRatio = STATE.lb.fit ? Math.max(0.4, (img.clientWidth || natW) / natW) : STATE.lb.scale;
        const clamped = Math.max(0.4, Math.min(3.5, Number(scaleVal || prevRatio)));
        STATE.lb.fit = false;
        STATE.lb.scale = clamped;
        img.classList.remove('fit-mode');
        img.classList.add('zoomed-mode');
        img.style.width = Math.round(natW * clamped) + 'px';
        const pct = Math.round(clamped * 100);
        if (badge) badge.textContent = pct + '%';
        if (btnFit) btnFit.classList.remove('active');
        if (btn100) btn100.classList.toggle('active', pct === 100);
    }

    function openLightbox(src, title, cap) {
        const img = $('lbImg');
        STATE.lb.natW = 0;
        STATE.lb.natH = 0;
        img.onload = () => {
            STATE.lb.natW = img.naturalWidth || 1100;
            STATE.lb.natH = img.naturalHeight || 700;
        };
        img.src = src;
        $('lbTitle').textContent = title || 'Bukti Visual (0 PII)';
        $('lbCap').textContent = cap || '';
        setLbZoom('fit', 1);
        $('imgLightbox').classList.remove('hidden');
    }

    // ---- Ekspor/Impor JSON Catatan ----
    function openAnnIoModal() {
        const hls = loadJsonLs(LS_HL_KEY, []);
        const cmts = loadJsonLs(LS_CMT_KEY, []);
        $('annModalTitle').textContent = 'Simpan / Muat JSON Stabilo & Komentar Lokal';
        $('annModalBody').innerHTML =
            '<p style="margin:0 0 10px;">Saat ini tersimpan di browser: <b>' + hls.length + '</b> stabilo &amp; <b>' + cmts.length + '</b> komentar rapat. Anda dapat mengunduh cadangan JSON untuk dibagikan atau memuat JSON dari rekan rapat.</p>' +
            '<div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px;">' +
                '<button type="button" id="btnDoDownloadAnn" class="btn btn-teal">&#11015; Unduh File JSON</button>' +
                '<label class="btn btn-outline" style="cursor:pointer;">&#11014; Muat File JSON<input type="file" id="inpImportAnnFile" accept=".json,application/json" style="display:none;"></label>' +
            '</div>' +
            '<div id="annIoMsg" style="font-size:12px; color:#0f766e;"></div>';
        $('annModalFoot').innerHTML = '<button type="button" id="btnCloseAnnIo" class="btn btn-outline">Tutup</button>';
        $('annModal').classList.remove('hidden');
        $('btnCloseAnnIo').addEventListener('click', () => $('annModal').classList.add('hidden'));
        $('btnDoDownloadAnn').addEventListener('click', () => {
            const blob = new Blob([JSON.stringify({
                app: 'simrs-satusehat',
                exported_at: new Date().toISOString(),
                highlights: hls,
                comments: cmts
            }, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'simrs-satusehat-catatan-' + new Date().toISOString().slice(0, 10) + '.json';
            a.click();
            URL.revokeObjectURL(url);
        });
        $('inpImportAnnFile').addEventListener('change', (ev) => {
            const f = ev.target.files && ev.target.files[0];
            if (!f) return;
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const parsed = JSON.parse(String(reader.result || '{}'));
                    const curHl = loadJsonLs(LS_HL_KEY, []);
                    const curCmt = loadJsonLs(LS_CMT_KEY, []);
                    const hlIds = new Set(curHl.map((x) => String(x.id_highlight)));
                    const cmtIds = new Set(curCmt.map((x) => String(x.id)));
                    let addedHl = 0;
                    let addedCmt = 0;
                    (Array.isArray(parsed.highlights) ? parsed.highlights : []).forEach((h) => {
                        if (h && h.id_highlight && !hlIds.has(String(h.id_highlight))) {
                            curHl.push(h);
                            hlIds.add(String(h.id_highlight));
                            addedHl++;
                        }
                    });
                    (Array.isArray(parsed.comments) ? parsed.comments : []).forEach((c) => {
                        if (c && c.id && !cmtIds.has(String(c.id))) {
                            curCmt.push(c);
                            cmtIds.add(String(c.id));
                            addedCmt++;
                        }
                    });
                    saveJsonLs(LS_HL_KEY, curHl);
                    saveJsonLs(LS_CMT_KEY, curCmt);
                    initInteractiveHighlighter();
                    renderAllCommentSlots();
                    $('annIoMsg').textContent = 'Berhasil menggabungkan ' + addedHl + ' stabilo dan ' + addedCmt + ' komentar baru.';
                } catch (e) {
                    $('annIoMsg').style.color = '#b91c1c';
                    $('annIoMsg').textContent = 'Gagal membaca file JSON: ' + e.message;
                }
            };
            reader.readAsText(f);
        });
    }

    function bindDynamicEvents() {
        document.querySelectorAll('[data-chap-toggle]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const sec = $(btn.getAttribute('data-chap-toggle'));
                if (!sec) return;
                const collapsed = sec.classList.toggle('is-collapsed');
                btn.innerHTML = collapsed ? '+ Tampilkan Bab' : '&minus; Sembunyikan Bab';
                syncToggleAllChapsBtn();
            });
        });

        document.querySelectorAll('[data-card-toggle]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const card = btn.closest('.item-card');
                if (!card) return;
                const collapsed = card.classList.toggle('card-collapsed');
                btn.innerHTML = collapsed ? '+ Tampilkan' : '&minus; Sembunyikan';
            });
        });

        document.querySelectorAll('[data-cite-anchor]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                pushRefReturnOrigin(btn);
                jumpToCitation(btn.getAttribute('data-cite-doc'), btn.getAttribute('data-cite-anchor'));
                if (btn.closest('#tocSidebar') && $('tocSidebar')) {
                    $('tocSidebar').classList.remove('mobile-open');
                    document.body.classList.remove('mobile-toc-open');
                }
            });
        });

        document.querySelectorAll('[data-jump-target]').forEach((el) => {
            el.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                pushRefReturnOrigin(el);
                jumpToPortalTarget(el.getAttribute('data-jump-target'));
            });
        });

        document.querySelectorAll('[data-lamp-anchor]').forEach((el) => {
            el.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                pushRefReturnOrigin(el);
                jumpToPortalTarget(el.getAttribute('data-lamp-anchor'));
            });
        });

        document.querySelectorAll('[data-jump-tech]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const anchor = btn.getAttribute('data-jump-tech');
                if ($(anchor)) {
                    pushRefReturnOrigin(btn);
                    jumpToPortalTarget(anchor);
                }
            });
        });

        document.querySelectorAll('#tocNav [data-toc-sub]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const chapId = btn.getAttribute('data-toc-sub');
                const grp = document.querySelector('.toc-group[data-toc-group="' + CSS.escape(chapId) + '"]');
                if (!grp) return;
                const collapsed = grp.classList.toggle('toc-collapsed');
                STATE.tocCollapsed[chapId] = collapsed;
                persistPrefs();
                btn.innerHTML = collapsed ? '+' : '&minus;';
                btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
                btn.setAttribute('title', collapsed ? 'Tampilkan sub-bab' : 'Sembunyikan sub-bab');
            });
        });

        document.querySelectorAll('#tocNav [data-toc-chap], #tocNav [data-toc-item]').forEach((a) => {
            if (a.hasAttribute('data-cite-anchor')) return;
            a.addEventListener('click', (e) => {
                const chapId = a.getAttribute('data-toc-chap');
                const itemId = a.getAttribute('data-toc-item');
                const target = $(chapId || itemId);
                if (target) {
                    e.preventDefault();
                    const grpEl = a.closest('.toc-group');
                    const grpChap = chapId || (grpEl ? grpEl.getAttribute('data-toc-group') : '');
                    flashAndScrollTo(target, itemId || '', grpChap);
                    $('tocSidebar').classList.remove('mobile-open');
                    document.body.classList.remove('mobile-toc-open');
                }
            });
        });

        document.querySelectorAll('[data-d16-filter]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const flt = btn.getAttribute('data-d16-filter') || 'all';
                document.querySelectorAll('[data-d16-filter]').forEach((b) => b.classList.toggle('active', b === btn));
                document.querySelectorAll('.dash16-item-card[data-d16-group], #dash16Table tbody tr[data-d16-group]').forEach((el) => {
                    const show = (flt === 'all') || (el.getAttribute('data-d16-group') === flt);
                    el.classList.toggle('hidden', !show);
                });
            });
        });

        document.querySelectorAll('.dash16-item-card[data-d16-anchor], #dash16Table tbody tr[data-d16-anchor]').forEach((elTarget) => {
            elTarget.addEventListener('click', () => {
                const anc = elTarget.getAttribute('data-d16-anchor');
                const el = anc ? $(anc) : null;
                if (el) {
                    const grp = elTarget.getAttribute('data-d16-group') === 'modul' ? 'chap-2' : 'chap-3';
                    flashAndScrollTo(el, anc, grp);
                }
            });
        });

        document.querySelectorAll('[data-doc-tab]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const mode = btn.getAttribute('data-doc-tab');
                STATE.docTab = mode;
                document.querySelectorAll('[data-doc-tab]').forEach((b) => b.classList.toggle('active', b === btn));
                if ($('docPanelSe')) $('docPanelSe').classList.toggle('hidden', mode !== 'se');
                if ($('docPanelNov')) $('docPanelNov').classList.toggle('hidden', mode !== 'nov');
                if ($('docPanelBib')) $('docPanelBib').classList.toggle('hidden', mode !== 'bib');
                const subKey = (mode === 'nov') ? 'docPanelNov' : (mode === 'bib' ? 'docPanelBib' : 'docPanelSe');
                syncTocHighlight(subKey, 'chap-5', true);
            });
        });

        document.querySelectorAll('.phase-head').forEach((hd) => {
            hd.addEventListener('click', (e) => {
                const acc = hd.closest('.phase-acc');
                if (!acc) return;
                const collapsed = acc.classList.toggle('is-collapsed');
                const btn = acc.querySelector('[data-phase-toggle]');
                if (btn) {
                    btn.innerHTML = collapsed ? '+ Tampilkan Fase' : '&minus; Sembunyikan Fase';
                    btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
                }
                if (e.target && e.target.closest && e.target.closest('[data-phase-toggle]')) e.stopPropagation();
            });
        });

        document.querySelectorAll('[data-phases-toggle]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const box = btn.closest('.aud-box');
                if (!box) return;
                const accs = Array.from(box.querySelectorAll('.phase-acc'));
                const openAll = btn.getAttribute('data-phases-toggle') !== '1';
                accs.forEach((acc) => {
                    acc.classList.toggle('is-collapsed', !openAll);
                    const b = acc.querySelector('[data-phase-toggle]');
                    if (b) {
                        b.innerHTML = openAll ? '&minus; Sembunyikan Fase' : '+ Tampilkan Fase';
                        b.setAttribute('aria-expanded', openAll ? 'true' : 'false');
                    }
                });
                btn.setAttribute('data-phases-toggle', openAll ? '1' : '0');
                btn.innerHTML = openAll ? '&minus; Tutup Semua Fase' : '+ Buka Semua Fase (' + accs.length + ')';
            });
        });

        document.querySelectorAll('[data-bib-filter]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const f = btn.getAttribute('data-bib-filter');
                document.querySelectorAll('[data-bib-filter]').forEach((b) => b.classList.toggle('active', b === btn));
                document.querySelectorAll('.bib-card').forEach((card) => {
                    const show = (f === 'all' || card.getAttribute('data-bib-cat') === f);
                    card.classList.toggle('hidden', !show);
                });
            });
        });

        document.querySelectorAll('[data-bib-pdf-toggle]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const bibId = btn.getAttribute('data-bib-pdf-toggle');
                const pdfSrc = btn.getAttribute('data-pdf-src');
                const wrap = $('bibPdfWrap-' + bibId);
                if (!wrap) return;
                const willShow = wrap.classList.contains('hidden');
                if (willShow && !wrap.querySelector('iframe')) {
                    wrap.innerHTML = '<iframe class="bib-pdf-frame" src="' + esc(pdfSrc) + '" title="Pratinjau PDF Pustaka"></iframe>';
                }
                wrap.classList.toggle('hidden', !willShow);
                btn.innerHTML = willShow ? '&minus; Sembunyikan Pratinjau PDF' : '+ Pratinjau PDF Inline';
            });
        });

        document.querySelectorAll('.pdf-pg-btn[data-pdf-page]').forEach((btn) => {
            btn.addEventListener('click', () => {
                syncSePdfPage(btn.getAttribute('data-pdf-page'));
            });
        });

        document.querySelectorAll('[data-open-pdf]').forEach((btn) => {
            btn.addEventListener('click', () => {
                openPdfLightbox(btn.getAttribute('data-open-pdf'), btn.getAttribute('data-open-pdf-title'));
            });
        });

        if ($('btnToggleSePdf')) {
            $('btnToggleSePdf').addEventListener('click', () => {
                const split = $('seDocSplit');
                if (!split) return;
                const hidden = split.classList.toggle('pdf-hidden');
                STATE.sePdfHidden = hidden;
                $('btnToggleSePdf').innerHTML = hidden ? '+ Tampilkan Pratinjau PDF Asli' : '&minus; Sembunyikan Pratinjau PDF';
                if (!hidden) syncSePdfPage(STATE.sePdfPage);
            });
        }

        if ($('btnToggleNovPdf')) {
            $('btnToggleNovPdf').addEventListener('click', () => {
                const wrap = $('novPdfWrap');
                if (!wrap) return;
                const hidden = wrap.classList.toggle('hidden');
                STATE.novPdfHidden = hidden;
                $('btnToggleNovPdf').innerHTML = hidden ? '+ Tampilkan Pratinjau PDF Asli' : '&minus; Sembunyikan Pratinjau PDF';
            });
        }

        document.querySelectorAll('[data-tem-filter]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const f = btn.getAttribute('data-tem-filter');
                document.querySelectorAll('[data-tem-filter]').forEach((b) => b.classList.toggle('active', b === btn));
                document.querySelectorAll('.tem-row-card').forEach((card) => {
                    const show = (f === 'all' || card.getAttribute('data-tem-group') === f);
                    card.classList.toggle('hidden', !show);
                });
            });
        });

        document.querySelectorAll('[data-open-img]').forEach((el) => {
            el.addEventListener('click', () => {
                openLightbox(
                    el.getAttribute('data-open-img'),
                    el.getAttribute('data-open-title'),
                    el.getAttribute('data-open-cap')
                );
            });
        });
    }

    function bindStaticToolbar() {
        if (new URLSearchParams(global.location.search).get('embed') === '1') {
            document.body.classList.add('is-embedded');
        }
        applyToggleBodyClasses();

        const topbarEl = $('topToolbar');
        const mobTbBtn = $('btnMobTopbarToggle');
        const mobTocBtn = $('btnMobTocToggle');
        const syncMobileTocTabOffset = () => {
            const tabBtn = $('btnTocShow');
            if (!tabBtn) return;
            if (global.innerWidth <= 960) {
                tabBtn.style.top = '';
                tabBtn.innerHTML = '&#9776; Daftar Isi';
            } else {
                tabBtn.style.top = '';
                tabBtn.innerHTML = '&raquo;';
            }
        };
        if (topbarEl && mobTbBtn) {
            let mobExpanded = true;
            try {
                if (sessionStorage.getItem('ss_mob_topbar_expanded') === '0') {
                    mobExpanded = false;
                }
            } catch (e) {}
            const syncMobTopbar = () => {
                const isMob = global.innerWidth <= 860;
                const collapsed = isMob && !mobExpanded;
                topbarEl.classList.toggle('is-mob-collapsed', collapsed);
                document.body.classList.toggle('mob-tb-collapsed', collapsed);
                mobTbBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
                mobTbBtn.innerHTML = collapsed ? '&#9662; Menu' : '&#9652; Ringkas';
                global.requestAnimationFrame(syncMobileTocTabOffset);
            };
            mobTbBtn.addEventListener('click', () => {
                mobExpanded = !mobExpanded;
                try { sessionStorage.setItem('ss_mob_topbar_expanded', mobExpanded ? '1' : '0'); } catch (e) {}
                syncMobTopbar();
            });
            global.addEventListener('resize', syncMobTopbar, { passive: true });
            if (typeof ResizeObserver === 'function') {
                new ResizeObserver(syncMobileTocTabOffset).observe(topbarEl);
            }
            syncMobTopbar();
        } else {
            global.addEventListener('resize', syncMobileTocTabOffset, { passive: true });
            syncMobileTocTabOffset();
        }
        if (mobTocBtn) {
            mobTocBtn.addEventListener('click', () => {
                const side = $('tocSidebar');
                if (!side) return;
                const opening = !side.classList.contains('mobile-open');
                side.classList.toggle('mobile-open', opening);
                document.body.classList.toggle('mobile-toc-open', opening);
                if (opening) side.classList.remove('collapsed');
            });
        }
        document.addEventListener('click', (e) => {
            if (!document.body.classList.contains('mobile-toc-open')) return;
            const side = $('tocSidebar');
            if (side && side.contains(e.target)) return;
            if ($('btnTocShow') && $('btnTocShow').contains(e.target)) return;
            if (mobTocBtn && mobTocBtn.contains(e.target)) return;
            if (side) side.classList.remove('mobile-open');
            document.body.classList.remove('mobile-toc-open');
        });

        if (STATE.tocPanelHidden && global.innerWidth > 960) {
            $('tocSidebar').classList.add('collapsed');
            document.body.classList.add('toc-is-collapsed');
        }
        if ($('btnTocHide')) {
            $('btnTocHide').addEventListener('click', () => {
                if (global.innerWidth <= 960) {
                    $('tocSidebar').classList.remove('mobile-open');
                    document.body.classList.remove('mobile-toc-open');
                } else {
                    $('tocSidebar').classList.add('collapsed');
                    document.body.classList.add('toc-is-collapsed');
                    STATE.tocPanelHidden = true;
                    persistPrefs();
                }
            });
        }
        if ($('btnTocShow')) {
            $('btnTocShow').addEventListener('click', () => {
                if (global.innerWidth <= 960) {
                    $('tocSidebar').classList.add('mobile-open');
                    document.body.classList.add('mobile-toc-open');
                } else {
                    $('tocSidebar').classList.remove('collapsed');
                    document.body.classList.remove('toc-is-collapsed');
                    STATE.tocPanelHidden = false;
                    persistPrefs();
                }
            });
        }

        if ($('btnTocExpandAll')) {
            $('btnTocExpandAll').addEventListener('click', () => {
                document.querySelectorAll('.toc-group').forEach((grp) => {
                    const cid = grp.getAttribute('data-toc-group');
                    grp.classList.remove('toc-collapsed');
                    STATE.tocCollapsed[cid] = false;
                    const b = grp.querySelector('[data-toc-sub]');
                    if (b) { b.innerHTML = '&minus;'; b.setAttribute('aria-expanded', 'true'); }
                });
                persistPrefs();
            });
        }
        if ($('btnTocCollapseAll')) {
            $('btnTocCollapseAll').addEventListener('click', () => {
                document.querySelectorAll('.toc-group').forEach((grp) => {
                    const cid = grp.getAttribute('data-toc-group');
                    grp.classList.add('toc-collapsed');
                    STATE.tocCollapsed[cid] = true;
                    const b = grp.querySelector('[data-toc-sub]');
                    if (b) { b.textContent = '+'; b.setAttribute('aria-expanded', 'false'); }
                });
                persistPrefs();
            });
        }

        if ($('selAudMode')) {
            $('selAudMode').value = STATE.audMode;
            $('selAudMode').addEventListener('change', () => {
                const m = $('selAudMode').value || 'all';
                STATE.audMode = m;
                document.body.classList.toggle('aud-nonteknis', m === 'nonteknis');
                document.body.classList.toggle('aud-teknis', m === 'teknis');
                global.requestAnimationFrame(updateScrollSpyNow);
            });
        }

        if ($('btnToggleAllChaps')) {
            $('btnToggleAllChaps').addEventListener('click', () => {
                const isCollapsed = $('btnToggleAllChaps').getAttribute('data-all-collapsed') === '1';
                if (isCollapsed) {
                    document.querySelectorAll('.chapter-sec').forEach((sec) => {
                        sec.classList.remove('is-collapsed');
                        const b = sec.querySelector('[data-chap-toggle]');
                        if (b) b.innerHTML = '&minus; Sembunyikan Bab';
                    });
                    document.querySelectorAll('.item-card').forEach((c) => {
                        c.classList.remove('card-collapsed');
                        const b = c.querySelector('[data-card-toggle]');
                        if (b) b.innerHTML = '&minus; Sembunyikan';
                    });
                } else {
                    document.querySelectorAll('.chapter-sec').forEach((sec) => {
                        sec.classList.add('is-collapsed');
                        const b = sec.querySelector('[data-chap-toggle]');
                        if (b) b.textContent = '+ Tampilkan Bab';
                    });
                }
                syncToggleAllChapsBtn();
                global.requestAnimationFrame(updateScrollSpyNow);
            });
        }

        initReportViewController();
        $('btnPrintDoc').addEventListener('click', () => enterReportPreview(false));
        global.addEventListener('beforeprint', () => {
            if (STATE.reportView && !STATE.reportView.isActive && STATE.data) {
                enterReportPreview(true);
            }
        });
        global.addEventListener('afterprint', () => {
            if (STATE.reportView && STATE.reportView.autoTriggeredByCtrlP) {
                STATE.reportView.exit();
            }
        });

        // Kontrol Tampilkan Stabilo & Tampilkan Lampiran (Mode Stabilo & Catatan langsung aktif)
        if ($('chkShowHl')) {
            $('chkShowHl').addEventListener('change', () => {
                STATE.showHl = $('chkShowHl').checked;
                persistPrefs();
                applyToggleBodyClasses();
                if (STATE.highlighter && typeof STATE.highlighter.setVisibility === 'function') {
                    STATE.highlighter.setVisibility(STATE.showHl);
                    if (STATE.showHl) {
                        STATE.highlighter.stabiloMode = true;
                        document.body.classList.add('sb-stabilo-active');
                    }
                }
            });
        }
        if ($('chkShowLampiran')) {
            $('chkShowLampiran').addEventListener('change', () => {
                STATE.showLampiran = $('chkShowLampiran').checked;
                persistPrefs();
                applyToggleBodyClasses();
                global.requestAnimationFrame(updateScrollSpyNow);
            });
        }
        const onReviewerInputChange = () => {
            if (STATE.reviewer.locked) return;
            STATE.reviewer = Object.assign({}, STATE.reviewer, {
                name: $('inpReviewerName') ? $('inpReviewerName').value.trim() : '',
                unit: $('inpReviewerUnit') ? $('inpReviewerUnit').value.trim() : ''
            });
            saveJsonLs(LS_REV_KEY, { name: STATE.reviewer.name, unit: STATE.reviewer.unit });
            renderReviewerBadge();
            if (STATE.highlighter && typeof STATE.highlighter.setAuthor === 'function') {
                const eff = getActiveReviewer();
                STATE.highlighter.setAuthor(eff.name, eff.unit);
            }
        };
        if ($('inpReviewerName')) $('inpReviewerName').addEventListener('input', onReviewerInputChange);
        if ($('inpReviewerUnit')) $('inpReviewerUnit').addEventListener('input', onReviewerInputChange);
        if ($('btnLockSsGate')) {
            $('btnLockSsGate').addEventListener('click', () => lockBackToPinGate());
        }

        if ($('btnAnnIo')) $('btnAnnIo').addEventListener('click', openAnnIoModal);
        if ($('btnCloseAnnModal')) $('btnCloseAnnModal').addEventListener('click', () => $('annModal').classList.add('hidden'));
        if ($('annModal')) $('annModal').addEventListener('click', (e) => { if (e.target === $('annModal')) $('annModal').classList.add('hidden'); });

        if ($('btnClosePdfLb')) {
            $('btnClosePdfLb').addEventListener('click', () => {
                $('pdfLightbox').classList.add('hidden');
                if ($('pdfLbFrame')) $('pdfLbFrame').setAttribute('src', 'about:blank');
            });
        }
        if ($('pdfLightbox')) {
            $('pdfLightbox').addEventListener('click', (e) => {
                if (e.target === $('pdfLightbox')) {
                    $('pdfLightbox').classList.add('hidden');
                    if ($('pdfLbFrame')) $('pdfLbFrame').setAttribute('src', 'about:blank');
                }
            });
        }

        if ($('btnRefReturn')) {
            $('btnRefReturn').addEventListener('click', popAndReturnOrigin);
        }
        if ($('btnRefReturnClose')) {
            $('btnRefReturnClose').addEventListener('click', () => {
                STATE.refReturnStack = [];
                renderRefReturnUi();
            });
        }

        const topBtn = $('btnBackToTop');
        if (topBtn) {
            const syncTopBtn = () => {
                topBtn.classList.toggle('is-visible', (global.scrollY || document.documentElement.scrollTop || 0) > 240);
            };
            global.addEventListener('scroll', syncTopBtn, { passive: true });
            topBtn.addEventListener('click', () => {
                global.scrollTo({ top: 0, behavior: 'instant' });
            });
            syncTopBtn();
        }

        // Lightbox Zoom Controls + Wheel + DblClick + Drag Pan
        $('btnCloseLb').addEventListener('click', () => $('imgLightbox').classList.add('hidden'));
        $('imgLightbox').addEventListener('click', (e) => { if (e.target === $('imgLightbox')) $('imgLightbox').classList.add('hidden'); });
        $('btnLbZoomIn').addEventListener('click', () => {
            const img = $('lbImg');
            const natW = STATE.lb.natW || img.naturalWidth || 1100;
            const cur = STATE.lb.fit ? (img.clientWidth / natW) : STATE.lb.scale;
            setLbZoom('custom', Math.round((cur + 0.25) * 20) / 20);
        });
        $('btnLbZoomOut').addEventListener('click', () => {
            const img = $('lbImg');
            const natW = STATE.lb.natW || img.naturalWidth || 1100;
            const cur = STATE.lb.fit ? (img.clientWidth / natW) : STATE.lb.scale;
            setLbZoom('custom', Math.round((cur - 0.25) * 20) / 20);
        });
        $('btnLbZoom100').addEventListener('click', () => setLbZoom('custom', 1.0));
        $('btnLbZoomFit').addEventListener('click', () => setLbZoom('fit', 1));
        $('lbImg').addEventListener('dblclick', () => {
            if (STATE.lb.fit) setLbZoom('custom', 1.6);
            else setLbZoom('fit', 1);
        });
        $('lightboxBody').addEventListener('wheel', (e) => {
            if ($('imgLightbox').classList.contains('hidden')) return;
            e.preventDefault();
            const img = $('lbImg');
            const natW = STATE.lb.natW || img.naturalWidth || 1100;
            const cur = STATE.lb.fit ? (img.clientWidth / natW) : STATE.lb.scale;
            const step = e.deltaY < 0 ? 0.15 : -0.15;
            setLbZoom('custom', Math.round((cur + step) * 20) / 20);
        }, { passive: false });
        $('lbImg').addEventListener('mousedown', (e) => {
            if (STATE.lb.fit || e.button !== 0) return;
            const body = $('lightboxBody');
            STATE.lb.drag = { x: e.clientX, y: e.clientY, sl: body.scrollLeft, st: body.scrollTop };
            $('lbImg').classList.add('dragging');
            e.preventDefault();
        });
        global.addEventListener('mousemove', (e) => {
            if (!STATE.lb.drag) return;
            const body = $('lightboxBody');
            body.scrollLeft = STATE.lb.drag.sl - (e.clientX - STATE.lb.drag.x);
            body.scrollTop = STATE.lb.drag.st - (e.clientY - STATE.lb.drag.y);
        });
        global.addEventListener('mouseup', () => {
            if (!STATE.lb.drag) return;
            STATE.lb.drag = null;
            if ($('lbImg')) $('lbImg').classList.remove('dragging');
        });
        global.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                if ($('pdfLightbox') && !$('pdfLightbox').classList.contains('hidden')) {
                    $('pdfLightbox').classList.add('hidden');
                    if ($('pdfLbFrame')) $('pdfLbFrame').setAttribute('src', 'about:blank');
                    return;
                }
                if ($('imgLightbox') && !$('imgLightbox').classList.contains('hidden')) {
                    $('imgLightbox').classList.add('hidden');
                    return;
                }
                if ($('annModal') && !$('annModal').classList.contains('hidden')) {
                    $('annModal').classList.add('hidden');
                    return;
                }
                document.querySelectorAll('.is-ref-target, .cite-flash-target').forEach((el) => el.classList.remove('is-ref-target', 'cite-flash-target'));
                return;
            }
            if (!$('imgLightbox') || $('imgLightbox').classList.contains('hidden')) return;
            if (e.key === '+' || e.key === '=') $('btnLbZoomIn').click();
            else if (e.key === '-') $('btnLbZoomOut').click();
            else if (e.key === '0') $('btnLbZoomFit').click();
        });

        let searchTimer = null;
        $('globalSearchInp').addEventListener('input', (e) => {
            clearTimeout(searchTimer);
            const val = e.target.value;
            searchTimer = setTimeout(() => applyLiveSearch(val), 180);
        });
        $('globalSearchInp').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                if (STATE.hits.length) focusSearchHit(STATE.activeHitIdx + (e.shiftKey ? -1 : 1));
                else applyLiveSearch($('globalSearchInp').value);
            }
        });
        $('btnSearchNext').addEventListener('click', () => focusSearchHit(STATE.activeHitIdx + 1));
        $('btnSearchPrev').addEventListener('click', () => focusSearchHit(STATE.activeHitIdx - 1));
        $('btnSearchClear').addEventListener('click', () => {
            $('globalSearchInp').value = '';
            applyLiveSearch('');
        });

        global.addEventListener('scroll', onWindowScrollSpy, { passive: true });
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
                    // Jika JSON polos di server sudah dihapus (hanya .enc), tetap wajibkan PIN agar tidak error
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

    function decryptSatusehatVault(enteredPin) {
        const cleanPin = String(enteredPin || '').trim().toUpperCase();
        if (!cleanPin) return Promise.reject(new Error('PIN Akses wajib diisi.'));
        if (!global.TestPortalCrypto) {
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

    function lockBackToPinGate() {
        if (STATE.highlighter && typeof STATE.highlighter.destroy === 'function') {
            STATE.highlighter.destroy();
            STATE.highlighter = null;
        }
        STATE.data = null;
        STATE.unlockedPin = '';
        STATE.reviewer = Object.assign({}, STATE.reviewer, { locked: false, source: 'manual' });
        if ($('chaptersRoot')) $('chaptersRoot').innerHTML = '';
        if ($('tocNav')) $('tocNav').innerHTML = '';
        if ($('ssGatePin')) $('ssGatePin').value = '';
        showPinGate('Masukkan Nama, Unit Kerja, & PIN Akses untuk membuka kembali.');
    }

    function showPinGate(subtitleMsg) {
        document.body.classList.remove('ss-gate-checking');
        document.body.classList.add('ss-gate-locked');
        const gate = $('ssGateView');
        if (gate) gate.classList.remove('hidden');
        const alertEl = $('ssGateAlert');
        if (alertEl) alertEl.classList.add('hidden');
        if (subtitleMsg && gate && gate.querySelector('.ss-gate-sub')) {
            gate.querySelector('.ss-gate-sub').textContent = subtitleMsg;
        }
        if ($('ssGateName') && !$('ssGateName').value) {
            $('ssGateName').value = STATE.reviewer.name || '';
        }
        if ($('ssGateUnit') && !$('ssGateUnit').value) {
            $('ssGateUnit').value = STATE.reviewer.unit || '';
        }
    }

    function unlockAndRenderPortal(jsonData, lockAuthInfo) {
        STATE.data = jsonData;
        if (lockAuthInfo && lockAuthInfo.locked) {
            STATE.reviewer = {
                name: String(lockAuthInfo.name || '').trim() || 'Peninjau Terverifikasi',
                unit: String(lockAuthInfo.unit || '').trim() || 'RSJD Lampung',
                locked: true,
                source: lockAuthInfo.source || 'pin_gate'
            };
            saveJsonLs(LS_REV_KEY, { name: STATE.reviewer.name, unit: STATE.reviewer.unit });
        }
        document.body.classList.remove('ss-gate-checking', 'ss-gate-locked');
        if ($('ssGateView')) $('ssGateView').classList.add('hidden');
        renderAll();
    }

    function loadPlainPortalJson() {
        return fetch('data/satusehat_portal_data.json?_t=' + Date.now(), { cache: 'no-store' })
            .then((r) => {
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.json();
            });
    }

    function bindPinGateEvents() {
        const form = $('ssGateForm');
        if (!form) return;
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
                    STATE.unlockedPin = pin;
                    unlockAndRenderPortal(json, { name: nm, unit: un, locked: true, source: 'pin_gate' });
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
                    if (btn) { btn.disabled = false; btn.textContent = '\uD83D\uDD13 Buka Portal Terenkripsi'; }
                });
        });
    }

    function init() {
        bindStaticToolbar();
        bindPinGateEvents();

        // Dengarkan autentikasi dari Portal Terpadu induk (test_simrs_rdg) lewat postMessage terverifikasi origin
        global.addEventListener('message', (ev) => {
            if (!isTrustedParentOrigin(ev.origin)) return;
            const msg = ev.data;
            if (!msg || typeof msg !== 'object' || msg.type !== 'SIMRS_PORTAL_AUTH') return;
            STATE.parentAuth = {
                name: String(msg.name || '').trim() || 'Peninjau Portal',
                unit: String(msg.unit || '').trim() || 'RSJD Lampung',
                pin: String(msg.pin || '').trim(),
                locked: msg.locked !== false
            };
            const lockInfo = {
                name: STATE.parentAuth.name,
                unit: STATE.parentAuth.unit,
                locked: true,
                source: 'parent_portal'
            };
            if (STATE.data) {
                STATE.reviewer = Object.assign({}, STATE.reviewer, lockInfo);
                renderReviewerBadge();
                if (STATE.highlighter && typeof STATE.highlighter.setAuthor === 'function') {
                    const eff = getActiveReviewer();
                    STATE.highlighter.setAuthor(eff.name, eff.unit);
                }
                return;
            }
            if (STATE.policy && STATE.policy.require_pin && STATE.parentAuth.pin) {
                decryptSatusehatVault(STATE.parentAuth.pin)
                    .then((json) => {
                        STATE.unlockedPin = STATE.parentAuth.pin;
                        unlockAndRenderPortal(json, lockInfo);
                    })
                    .catch(() => showPinGate());
            }
        });

        if (global.parent && global.parent !== global) {
            try { global.parent.postMessage({ type: 'SIMRS_SATUSEHAT_READY' }, '*'); } catch (e) {}
        }

        resolveAccessPolicy().then((pol) => {
            if (!pol.require_pin) {
                return loadPlainPortalJson().then((json) => {
                    const lockFromParent = (STATE.parentAuth && STATE.parentAuth.locked)
                        ? { name: STATE.parentAuth.name, unit: STATE.parentAuth.unit, locked: true, source: 'parent_portal' }
                        : null;
                    unlockAndRenderPortal(json, lockFromParent);
                });
            }
            // Mode Wajib PIN aktif: cek apakah induk test_simrs_rdg sudah mengirim kunci sesi valid
            const startPinCheck = () => {
                if (STATE.data) return;
                if (STATE.parentAuth && STATE.parentAuth.pin) {
                    decryptSatusehatVault(STATE.parentAuth.pin)
                        .then((json) => {
                            STATE.unlockedPin = STATE.parentAuth.pin;
                            unlockAndRenderPortal(json, {
                                name: STATE.parentAuth.name,
                                unit: STATE.parentAuth.unit,
                                locked: true,
                                source: 'parent_portal'
                            });
                        })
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
            $('heroBanner').innerHTML = '<div style="color:#991b1b; font-weight:700;">Gagal memuat dataset: ' + esc(err.message) + '</div>';
        });
    }

    document.addEventListener('DOMContentLoaded', init);
})(window);
