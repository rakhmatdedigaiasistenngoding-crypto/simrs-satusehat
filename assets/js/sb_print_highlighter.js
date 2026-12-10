/**
 * SIMRS Reusable Print Highlighter Engine (OOP — Rule #11 & Rule #32)
 * Mendukung:
 *  - Penerapan highlight bawaan & manual persisten via W3C TextQuoteSelector
 *  - Catatan/Anotasi (note_text) pada teks yang diblok, dengan badge [N] & panel ringkasan siap cetak PDF
 *  - Mode Stabilo interaktif (seleksi teks -> pilih warna & opsional catatan -> Auto-Save)
 *  - Klik highlight untuk ganti warna, tambah/ubah catatan, atau hapus satuan
 *  - Hapus semua highlight di halaman aktif & Toggle Tampil/Sembunyi (Highlight & Catatan) non-destruktif
 *  - Pluggable storageAdapter (AJAX CodeIgniter lokal, Local API, Google Apps Script, atau localStorage)
 *  - 100% ikut tercetak pada Print / Save as PDF
 */
(function (global) {
    'use strict';

    class SimrsPrintHighlighter {
        constructor(config) {
            this.cfg = Object.assign({
                moduleKey: 'konfirmasi_rs',
                containerSelector: '.sheet',
                scopeAttr: 'data-hl-scope',
                sectionAttr: 'data-hl-section',
                cardSelector: '.temuan-item, .item-card, .portal-doc-card',
                notesSlotAttr: 'data-hl-notes-slot',
                saveUrl: '',
                deleteUrl: '',
                clearUrl: '',
                storageAdapter: null,
                syncUrlParams: true,
                authorName: '',
                authorUnit: '',
                initialHighlights: [],
                initiallyVisible: true,
                initiallyNotesVisible: true,
                initiallyOthersVisible: true,
                initiallySelfVisible: true,
                statusBadgeSelector: '#hlStatusBadge',
                toggleModeBtnSelector: '#btnToggleStabiloMode',
                toggleShowBtnSelector: '#btnToggleShowHl',
                toggleNotesBtnSelector: '#btnToggleShowNotes',
                toggleOthersBtnSelector: '#btnToggleOtherHl',
                clearAllBtnSelector: '#btnClearAllHl',
                colorPalette: [
                    { key: 'yellow', label: 'Poin Utama', hex: '#fef08a', border: '#eab308' },
                    { key: 'pink',   label: 'Kritis / Risiko', hex: '#fecdd3', border: '#e11d48' },
                    { key: 'green',  label: 'Usulan / Solusi', hex: '#bbf7d0', border: '#16a34a' },
                    { key: 'blue',   label: 'Data / Angka', hex: '#bfdbfe', border: '#2563eb' }
                ]
            }, config || {});

            this.container = typeof this.cfg.containerSelector === 'string'
                ? document.querySelector(this.cfg.containerSelector)
                : this.cfg.containerSelector;
            if (!this.container) return;

            this.highlights = Array.isArray(this.cfg.initialHighlights)
                ? this.cfg.initialHighlights.map((h) => Object.assign({}, h))
                : [];
            this.stabiloMode = false;
            this.isVisible = Boolean(this.cfg.initiallyVisible);
            this.isNotesVisible = Boolean(this.cfg.initiallyNotesVisible);
            this.isOthersVisible = Boolean(this.cfg.initiallyOthersVisible);
            this.isSelfVisible = (this.cfg.initiallySelfVisible !== undefined) ? Boolean(this.cfg.initiallySelfVisible) : true;
            this.pendingSelection = null;
            this.activeEditMarkId = null;
            this._selDebounce = null;
            this._destroyed = false;

            this.statusEl = document.querySelector(this.cfg.statusBadgeSelector);
            this.btnMode = document.querySelector(this.cfg.toggleModeBtnSelector);
            this.btnShow = document.querySelector(this.cfg.toggleShowBtnSelector);
            this.btnNotes = document.querySelector(this.cfg.toggleNotesBtnSelector);
            this.btnOthers = document.querySelector(this.cfg.toggleOthersBtnSelector);
            this.btnClear = document.querySelector(this.cfg.clearAllBtnSelector);

            this._createPopovers();
            this._applyVisibilityClass();
            this._applyNotesVisibilityClass();
            this._applyOthersVisibilityClass();
            this._applySelfVisibilityClass();
            this.applyAllHighlights();
            this._bindEvents();
            this._refreshStatus();
        }

        _refreshStatus() {
            const withNotes = this.highlights.filter((h) => String(h.note_text || '').trim() !== '').length;
            let label = 'Tersimpan (' + this.highlights.length + ' highlight';
            if (withNotes > 0) {
                label += ', ' + withNotes + ' catatan';
            }
            label += ')';
            this._updateStatus(label);
        }

        _createPopovers() {
            // 1. Popover saat menyeleksi teks baru (4 warna + catatan opsional + pratinjau teks & pencatat)
            this.selPopover = document.createElement('div');
            this.selPopover.className = 'sb-hl-popover no-print';
            this.selPopover.style.display = 'none';
            let html = '<div class="sb-hl-author-bar"><span class="sb-hl-author-tag">&#128100; Pencatat: <b class="sb-hl-sel-author"></b></span></div>';
            html += '<div class="sb-hl-preview-txt"></div>';
            html += '<div class="sb-hl-pop-row"><span class="sb-hl-pop-lbl">Stabilo:</span>';
            this.cfg.colorPalette.forEach((c) => {
                html += '<button type="button" class="sb-hl-swatch" data-color="' + c.key + '" title="' + c.label + '" style="background:' + c.hex + '; border-color:' + c.border + ';"></button>';
            });
            html += '<button type="button" class="sb-hl-close-btn" data-action="cancel" title="Batal">&times;</button></div>';
            html += '<div class="sb-hl-note-row"><input type="text" class="sb-hl-note-input" maxlength="500" placeholder="Catatan opsional (lalu klik warna)..."></div>';
            this.selPopover.innerHTML = html;
            this.selAuthorEl = this.selPopover.querySelector('.sb-hl-sel-author');
            this.selPreviewEl = this.selPopover.querySelector('.sb-hl-preview-txt');
            this.selNoteInput = this.selPopover.querySelector('.sb-hl-note-input');
            this._syncAuthorBanner();
            document.body.appendChild(this.selPopover);

            // 2. Popover saat mengklik highlight yang sudah ada (info Pembuat + Unit + Waktu, ganti warna, catatan, hapus)
            this.editPopover = document.createElement('div');
            this.editPopover.className = 'sb-hl-edit-popover no-print';
            this.editPopover.style.display = 'none';
            let eHtml = '<div class="sb-hl-meta-info">' +
                '<div class="sb-hl-meta-row">&#128100; <b class="sb-hl-edit-name">-</b> <span class="sb-hl-edit-unit-pill"></span></div>' +
                '<div class="sb-hl-meta-time"></div>' +
                '<div class="sb-hl-edit-quote"></div>' +
            '</div>';
            eHtml += '<div class="sb-hl-edit-controls">';
            eHtml += '<div class="sb-hl-pop-row"><span class="sb-hl-pop-lbl">Ubah / Hapus:</span>';
            this.cfg.colorPalette.forEach((c) => {
                eHtml += '<button type="button" class="sb-hl-swatch" data-color="' + c.key + '" title="Ganti ke ' + c.label + '" style="background:' + c.hex + '; border-color:' + c.border + ';"></button>';
            });
            eHtml += '<button type="button" class="sb-hl-del-btn" data-action="delete" title="Hapus highlight ini">Hapus &times;</button>';
            eHtml += '<button type="button" class="sb-hl-close-btn" data-action="close-edit" title="Tutup">&times;</button></div>';
            eHtml += '<div class="sb-hl-note-editor"><textarea class="sb-hl-note-textarea" rows="2" maxlength="2000" placeholder="Tambah atau ubah catatan pada teks ini..."></textarea>';
            eHtml += '<div class="sb-hl-note-actions"><button type="button" class="sb-hl-save-note-btn" data-action="save-note">Simpan Catatan</button></div></div>';
            eHtml += '</div>';
            eHtml += '<div class="sb-hl-locked-footer hidden"><span style="color:#fcd34d; font-size:11px;">&#128274; Catatan/Stabilo milik peninjau lain (hanya baca)</span><button type="button" class="sb-hl-close-btn" data-action="close-edit" title="Tutup">&times;</button></div>';
            this.editPopover.innerHTML = eHtml;
            this.editNameEl = this.editPopover.querySelector('.sb-hl-edit-name');
            this.editUnitEl = this.editPopover.querySelector('.sb-hl-edit-unit-pill');
            this.editTimeEl = this.editPopover.querySelector('.sb-hl-meta-time');
            this.editQuoteEl = this.editPopover.querySelector('.sb-hl-edit-quote');
            this.editControlsEl = this.editPopover.querySelector('.sb-hl-edit-controls');
            this.editLockedFootEl = this.editPopover.querySelector('.sb-hl-locked-footer');
            this.editNoteTextarea = this.editPopover.querySelector('.sb-hl-note-textarea');
            document.body.appendChild(this.editPopover);
        }

        _currentAuthorParts() {
            const nm = String(this.cfg.authorName || '').trim() || 'Peninjau Lokal';
            const un = String(this.cfg.authorUnit || '').trim() || 'RSJD Lampung';
            return { name: nm, unit: un, label: nm + ' (' + un + ')' };
        }

        _syncAuthorBanner() {
            if (!this.selAuthorEl) return;
            const a = this._currentAuthorParts();
            this.selAuthorEl.textContent = a.label;
        }

        setAuthor(name, unit) {
            this.cfg.authorName = String(name || '').trim();
            this.cfg.authorUnit = String(unit || '').trim();
            this._syncAuthorBanner();
        }

        _bindEvents() {
            this._onBtnModeClick = () => this.toggleStabiloMode();
            this._onBtnShowClick = () => this.toggleVisibility();
            this._onBtnNotesClick = () => this.toggleNotesVisibility();
            this._onBtnOthersClick = () => this.toggleOthersVisibility();
            this._onBtnClearClick = () => this.clearAllDisplayed();

            if (this.btnMode) this.btnMode.addEventListener('click', this._onBtnModeClick);
            if (this.btnShow) this.btnShow.addEventListener('click', this._onBtnShowClick);
            if (this.btnNotes) this.btnNotes.addEventListener('click', this._onBtnNotesClick);
            if (this.btnOthers) this.btnOthers.addEventListener('click', this._onBtnOthersClick);
            if (this.btnClear) this.btnClear.addEventListener('click', this._onBtnClearClick);

            this._onContainerMouseUp = (e) => {
                if (!this.stabiloMode) return;
                if (e.target && e.target.closest && e.target.closest('.sb-hl-popover, .sb-hl-edit-popover, .comments-slot, input, textarea, select')) return;
                setTimeout(() => this._handleTextSelection(), 15);
            };
            this.container.addEventListener('mouseup', this._onContainerMouseUp);
            this._onDocMouseUp = (e) => {
                if (!this.stabiloMode) return;
                if (e.target && e.target.closest && (
                    this.container.contains(e.target) ||
                    e.target.closest('.sb-hl-popover, .sb-hl-edit-popover, .comments-slot, input, textarea, select')
                )) {
                    return;
                }
                const sel = window.getSelection();
                if (!sel || sel.isCollapsed || sel.toString().trim().length < 2) return;
                setTimeout(() => this._handleTextSelection(), 15);
            };
            document.addEventListener('mouseup', this._onDocMouseUp);

            // Dukungan layar sentuh HP (Android / iOS): touchend + selectionchange ter-debounce
            this._scheduleSelectionCheck = (delayMs) => {
                if (!this.stabiloMode || this._destroyed) return;
                const active = document.activeElement;
                if (active && active.closest && active.closest('.sb-hl-popover, .sb-hl-edit-popover')) {
                    return;
                }
                if (this._selDebounce) clearTimeout(this._selDebounce);
                this._selDebounce = setTimeout(() => {
                    this._selDebounce = null;
                    if (!this.stabiloMode || this._destroyed) return;
                    const act2 = document.activeElement;
                    if (act2 && act2.closest && act2.closest('.sb-hl-popover, .sb-hl-edit-popover')) return;
                    this._handleTextSelection();
                }, delayMs);
            };

            this._onContainerTouchEnd = (e) => {
                if (!this.stabiloMode) return;
                if (e.target && e.target.closest && e.target.closest('.sb-hl-popover, .sb-hl-edit-popover')) return;
                this._scheduleSelectionCheck(180);
            };
            this.container.addEventListener('touchend', this._onContainerTouchEnd, { passive: true });

            this._onSelectionChange = () => {
                if (!this.stabiloMode) return;
                const sel = window.getSelection();
                if (!sel || sel.isCollapsed || sel.toString().trim().length < 2) return;
                this._scheduleSelectionCheck(250);
            };
            document.addEventListener('selectionchange', this._onSelectionChange);

            this._onContainerClick = (e) => {
                const badge = e.target && e.target.closest ? e.target.closest('sup.sb-hl-note-badge[data-hl-note-for]') : null;
                if (badge && this.isVisible) {
                    const hlId = badge.getAttribute('data-hl-note-for');
                    const mark = this.container.querySelector('mark.sb-hl[data-hl-id="' + CSS.escape(String(hlId)) + '"]');
                    if (mark) {
                        e.stopPropagation();
                        this._onMarkClicked(mark);
                    }
                    return;
                }
                const mark = e.target && e.target.closest ? e.target.closest('mark.sb-hl[data-hl-id]') : null;
                if (!mark || !this.isVisible) return;
                const sel = window.getSelection();
                if (sel && sel.toString().trim().length > 0) return;
                e.stopPropagation();
                this._onMarkClicked(mark);
            };
            this.container.addEventListener('click', this._onContainerClick);

            // Izinkan fokus normal pada INPUT/TEXTAREA di dalam popover
            const allowInputFocus = (e) => {
                const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
                if (tag === 'INPUT' || tag === 'TEXTAREA') return;
                e.preventDefault();
            };

            this.selPopover.addEventListener('mousedown', allowInputFocus);
            this.selPopover.addEventListener('click', (e) => {
                const btn = e.target.closest('button');
                if (!btn) return;
                if (btn.dataset.action === 'cancel') {
                    this._hidePopovers();
                    return;
                }
                const color = btn.dataset.color;
                if (color && this.pendingSelection) {
                    const noteText = this.selNoteInput ? this.selNoteInput.value.trim() : '';
                    this._commitPendingSelection(color, noteText);
                }
            });
            if (this.selNoteInput) {
                this.selNoteInput.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' && this.pendingSelection) {
                        e.preventDefault();
                        this._commitPendingSelection('yellow', this.selNoteInput.value.trim());
                    }
                });
            }

            this.editPopover.addEventListener('mousedown', allowInputFocus);
            this.editPopover.addEventListener('click', (e) => {
                const btn = e.target.closest('button');
                if (!btn || !this.activeEditMarkId) return;
                const hlId = this.activeEditMarkId;
                const act = btn.dataset.action;
                if (act === 'close-edit') {
                    this._hidePopovers();
                    return;
                }
                if (act === 'delete') {
                    this._deleteHighlightById(hlId);
                    this._hidePopovers();
                    return;
                }
                if (act === 'save-note') {
                    const noteVal = this.editNoteTextarea ? this.editNoteTextarea.value.trim() : '';
                    this._updateHighlightFields(hlId, { note_text: noteVal });
                    this._hidePopovers();
                    return;
                }
                const color = btn.dataset.color;
                if (color) {
                    const noteVal = this.editNoteTextarea ? this.editNoteTextarea.value.trim() : undefined;
                    const patch = { color: color };
                    if (noteVal !== undefined) patch.note_text = noteVal;
                    this._updateHighlightFields(hlId, patch);
                    this._hidePopovers();
                }
            });

            this._onDocMouseDown = (e) => {
                if (e.target && e.target.closest && (
                    e.target.closest('.sb-hl-popover') ||
                    e.target.closest('.sb-hl-edit-popover') ||
                    e.target.closest('mark.sb-hl[data-hl-id]') ||
                    e.target.closest('sup.sb-hl-note-badge')
                )) {
                    return;
                }
                this._hidePopovers();
            };
            document.addEventListener('mousedown', this._onDocMouseDown);

            this._onDocTouchStart = (e) => {
                if (!e.target || !e.target.closest) return;
                if (
                    e.target.closest('.sb-hl-popover') ||
                    e.target.closest('.sb-hl-edit-popover') ||
                    e.target.closest('mark.sb-hl[data-hl-id]') ||
                    e.target.closest('sup.sb-hl-note-badge')
                ) {
                    return;
                }
                // Jangan tutup popover jika user sedang menggeser gagang seleksi di dalam teks saat Mode Stabilo ON
                if (this.stabiloMode && e.target.closest('[' + this.cfg.scopeAttr + '][' + this.cfg.sectionAttr + ']')) {
                    return;
                }
                this._hidePopovers();
            };
            document.addEventListener('touchstart', this._onDocTouchStart, { passive: true });

            this._onDocKeyDown = (e) => {
                if (e.key === 'Escape') {
                    this._hidePopovers();
                }
            };
            document.addEventListener('keydown', this._onDocKeyDown);
        }

        destroy() {
            this._destroyed = true;
            if (this._selDebounce) {
                clearTimeout(this._selDebounce);
                this._selDebounce = null;
            }
            this._hidePopovers();
            document.body.classList.remove('sb-stabilo-active', 'sb-self-hl-hidden');
            if (this.btnMode && this._onBtnModeClick) this.btnMode.removeEventListener('click', this._onBtnModeClick);
            if (this.btnShow && this._onBtnShowClick) this.btnShow.removeEventListener('click', this._onBtnShowClick);
            if (this.btnNotes && this._onBtnNotesClick) this.btnNotes.removeEventListener('click', this._onBtnNotesClick);
            if (this.btnOthers && this._onBtnOthersClick) this.btnOthers.removeEventListener('click', this._onBtnOthersClick);
            if (this.btnClear && this._onBtnClearClick) this.btnClear.removeEventListener('click', this._onBtnClearClick);
            if (this.container && this._onContainerMouseUp) this.container.removeEventListener('mouseup', this._onContainerMouseUp);
            if (this._onDocMouseUp) document.removeEventListener('mouseup', this._onDocMouseUp);
            if (this.container && this._onContainerTouchEnd) this.container.removeEventListener('touchend', this._onContainerTouchEnd);
            if (this.container && this._onContainerClick) this.container.removeEventListener('click', this._onContainerClick);
            if (this._onSelectionChange) document.removeEventListener('selectionchange', this._onSelectionChange);
            if (this._onDocMouseDown) document.removeEventListener('mousedown', this._onDocMouseDown);
            if (this._onDocTouchStart) document.removeEventListener('touchstart', this._onDocTouchStart);
            if (this._onDocKeyDown) document.removeEventListener('keydown', this._onDocKeyDown);
            if (this.selPopover && this.selPopover.parentNode) this.selPopover.parentNode.removeChild(this.selPopover);
            if (this.editPopover && this.editPopover.parentNode) this.editPopover.parentNode.removeChild(this.editPopover);
        }

        toggleStabiloMode() {
            this.stabiloMode = !this.stabiloMode;
            if (this.stabiloMode && !this.isVisible) {
                this.isVisible = true;
                this._applyVisibilityClass();
                this._syncUrlParam('show_hl', '1');
            }
            document.body.classList.toggle('sb-stabilo-active', this.stabiloMode);
            if (this.btnMode) {
                this.btnMode.classList.toggle('active', this.stabiloMode);
                this.btnMode.textContent = this.stabiloMode ? 'Mode Stabilo: ON (Blok Teks)' : 'Mode Stabilo: OFF';
            }
            this._hidePopovers();
        }

        toggleVisibility() {
            this.isVisible = !this.isVisible;
            this._applyVisibilityClass();
            this._syncUrlParam('show_hl', this.isVisible ? '1' : '0');
            this._hidePopovers();
        }

        toggleNotesVisibility() {
            this.isNotesVisible = !this.isNotesVisible;
            this._applyNotesVisibilityClass();
            this._syncUrlParam('show_notes', this.isNotesVisible ? '1' : '0');
            this._hidePopovers();
        }

        toggleOthersVisibility() {
            this.isOthersVisible = !this.isOthersVisible;
            this._applyOthersVisibilityClass();
            this._hidePopovers();
        }

        toggleSelfVisibility() {
            this.isSelfVisible = !this.isSelfVisible;
            this._applySelfVisibilityClass();
            this._hidePopovers();
        }

        setStabiloMode(active) {
            const target = Boolean(active);
            this.stabiloMode = target;
            if (this.stabiloMode && !this.isVisible) {
                this.isVisible = true;
                this._applyVisibilityClass();
                this._syncUrlParam('show_hl', '1');
            }
            document.body.classList.toggle('sb-stabilo-active', this.stabiloMode);
            if (this.btnMode) {
                this.btnMode.classList.toggle('active', this.stabiloMode);
                this.btnMode.textContent = this.stabiloMode ? 'Mode Stabilo: ON (Blok Teks)' : 'Mode Stabilo: OFF';
            }
            if (!this.stabiloMode) this._hidePopovers();
        }

        setVisibility(visible) {
            this.isVisible = Boolean(visible);
            this._applyVisibilityClass();
            this._syncUrlParam('show_hl', this.isVisible ? '1' : '0');
            if (!this.isVisible) this._hidePopovers();
        }

        setNotesVisibility(visible) {
            this.isNotesVisible = Boolean(visible);
            this._applyNotesVisibilityClass();
            this._syncUrlParam('show_notes', this.isNotesVisible ? '1' : '0');
            if (!this.isNotesVisible) this._hidePopovers();
        }

        setOthersVisibility(visible) {
            this.isOthersVisible = Boolean(visible);
            this._applyOthersVisibilityClass();
            this._hidePopovers();
        }

        setSelfVisibility(visible) {
            this.isSelfVisible = Boolean(visible);
            this._applySelfVisibilityClass();
            this._hidePopovers();
        }

        _applySelfVisibilityClass() {
            document.body.classList.toggle('sb-self-hl-hidden', !this.isSelfVisible);
        }

        _applyVisibilityClass() {
            document.body.classList.toggle('sb-hl-hidden', !this.isVisible);
            if (this.btnShow) {
                this.btnShow.classList.toggle('active', this.isVisible);
                this.btnShow.textContent = this.isVisible ? 'Highlight: Tampil' : 'Highlight: Sembunyi';
            }
        }

        _applyNotesVisibilityClass() {
            document.body.classList.toggle('sb-notes-hidden', !this.isNotesVisible);
            if (this.btnNotes) {
                this.btnNotes.classList.toggle('active', this.isNotesVisible);
                this.btnNotes.textContent = this.isNotesVisible ? 'Catatan: Tampil' : 'Catatan: Sembunyi';
            }
        }

        _applyOthersVisibilityClass() {
            document.body.classList.toggle('sb-other-hl-hidden', !this.isOthersVisible);
            if (this.btnOthers) {
                this.btnOthers.classList.toggle('active', this.isOthersVisible);
                this.btnOthers.textContent = this.isOthersVisible ? 'Peserta Lain: Tampil' : 'Peserta Lain: Sembunyi';
            }
        }

        _syncUrlParam(key, val) {
            if (!this.cfg.syncUrlParams) return;
            try {
                const url = new URL(window.location.href);
                if (val === '1') {
                    url.searchParams.delete(key);
                } else {
                    url.searchParams.set(key, val);
                }
                window.history.replaceState({}, '', url.toString());
            } catch (err) {
                // Abaikan jika browser membatasi history API
            }
        }

        _hidePopovers() {
            if (this.selPopover) this.selPopover.style.display = 'none';
            if (this.editPopover) this.editPopover.style.display = 'none';
            this.pendingSelection = null;
            this.activeEditMarkId = null;
        }

        _isMobileViewport() {
            if (window.innerWidth <= 768) return true;
            try {
                if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
            } catch (e) {}
            return ('ontouchstart' in window) && window.innerWidth <= 1024;
        }

        _positionPopover(popEl, rect) {
            popEl.style.display = 'flex';
            if (this._isMobileViewport()) {
                popEl.classList.add('sb-hl-mobile-sheet');
                popEl.style.top = '';
                popEl.style.left = '';
                return;
            }
            popEl.classList.remove('sb-hl-mobile-sheet');
            const popW = popEl.offsetWidth || 275;
            const popH = popEl.offsetHeight || 90;
            const topbar = document.getElementById('topToolbar');
            const minTopY = window.scrollY + (topbar ? Math.round(topbar.getBoundingClientRect().bottom) : 0) + 8;
            let top = window.scrollY + rect.top - popH - 8;
            if (top < minTopY) {
                top = Math.max(minTopY, window.scrollY + rect.bottom + 8);
            }
            const left = Math.max(8, Math.min(window.scrollX + rect.left + (rect.width / 2) - (popW / 2), window.scrollX + document.documentElement.clientWidth - popW - 12));
            popEl.style.top = top + 'px';
            popEl.style.left = left + 'px';
        }

        _parseAuthorParts(hl, mark) {
            let nm = hl ? String(hl.participant_name || '').trim() : '';
            let un = hl ? String(hl.participant_unit || '').trim() : '';
            const rawLbl = String((hl && hl.author_label) || (mark && mark.getAttribute('data-hl-author')) || '').trim();
            if ((!nm || !un) && rawLbl) {
                const m = rawLbl.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
                if (m) {
                    if (!nm) nm = m[1].trim();
                    if (!un) un = m[2].trim();
                } else if (!nm) {
                    nm = rawLbl;
                }
            }
            if (!nm && hl && hl.is_owner_seed) nm = 'Tim Pengembang / Pemilik';
            if (!nm) nm = 'Peninjau Lokal';
            if (!un) un = 'RSJD Lampung';
            return { name: nm, unit: un, label: nm + ' (' + un + ')' };
        }

        _formatAuthorLabel(hl) {
            if (!hl) return '';
            if (hl.author_label) return String(hl.author_label);
            const nm = String(hl.participant_name || '').trim();
            const un = String(hl.participant_unit || '').trim();
            if (nm && un) return nm + ' (' + un + ')';
            if (nm) return nm;
            if (hl.is_owner_seed) return 'Pemilik / Tim Pengembang';
            return '';
        }

        _onMarkClicked(mark) {
            const hlId = mark.getAttribute('data-hl-id');
            const item = this.highlights.find((h) => String(h.id_highlight) === String(hlId));
            const isLocked = mark.getAttribute('data-hl-locked') === '1' || (item && item.is_locked);
            this._showEditPopover(mark, isLocked, item);
        }

        _showEditPopover(mark, isLocked, item) {
            this.selPopover.style.display = 'none';
            this.activeEditMarkId = mark.getAttribute('data-hl-id');
            const rec = item || this.highlights.find((h) => String(h.id_highlight) === String(this.activeEditMarkId));
            const auth = this._parseAuthorParts(rec, mark);
            if (this.editNameEl) this.editNameEl.textContent = auth.name;
            if (this.editUnitEl) this.editUnitEl.textContent = auth.unit;
            if (this.editTimeEl) {
                const ts = rec && rec.created_at ? String(rec.created_at) : '';
                this.editTimeEl.textContent = ts ? ('Dibuat: ' + ts) : 'Tersimpan di catatan rapat lokal';
            }
            if (this.editQuoteEl) {
                const qSrc = (rec && rec.exact_text) ? String(rec.exact_text) : (mark.textContent || '');
                const qShort = qSrc.length > 70 ? (qSrc.slice(0, 67) + '...') : qSrc;
                this.editQuoteEl.textContent = qShort ? ('"' + qShort + '"') : '';
            }
            if (this.editControlsEl) this.editControlsEl.classList.toggle('hidden', Boolean(isLocked));
            if (this.editLockedFootEl) this.editLockedFootEl.classList.toggle('hidden', !isLocked);
            if (this.editNoteTextarea) {
                this.editNoteTextarea.value = rec && rec.note_text ? String(rec.note_text) : '';
            }
            const rect = mark.getBoundingClientRect();
            this._positionPopover(this.editPopover, rect);
        }

        _handleTextSelection() {
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;

            let range = sel.getRangeAt(0).cloneRange();
            if (!this.container.contains(range.commonAncestorContainer) && !range.intersectsNode(this.container)) {
                return;
            }
            const startEl = (range.startContainer.nodeType === Node.ELEMENT_NODE) ? range.startContainer : range.startContainer.parentElement;
            if (startEl && startEl.closest && startEl.closest('.sb-hl-popover, .sb-hl-edit-popover, .comments-slot, .no-print, input, textarea, select')) {
                return;
            }

            let startSec = this._findSectionElement(range.startContainer);
            let endSec = this._findSectionElement(range.endContainer);

            // Pulihkan seleksi jika ujung blok sedikit keluar batas bagian atau bersilangan antar sub-kotak
            if (startSec && !endSec) {
                try {
                    const secEnd = document.createRange();
                    secEnd.selectNodeContents(startSec);
                    range.setEnd(secEnd.endContainer, secEnd.endOffset);
                    endSec = startSec;
                } catch (e) {}
            } else if (!startSec && endSec) {
                try {
                    const secStart = document.createRange();
                    secStart.selectNodeContents(endSec);
                    range.setStart(secStart.startContainer, secStart.startOffset);
                    startSec = endSec;
                } catch (e) {}
            } else if (startSec && endSec && startSec !== endSec) {
                if (startSec.contains(endSec)) {
                    startSec = endSec;
                    try {
                        const rS = document.createRange();
                        rS.selectNodeContents(endSec);
                        if (range.compareBoundaryPoints(Range.START_TO_START, rS) < 0) {
                            range.setStart(rS.startContainer, rS.startOffset);
                        }
                    } catch (e) {}
                } else if (endSec.contains(startSec)) {
                    endSec = startSec;
                    try {
                        const rE = document.createRange();
                        rE.selectNodeContents(startSec);
                        if (range.compareBoundaryPoints(Range.END_TO_END, rE) > 0) {
                            range.setEnd(rE.endContainer, rE.endOffset);
                        }
                    } catch (e) {}
                } else {
                    try {
                        const clampR = document.createRange();
                        clampR.selectNodeContents(startSec);
                        range.setEnd(clampR.endContainer, clampR.endOffset);
                        endSec = startSec;
                    } catch (e) {}
                }
            }

            if (!startSec || !endSec || startSec !== endSec) {
                return;
            }

            const exactText = range.toString().replace(/\s+/g, ' ').trim();
            if (exactText.length < 2) return;

            const scopeCode = startSec.getAttribute(this.cfg.scopeAttr);
            const sectionKey = startSec.getAttribute(this.cfg.sectionAttr);
            if (!scopeCode || !sectionKey) return;

            const ctx = this._extractQuoteContext(startSec, range);
            this.pendingSelection = {
                range: range,
                sectionEl: startSec,
                scopeCode: scopeCode,
                sectionKey: sectionKey,
                exactText: exactText,
                prefixText: ctx.prefix,
                suffixText: ctx.suffix
            };
            this._syncAuthorBanner();
            if (this.selPreviewEl) {
                const prev = exactText.length > 65 ? (exactText.slice(0, 62) + '...') : exactText;
                this.selPreviewEl.textContent = '"' + prev + '"';
            }
            if (this.selNoteInput) {
                if (this.selPopover.style.display !== 'flex') {
                    this.selNoteInput.value = '';
                }
            }

            const rect = range.getBoundingClientRect();
            if (rect && (rect.width > 0 || rect.height > 0)) {
                this.editPopover.style.display = 'none';
                this._positionPopover(this.selPopover, rect);
            }
        }

        _findSectionElement(node) {
            const el = (node.nodeType === Node.ELEMENT_NODE) ? node : node.parentElement;
            if (!el || !el.closest) return null;
            return el.closest('[' + this.cfg.scopeAttr + '][' + this.cfg.sectionAttr + ']');
        }

        _extractQuoteContext(sectionEl, range) {
            try {
                const preRange = document.createRange();
                preRange.selectNodeContents(sectionEl);
                preRange.setEnd(range.startContainer, range.startOffset);
                const preFull = preRange.toString().replace(/\s+/g, ' ');
                const prefix = preFull.slice(-40).trim();

                const postRange = document.createRange();
                postRange.selectNodeContents(sectionEl);
                postRange.setStart(range.endContainer, range.endOffset);
                const postFull = postRange.toString().replace(/\s+/g, ' ');
                const suffix = postFull.slice(0, 40).trim();

                return { prefix, suffix };
            } catch (e) {
                return { prefix: '', suffix: '' };
            }
        }

        // ---- Storage Adapter layer (OOP abstraction) ----
        _adapterSave(payload) {
            if (this.cfg.storageAdapter && typeof this.cfg.storageAdapter.save === 'function') {
                return Promise.resolve(this.cfg.storageAdapter.save(payload));
            }
            const body = new URLSearchParams();
            Object.keys(payload).forEach((k) => {
                if (payload[k] !== undefined && payload[k] !== null) {
                    body.append(k, String(payload[k]));
                }
            });
            return fetch(this.cfg.saveUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                body: body.toString(),
                credentials: 'same-origin'
            }).then((r) => r.json());
        }

        _adapterUpdate(payload) {
            if (this.cfg.storageAdapter && typeof this.cfg.storageAdapter.update === 'function') {
                return Promise.resolve(this.cfg.storageAdapter.update(payload));
            }
            return this._adapterSave(payload);
        }

        _adapterRemove(hlId) {
            if (this.cfg.storageAdapter && typeof this.cfg.storageAdapter.remove === 'function') {
                return Promise.resolve(this.cfg.storageAdapter.remove(hlId, this.cfg.moduleKey));
            }
            const body = new URLSearchParams();
            body.append('id_highlight', String(hlId));
            body.append('module_key', this.cfg.moduleKey);
            return fetch(this.cfg.deleteUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                body: body.toString(),
                credentials: 'same-origin'
            }).then((r) => r.json());
        }

        _adapterClear(scopes) {
            if (this.cfg.storageAdapter && typeof this.cfg.storageAdapter.clear === 'function') {
                return Promise.resolve(this.cfg.storageAdapter.clear(this.cfg.moduleKey, scopes));
            }
            const body = new URLSearchParams();
            body.append('module_key', this.cfg.moduleKey);
            body.append('scopes', scopes.join(','));
            return fetch(this.cfg.clearUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                body: body.toString(),
                credentials: 'same-origin'
            }).then((r) => r.json());
        }

        _commitPendingSelection(color, noteText) {
            const p = this.pendingSelection;
            if (!p) return;

            if (!this.isVisible) {
                this.setVisibility(true);
                const chk = document.getElementById('chkShowHl');
                if (chk) chk.checked = true;
            }

            const cleanNote = String(noteText || '').trim();
            const tempId = 'tmp_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
            const auth = this._currentAuthorParts();
            const authorLabel = auth.label;
            const nowStr = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' });

            const marks = this._wrapRangeInMarks(p.range, color, tempId, {
                isLocked: false,
                isOther: false,
                authorLabel: authorLabel
            });
            this._hidePopovers();
            try { window.getSelection().removeAllRanges(); } catch (e) {}

            if (!marks.length) {
                const stEl = (p.range.startContainer.nodeType === Node.ELEMENT_NODE) ? p.range.startContainer : p.range.startContainer.parentElement;
                const existingMark = stEl && stEl.closest ? stEl.closest('mark.sb-hl[data-hl-id]') : null;
                if (existingMark) {
                    this._onMarkClicked(existingMark);
                } else {
                    this._updateStatus('Pilih teks isi paragraf/tabel yang belum ter-stabilo', true);
                }
                return;
            }
            this._updateStatus('Menyimpan...');

            const payload = {
                module_key: this.cfg.moduleKey,
                scope_code: p.scopeCode,
                section_key: p.sectionKey,
                exact_text: p.exactText,
                prefix_text: p.prefixText,
                suffix_text: p.suffixText,
                color: color,
                note_text: cleanNote,
                source_type: 'manual',
                participant_name: auth.name,
                participant_unit: auth.unit,
                author_label: authorLabel,
                created_at: nowStr
            };

            this._adapterSave(payload)
                .then((res) => {
                    if (res && res.status === 'success' && res.id_highlight) {
                        const realId = String(res.id_highlight);
                        marks.forEach((m) => m.setAttribute('data-hl-id', realId));
                        this.highlights.push({
                            id_highlight: res.id_highlight,
                            module_key: this.cfg.moduleKey,
                            scope_code: p.scopeCode,
                            section_key: p.sectionKey,
                            exact_text: p.exactText,
                            prefix_text: p.prefixText,
                            suffix_text: p.suffixText,
                            color: color,
                            note_text: cleanNote || null,
                            participant_name: auth.name,
                            participant_unit: auth.unit,
                            author_label: (res.author_label || authorLabel),
                            created_at: (res.created_at || nowStr),
                            is_locked: false,
                            source_type: 'manual'
                        });
                        this._renderNotesAndBadges();
                        this._refreshStatus();
                    } else {
                        this._unwrapMarksById(tempId);
                        this._updateStatus('Gagal menyimpan highlight', true);
                    }
                })
                .catch(() => {
                    this._unwrapMarksById(tempId);
                    this._updateStatus('Koneksi gagal saat menyimpan', true);
                });
        }

        _updateHighlightFields(hlId, patch) {
            const marks = this.container.querySelectorAll('mark.sb-hl[data-hl-id="' + CSS.escape(String(hlId)) + '"]');
            if (!marks.length) return;

            if (patch.color) {
                marks.forEach((m) => {
                    this.cfg.colorPalette.forEach((c) => m.classList.remove('sb-hl-' + c.key));
                    m.classList.add('sb-hl-' + patch.color);
                });
            }
            this._updateStatus('Menyimpan perubahan...');

            const payload = {
                id_highlight: String(hlId),
                module_key: this.cfg.moduleKey
            };
            if (patch.color !== undefined) payload.color = patch.color;
            if (patch.note_text !== undefined) payload.note_text = String(patch.note_text || '').trim();

            this._adapterUpdate(payload)
                .then((res) => {
                    if (res && res.status === 'success') {
                        const item = this.highlights.find((h) => String(h.id_highlight) === String(hlId));
                        if (item) {
                            if (patch.color !== undefined) item.color = patch.color;
                            if (patch.note_text !== undefined) item.note_text = payload.note_text || null;
                        }
                        this._renderNotesAndBadges();
                        this._refreshStatus();
                    } else {
                        this._updateStatus('Gagal memperbarui highlight', true);
                    }
                })
                .catch(() => this._updateStatus('Koneksi gagal saat memperbarui', true));
        }

        _deleteHighlightById(hlId) {
            this._unwrapMarksById(hlId);
            this.highlights = this.highlights.filter((h) => String(h.id_highlight) !== String(hlId));
            this._renderNotesAndBadges();
            this._updateStatus('Menghapus...');

            this._adapterRemove(hlId)
                .then((res) => {
                    if (res && res.status === 'success') {
                        this._refreshStatus();
                    } else {
                        this._updateStatus('Gagal menghapus di server', true);
                    }
                })
                .catch(() => this._updateStatus('Koneksi gagal saat menghapus', true));
        }

        clearAllDisplayed() {
            const scopeEls = this.container.querySelectorAll('[' + this.cfg.scopeAttr + ']');
            const scopeSet = new Set();
            scopeEls.forEach((el) => {
                const sc = el.getAttribute(this.cfg.scopeAttr);
                if (sc) scopeSet.add(sc);
            });
            const scopes = Array.from(scopeSet);
            if (!scopes.length) return;

            const removable = this.highlights.filter((h) => !h.is_locked && h.ann_type !== 'comment' && scopes.includes(String(h.scope_code)));
            if (!removable.length) {
                this._updateStatus('Tidak ada stabilo milik Anda yang dapat dihapus');
                return;
            }
            const hasLocked = this.highlights.some((h) => h.is_locked && scopes.includes(String(h.scope_code)));
            const confirmMsg = hasLocked
                ? ('Hapus ' + removable.length + ' stabilo & catatan milik Anda di halaman ini? (Stabilo milik Pemilik/peserta lain tetap aman)')
                : ('Hapus seluruh highlight & catatan (bawaan & manual) pada halaman yang sedang tampil (' + scopes.length + ' item)?');

            if (!window.confirm(confirmMsg)) {
                return;
            }

            const removableIds = new Set(removable.map((h) => String(h.id_highlight)));
            this.container.querySelectorAll('mark.sb-hl[data-hl-id]').forEach((m) => {
                if (removableIds.has(String(m.getAttribute('data-hl-id')))) {
                    this._unwrapElement(m);
                }
            });
            this.container.normalize();
            this.highlights = this.highlights.filter((h) => !removableIds.has(String(h.id_highlight)));
            this._renderNotesAndBadges();
            this._updateStatus('Membersihkan...');

            this._adapterClear(scopes)
                .then((res) => {
                    if (res && res.status === 'success') {
                        this._refreshStatus();
                    } else {
                        this._updateStatus('Gagal menghapus highlight', true);
                    }
                })
                .catch(() => this._updateStatus('Koneksi gagal saat membersihkan', true));
        }

        applyAllHighlights() {
            this.highlights.forEach((hl) => {
                if (hl.ann_type === 'comment') return;
                const selector = '[' + this.cfg.scopeAttr + '="' + CSS.escape(String(hl.scope_code)) + '"]'
                    + '[' + this.cfg.sectionAttr + '="' + CSS.escape(String(hl.section_key)) + '"]';
                const sectionEl = this.container.querySelector(selector);
                if (!sectionEl) return;
                this._applyQuoteToSection(sectionEl, hl);
            });
            this._renderNotesAndBadges();
        }

        _renderNotesAndBadges() {
            // Bersihkan badge & panel catatan lama terlebih dahulu
            this.container.querySelectorAll('sup.sb-hl-note-badge').forEach((b) => b.remove());
            this.container.querySelectorAll('.sb-hl-notes-panel').forEach((p) => p.remove());

            // Kelompokkan highlight yang punya note_text berdasarkan elemen kartu / wadah scope
            const scopeContainers = new Map();
            this.container.querySelectorAll('[' + this.cfg.scopeAttr + ']').forEach((secEl) => {
                const sc = secEl.getAttribute(this.cfg.scopeAttr);
                if (!sc || scopeContainers.has(sc)) return;
                const slot = this.container.querySelector('[' + this.cfg.notesSlotAttr + '="' + CSS.escape(sc) + '"]');
                if (slot) {
                    scopeContainers.set(sc, { target: slot, mode: 'slot' });
                    return;
                }
                const card = this.cfg.cardSelector ? secEl.closest(this.cfg.cardSelector) : null;
                if (card && this.container.contains(card)) {
                    scopeContainers.set(sc, { target: card, mode: 'append' });
                } else {
                    scopeContainers.set(sc, { target: secEl, mode: 'append' });
                }
            });

            const notesByScope = new Map();
            const seqPerScope = new Map();

            this.highlights.forEach((hl) => {
                if (hl.ann_type === 'comment') return;
                const idStr = String(hl.id_highlight || '');
                const noteTxt = String(hl.note_text || '').trim();
                const authorLabel = this._formatAuthorLabel(hl);
                const marks = this.container.querySelectorAll('mark.sb-hl[data-hl-id="' + CSS.escape(idStr) + '"]');

                if (marks.length) {
                    marks.forEach((m) => {
                        m.classList.toggle('sb-hl-has-note', noteTxt !== '');
                        let tip = '';
                        if (authorLabel) tip += '[' + authorLabel + '] ';
                        if (noteTxt !== '') tip += 'Catatan: ' + noteTxt + ' ';
                        tip += hl.is_locked ? '(Terkunci)' : '(Klik untuk edit / hapus)';
                        m.setAttribute('title', tip);
                    });
                }

                if (noteTxt === '') return;

                const sc = String(hl.scope_code || '');
                if (!scopeContainers.has(sc)) return;

                const num = (seqPerScope.get(sc) || 0) + 1;
                seqPerScope.set(sc, num);

                if (marks.length) {
                    const lastMark = marks[marks.length - 1];
                    const sup = document.createElement('sup');
                    sup.className = 'sb-hl-note-badge' + (hl.is_other_participant ? ' sb-hl-other-badge' : ' sb-hl-self-badge');
                    sup.setAttribute('data-hl-note-for', idStr);
                    sup.setAttribute('title', (authorLabel ? authorLabel + ': ' : '') + noteTxt);
                    sup.textContent = '[' + num + ']';
                    if (lastMark.parentNode) {
                        lastMark.parentNode.insertBefore(sup, lastMark.nextSibling);
                    }
                }

                if (!notesByScope.has(sc)) notesByScope.set(sc, []);
                notesByScope.get(sc).push({
                    num: num,
                    id_highlight: idStr,
                    color: hl.color || 'yellow',
                    exact_text: String(hl.exact_text || ''),
                    note_text: noteTxt,
                    author_label: authorLabel,
                    is_other: Boolean(hl.is_other_participant)
                });
            });

            notesByScope.forEach((list, sc) => {
                const dest = scopeContainers.get(sc);
                if (!dest || !dest.target || !list.length) return;

                const panel = document.createElement('div');
                panel.className = 'sb-hl-notes-panel';
                panel.setAttribute('data-hl-notes-scope', sc);

                const titleDiv = document.createElement('div');
                titleDiv.className = 'sb-hl-notes-title';
                titleDiv.textContent = 'Catatan Anotasi Teks (' + list.length + ')';
                panel.appendChild(titleDiv);

                const ul = document.createElement('ul');
                ul.className = 'sb-hl-notes-list';
                list.forEach((entry) => {
                    const li = document.createElement('li');
                    li.className = 'sb-hl-note-item' + (entry.is_other ? ' sb-hl-other-note' : ' sb-hl-self-note');

                    const numBadge = document.createElement('span');
                    numBadge.className = 'sb-hl-note-num sb-hl-' + entry.color;
                    numBadge.textContent = '[' + entry.num + ']';

                    li.appendChild(numBadge);
                    li.appendChild(document.createTextNode(' '));

                    if (entry.author_label) {
                        const authSpan = document.createElement('span');
                        authSpan.className = 'sb-hl-note-author';
                        authSpan.textContent = entry.author_label;
                        li.appendChild(authSpan);
                        li.appendChild(document.createTextNode(' '));
                    }
                    li.style.cursor = 'pointer';
                    li.setAttribute('title', 'Klik untuk lihat teks stabilo & pembuatnya');
                    li.addEventListener('click', () => {
                        const mk = this.container.querySelector('mark.sb-hl[data-hl-id="' + CSS.escape(String(entry.id_highlight)) + '"]');
                        if (mk) {
                            mk.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            setTimeout(() => this._onMarkClicked(mk), 220);
                        }
                    });

                    const quoteSpan = document.createElement('span');
                    quoteSpan.className = 'sb-hl-note-quote';
                    const qText = entry.exact_text.length > 85 ? entry.exact_text.slice(0, 82) + '...' : entry.exact_text;
                    quoteSpan.textContent = '"' + qText + '"';

                    const bodySpan = document.createElement('span');
                    bodySpan.className = 'sb-hl-note-body';
                    bodySpan.textContent = entry.note_text;

                    li.appendChild(quoteSpan);
                    li.appendChild(document.createTextNode(' \u2192 '));
                    li.appendChild(bodySpan);
                    ul.appendChild(li);
                });
                panel.appendChild(ul);
                dest.target.appendChild(panel);
            });
        }

        _applyQuoteToSection(sectionEl, hl) {
            const exact = String(hl.exact_text || '').replace(/\s+/g, ' ').trim();
            if (!exact) return;

            const textNodes = this._collectEligibleTextNodes(sectionEl);
            if (!textNodes.length) return;

            const chars = [];
            let normStr = '';
            let lastWasSpace = false;

            textNodes.forEach((node) => {
                const val = node.nodeValue || '';
                for (let i = 0; i < val.length; i++) {
                    const ch = val[i];
                    const isSp = /\s/.test(ch);
                    if (isSp) {
                        if (!lastWasSpace) {
                            normStr += ' ';
                            chars.push({ node, offset: i });
                            lastWasSpace = true;
                        }
                    } else {
                        normStr += ch;
                        chars.push({ node, offset: i });
                        lastWasSpace = false;
                    }
                }
            });

            const matches = [];
            let searchFrom = 0;
            while (searchFrom < normStr.length) {
                const idx = normStr.indexOf(exact, searchFrom);
                if (idx === -1) break;
                let score = 0;
                const pref = String(hl.prefix_text || '').replace(/\s+/g, ' ').trim();
                const suff = String(hl.suffix_text || '').replace(/\s+/g, ' ').trim();
                if (pref) {
                    const before = normStr.slice(Math.max(0, idx - pref.length - 4), idx);
                    if (before.includes(pref.slice(-15))) score += 2;
                }
                if (suff) {
                    const after = normStr.slice(idx + exact.length, idx + exact.length + suff.length + 4);
                    if (after.includes(suff.slice(0, 15))) score += 2;
                }
                matches.push({ idx, score });
                searchFrom = idx + 1;
            }
            if (!matches.length) return;
            matches.sort((a, b) => b.score - a.score);

            const startIdx = matches[0].idx;
            const endIdx = startIdx + exact.length - 1;
            if (!chars[startIdx] || !chars[endIdx]) return;

            const startPos = chars[startIdx];
            const endPos = chars[endIdx];
            const range = document.createRange();
            try {
                range.setStart(startPos.node, startPos.offset);
                range.setEnd(endPos.node, endPos.offset + 1);
                this._wrapRangeInMarks(range, hl.color || 'yellow', String(hl.id_highlight), {
                    isLocked: Boolean(hl.is_locked),
                    isOther: Boolean(hl.is_other_participant),
                    authorLabel: this._formatAuthorLabel(hl)
                });
            } catch (e) {
                // Abaikan range yang tidak valid
            }
        }

        _collectEligibleTextNodes(rootEl) {
            const nodes = [];
            const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
                acceptNode: (n) => {
                    if (!n.nodeValue || !n.nodeValue.length) return NodeFilter.FILTER_REJECT;
                    const p = n.parentElement;
                    if (!p) return NodeFilter.FILTER_REJECT;
                    if (p.closest('mark.sb-hl, sup.sb-hl-note-badge, .sb-hl-notes-panel, script, style, .no-print')) return NodeFilter.FILTER_REJECT;
                    return NodeFilter.FILTER_ACCEPT;
                }
            });
            let cur;
            while ((cur = walker.nextNode())) {
                nodes.push(cur);
            }
            return nodes;
        }

        _wrapRangeInMarks(range, color, hlId, meta) {
            const mInfo = meta || {};
            const root = range.commonAncestorContainer;
            const baseEl = (root.nodeType === Node.ELEMENT_NODE) ? root : root.parentElement;
            if (!baseEl) return [];

            const segments = [];
            const walker = document.createTreeWalker(baseEl, NodeFilter.SHOW_TEXT, {
                acceptNode: (n) => {
                    if (!n.nodeValue || !n.nodeValue.length) return NodeFilter.FILTER_REJECT;
                    const p = n.parentElement;
                    if (!p || p.closest('mark.sb-hl, sup.sb-hl-note-badge, .sb-hl-notes-panel, script, style, .no-print')) return NodeFilter.FILTER_REJECT;
                    try {
                        return range.intersectsNode(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
                    } catch (e) {
                        return NodeFilter.FILTER_REJECT;
                    }
                }
            });

            let tn;
            while ((tn = walker.nextNode())) {
                const startOff = (tn === range.startContainer) ? range.startOffset : 0;
                const endOff = (tn === range.endContainer) ? range.endOffset : tn.nodeValue.length;
                if (endOff > startOff) {
                    segments.push({ node: tn, start: startOff, end: endOff });
                }
            }

            const created = [];
            segments.forEach((seg) => {
                let targetNode = seg.node;
                if (seg.end < targetNode.nodeValue.length) {
                    targetNode.splitText(seg.end);
                }
                if (seg.start > 0) {
                    targetNode = targetNode.splitText(seg.start);
                }
                if (!targetNode.nodeValue || !targetNode.nodeValue.trim().length) {
                    return;
                }
                const mark = document.createElement('mark');
                mark.className = 'sb-hl sb-hl-' + color + (mInfo.isOther ? ' sb-hl-other' : ' sb-hl-self') + (mInfo.isLocked ? ' sb-hl-locked' : '');
                mark.setAttribute('data-hl-id', String(hlId));
                if (mInfo.isLocked) mark.setAttribute('data-hl-locked', '1');
                if (mInfo.authorLabel) mark.setAttribute('data-hl-author', String(mInfo.authorLabel));
                mark.setAttribute('title', mInfo.isLocked ? 'Terkunci' : 'Klik untuk ubah warna, tambah catatan, atau hapus highlight');
                targetNode.parentNode.insertBefore(mark, targetNode);
                mark.appendChild(targetNode);
                created.push(mark);
            });
            return created;
        }

        _unwrapMarksById(hlId) {
            const marks = this.container.querySelectorAll('mark.sb-hl[data-hl-id="' + CSS.escape(String(hlId)) + '"]');
            marks.forEach((m) => this._unwrapElement(m));
            this.container.normalize();
        }

        _unwrapElement(el) {
            const parent = el.parentNode;
            if (!parent) return;
            while (el.firstChild) {
                parent.insertBefore(el.firstChild, el);
            }
            parent.removeChild(el);
        }

        _updateStatus(text, isErr) {
            if (!this.statusEl) return;
            this.statusEl.textContent = text;
            this.statusEl.style.color = isErr ? '#fca5a5' : '#86efac';
        }
    }

    global.SimrsPrintHighlighter = SimrsPrintHighlighter;
})(window);
