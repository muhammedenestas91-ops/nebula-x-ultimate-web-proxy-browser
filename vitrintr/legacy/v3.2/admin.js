'use strict';

// ============================================================
// VitrinTR v3 — 9-Tab Admin Control Panel (Modular, Zero Inline Events)
// ============================================================
(function () {
    const D = window.VitrinData;

    function app() {
        return window.VitrinApp;
    }

    const ADMIN_TABS = [
        { id: 'overview', icon: 'bar-chart-3', key: 'adm_overview' },
        { id: 'cms', icon: 'sliders-horizontal', key: 'adm_cms' },
        { id: 'stores', icon: 'store', key: 'adm_stores' },
        { id: 'cats', icon: 'grid-2x2', key: 'adm_cats' },
        { id: 'deals', icon: 'ticket-percent', key: 'adm_deals' },
        { id: 'users', icon: 'users', key: 'adm_users' },
        { id: 'reviews', icon: 'message-square', key: 'adm_reviews' },
        { id: 'inbox', icon: 'inbox', key: 'adm_inbox' },
        { id: 'settings', icon: 'settings', key: 'adm_settings' }
    ];

    function openAdminLoginOrPanel() {
        const A = app();
        if (A.isAdmin()) {
            openAdminPanel();
        } else {
            A.state._openAdminAfterLogin = true;
            A.openAuthModal('login');
        }
    }

    function openAdminPanel(tab) {
        const A = app();
        if (!A.isAdmin()) return openAdminLoginOrPanel();
        if (tab) A.state.adminTab = tab;
        const dd = document.getElementById('userDropdown');
        if (dd) dd.classList.add('hidden');
        const ov = document.getElementById('adminOverlay');
        const wasHidden = ov.classList.contains('hidden');
        ov.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
        if (wasHidden) A.registerModalOpen('adminOverlay');
        renderAdminPanel();
    }

    function closeAdminPanel() {
        const A = app();
        const ov = document.getElementById('adminOverlay');
        if (!ov || ov.classList.contains('hidden')) return;
        ov.classList.add('hidden');
        document.body.style.overflow = '';
        A.registerModalClose('adminOverlay');
        destroyAdminCharts();
        A.applySiteSettings();
        A.renderAll();
        A.syncJsonLd();
    }

    function setAdminTab(tabId) {
        const A = app();
        A.state.adminTab = tabId;
        A.state.editingStoreId = null;
        A.state.editingCatId = null;
        A.state.editingDealId = null;
        renderAdminPanel();
    }

    function destroyAdminCharts() {
        const A = app();
        Object.values(A.state.charts).forEach(ch => { try { ch.destroy(); } catch {} });
        A.state.charts = {};
    }

    function renderAdminPanel() {
        const A = app();
        const { state, t } = A;
        const unread = state.messages.filter(m => m.status === 'unread').length;
        const curTabObj = ADMIN_TABS.find(x => x.id === state.adminTab) || ADMIN_TABS[0];
        document.getElementById('adminTabTitle').textContent = t(curTabObj.key);

        document.getElementById('adminDesktopNav').innerHTML = ADMIN_TABS.map(tb => {
            const act = state.adminTab === tb.id;
            const badge = tb.id === 'inbox' && unread > 0
                ? `<span class="ml-auto px-2 py-0.5 rounded-full bg-brand-static text-white text-[10px] font-bold">${unread}</span>`
                : '';
            return `
                <button type="button" data-action="admin-tab" data-tab="${tb.id}" class="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors ${act ? 'bg-gray-900 dark:bg-white text-white dark:text-gray-900' : 'v-sub hover:bg-gray-100 dark:hover:bg-[#1F2630]'}">
                    <i data-lucide="${tb.icon}" class="w-4 h-4 shrink-0"></i>
                    <span class="truncate">${t(tb.key)}</span>
                    ${badge}
                </button>
            `;
        }).join('');

        document.getElementById('adminMobileNav').innerHTML = ADMIN_TABS.map(tb => {
            const act = state.adminTab === tb.id;
            return `<button type="button" data-action="admin-tab" data-tab="${tb.id}" class="px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap ${act ? 'bg-gray-900 dark:bg-white text-white dark:text-gray-900' : 'v-elev v-sub'}">${t(tb.key)}${tb.id === 'inbox' && unread ? ` (${unread})` : ''}</button>`;
        }).join('');

        const content = document.getElementById('adminContent');
        destroyAdminCharts();

        if (state.adminTab === 'overview') renderAdminOverview(content);
        else if (state.adminTab === 'cms') renderAdminCMS(content);
        else if (state.adminTab === 'stores') renderAdminStores(content);
        else if (state.adminTab === 'cats') renderAdminCategories(content);
        else if (state.adminTab === 'deals') renderAdminDeals(content);
        else if (state.adminTab === 'users') renderAdminUsers(content);
        else if (state.adminTab === 'reviews') renderAdminReviews(content);
        else if (state.adminTab === 'inbox') renderAdminInbox(content);
        else if (state.adminTab === 'settings') renderAdminSettings(content);

        if (window.lucide) lucide.createIcons();
    }

    // ------------------------------------------------------------
    // TAB 1: OVERVIEW & ANALYTICS
    // ------------------------------------------------------------
    function renderAdminOverview(el) {
        const A = app();
        const { state, escapeHtml, renderStoreLogo, verifyLogosIn, isDealExpired } = A;
        const totalClicks = Object.values(state.analytics.storeClicks).reduce((a, b) => a + b, 0);
        const unread = state.messages.filter(m => m.status === 'unread').length;
        const avgRating = state.reviews.length
            ? (state.reviews.reduce((a, r) => a + r.rating, 0) / state.reviews.length).toFixed(1)
            : '4.7';
        const activeLiveDeals = state.deals.filter(d => d.active !== false && !isDealExpired(d)).length;

        const topStores = Object.entries(state.analytics.storeClicks)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 6)
            .map(([id, cnt]) => ({ store: state.stores.find(s => s.id === id), cnt }))
            .filter(x => x.store);

        const topSearches = Object.entries(state.analytics.searches)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10);

        el.innerHTML = `
            <div class="space-y-6 max-w-6xl mx-auto">
                <div class="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
                    <div class="v-card p-4 rounded-2xl border v-border">
                        <div class="text-xs v-muted font-medium">${state.lang === 'tr' ? 'Toplam Ziyaret' : 'Total Visits'}</div>
                        <div class="text-2xl font-extrabold v-text mt-1">${state.analytics.totalVisits.toLocaleString('tr-TR')}</div>
                    </div>
                    <div class="v-card p-4 rounded-2xl border v-border">
                        <div class="text-xs v-muted font-medium">${state.lang === 'tr' ? 'Mağaza Tıklaması' : 'Store Clicks'}</div>
                        <div class="text-2xl font-extrabold text-brand mt-1">${totalClicks.toLocaleString('tr-TR')}</div>
                    </div>
                    <div class="v-card p-4 rounded-2xl border v-border">
                        <div class="text-xs v-muted font-medium">${state.lang === 'tr' ? 'Aktif Mağaza / Kupon' : 'Active Stores / Deals'}</div>
                        <div class="text-2xl font-extrabold v-text mt-1">${state.stores.filter(s => s.active !== false).length} <span class="text-sm v-muted">/ ${activeLiveDeals}</span></div>
                    </div>
                    <div class="v-card p-4 rounded-2xl border v-border">
                        <div class="text-xs v-muted font-medium">${state.lang === 'tr' ? 'Yorum / Ort. Puan' : 'Reviews / Avg'}</div>
                        <div class="text-2xl font-extrabold v-text mt-1">${state.reviews.length} <span class="text-sm text-amber-500">(${avgRating}★)</span></div>
                    </div>
                    <button type="button" data-action="admin-tab" data-tab="inbox" class="v-card p-4 rounded-2xl border v-border col-span-2 lg:col-span-1 text-left hover:border-brand transition-colors">
                        <div class="text-xs v-muted font-medium">${state.lang === 'tr' ? 'Okunmamış Bildirim' : 'Unread Inbox'}</div>
                        <div class="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1">${unread}</div>
                    </button>
                </div>

                <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div class="lg:col-span-2 v-card p-5 rounded-2xl border v-border">
                        <h3 class="text-sm font-bold v-text mb-3">${state.lang === 'tr' ? 'Son 7 Gün Ziyaret & Mağaza Tıklamaları' : 'Last 7 Days Visits & Store Clicks'}</h3>
                        <div class="h-64"><canvas id="trafficChart"></canvas></div>
                    </div>
                    <div class="v-card p-5 rounded-2xl border v-border">
                        <h3 class="text-sm font-bold v-text mb-3">${state.lang === 'tr' ? 'Kategori İlgi Dağılımı' : 'Category Distribution'}</h3>
                        <div class="h-64"><canvas id="catChart"></canvas></div>
                    </div>
                </div>

                <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div class="v-card p-5 rounded-2xl border v-border">
                        <h3 class="text-sm font-bold v-text mb-3">${state.lang === 'tr' ? 'En Çok Tıklanan Mağazalar' : 'Top Clicked Stores'}</h3>
                        <div class="divide-y v-border text-xs">
                            ${topStores.map((item, i) => `
                                <div class="py-2.5 flex items-center justify-between gap-2">
                                    <div class="flex items-center gap-2.5 min-w-0">
                                        <span class="w-5 v-muted font-bold">#${i + 1}</span>
                                        ${renderStoreLogo(item.store, 'xs', false)}
                                        <span class="font-semibold v-text truncate">${escapeHtml(item.store.name)}</span>
                                    </div>
                                    <span class="px-2.5 py-0.5 rounded-full v-elev font-bold v-text">${item.cnt}</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                    <div class="v-card p-5 rounded-2xl border v-border">
                        <h3 class="text-sm font-bold v-text mb-3">${state.lang === 'tr' ? 'En Çok Aranan Kelimeler' : 'Top Searched Keywords'}</h3>
                        <div class="flex flex-wrap gap-2">
                            ${topSearches.map(([kw, cnt]) => `
                                <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl v-elev border v-border text-xs font-semibold v-text">
                                    <span>${escapeHtml(kw)}</span>
                                    <span class="px-1.5 py-0.5 rounded-md v-card text-[11px] text-brand font-bold">${cnt}</span>
                                </span>
                            `).join('')}
                        </div>
                    </div>
                </div>
            </div>
        `;

        verifyLogosIn(el);
        if (window.Chart) {
            const isDark = document.documentElement.classList.contains('dark');
            const tickColor = isDark ? '#9CA3AF' : '#4B5563';
            const gridColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';
            const ctx1 = document.getElementById('trafficChart').getContext('2d');
            state.charts.traffic = new Chart(ctx1, {
                type: 'line',
                data: {
                    labels: state.analytics.daily.map(d => d.label),
                    datasets: [
                        {
                            label: state.lang === 'tr' ? 'Ziyaret' : 'Visits',
                            data: state.analytics.daily.map(d => d.visits),
                            borderColor: isDark ? '#F0F6FC' : '#111827',
                            backgroundColor: isDark ? 'rgba(240,246,252,0.08)' : 'rgba(17,24,39,0.06)',
                            fill: true,
                            tension: 0.35
                        },
                        {
                            label: state.lang === 'tr' ? 'Mağaza Tıklaması' : 'Clicks',
                            data: state.analytics.daily.map(d => d.clicks),
                            borderColor: state.settings.accentColor || '#E63946',
                            backgroundColor: 'rgba(230,57,70,0.10)',
                            fill: true,
                            tension: 0.35
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { position: 'bottom', labels: { color: tickColor } } },
                    scales: {
                        x: { ticks: { color: tickColor }, grid: { color: gridColor } },
                        y: { ticks: { color: tickColor }, grid: { color: gridColor } }
                    }
                }
            });

            const catEntries = Object.entries(state.analytics.catClicks).sort((a, b) => b[1] - a[1]).slice(0, 6);
            const ctx2 = document.getElementById('catChart').getContext('2d');
            state.charts.cat = new Chart(ctx2, {
                type: 'doughnut',
                data: {
                    labels: catEntries.map(([id]) => {
                        const c = state.categories.find(x => x.id === id);
                        return c ? (state.lang === 'tr' ? c.tr : c.en) : id;
                    }),
                    datasets: [{
                        data: catEntries.map(x => x[1]),
                        backgroundColor: ['#E63946', '#2563EB', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899'],
                        borderColor: isDark ? '#161B22' : '#FFFFFF'
                    }]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { color: tickColor } } } }
            });
        }
    }

    // ------------------------------------------------------------
    // TAB 2: LIVE CMS
    // ------------------------------------------------------------
    function renderAdminCMS(el) {
        const { state, escapeHtml, t } = app();
        const s = state.settings;
        const presets = ['#E63946', '#2563EB', '#059669', '#D97706', '#7C3AED', '#111827'];
        el.innerHTML = `
            <form data-form="admin-cms" class="max-w-3xl mx-auto v-card p-5 sm:p-6 rounded-2xl border v-border space-y-4">
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                        <label for="cmsSiteName" class="block text-xs font-semibold v-sub mb-1">Site Adı</label>
                        <input id="cmsSiteName" type="text" value="${escapeHtml(s.siteName)}" required class="w-full px-3.5 py-2.5 rounded-xl border v-border v-input text-sm">
                    </div>
                    <div>
                        <label for="cmsEmail" class="block text-xs font-semibold v-sub mb-1">İletişim E-postası</label>
                        <input id="cmsEmail" type="email" value="${escapeHtml(s.contactEmail)}" required class="w-full px-3.5 py-2.5 rounded-xl border v-border v-input text-sm">
                    </div>
                </div>

                <div>
                    <label for="cmsColor" class="block text-xs font-semibold v-sub mb-1.5">Ana Vurgu Rengi</label>
                    <div class="flex items-center gap-2 flex-wrap">
                        ${presets.map(col => `<button type="button" data-action="admin-set-color" data-value="${col}" aria-label="${col}" class="w-8 h-8 rounded-full border-2 border-white shadow" style="background:${col}"></button>`).join('')}
                        <input id="cmsColor" type="color" value="${escapeHtml(s.accentColor)}" class="w-10 h-8 rounded cursor-pointer border v-border">
                    </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t v-border">
                    <div>
                        <label for="cmsAnnTr" class="block text-xs font-semibold v-sub mb-1">Üst Duyuru Bandı (TR)</label>
                        <input id="cmsAnnTr" type="text" value="${escapeHtml(s.announcementTr)}" class="w-full px-3.5 py-2.5 rounded-xl border v-border v-input text-sm">
                    </div>
                    <div>
                        <label for="cmsAnnEn" class="block text-xs font-semibold v-sub mb-1">Top Announcement (EN)</label>
                        <input id="cmsAnnEn" type="text" value="${escapeHtml(s.announcementEn)}" class="w-full px-3.5 py-2.5 rounded-xl border v-border v-input text-sm">
                    </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                        <label for="cmsHeroTr" class="block text-xs font-semibold v-sub mb-1">Ana Başlık (TR)</label>
                        <input id="cmsHeroTr" type="text" value="${escapeHtml(s.heroTitleTr)}" class="w-full px-3.5 py-2.5 rounded-xl border v-border v-input text-sm">
                    </div>
                    <div>
                        <label for="cmsHeroEn" class="block text-xs font-semibold v-sub mb-1">Hero Title (EN)</label>
                        <input id="cmsHeroEn" type="text" value="${escapeHtml(s.heroTitleEn)}" class="w-full px-3.5 py-2.5 rounded-xl border v-border v-input text-sm">
                    </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                        <label for="cmsSubTr" class="block text-xs font-semibold v-sub mb-1">Alt Başlık (TR)</label>
                        <textarea id="cmsSubTr" rows="2" class="w-full px-3.5 py-2 rounded-xl border v-border v-input text-sm">${escapeHtml(s.heroSubTr)}</textarea>
                    </div>
                    <div>
                        <label for="cmsSubEn" class="block text-xs font-semibold v-sub mb-1">Subtitle (EN)</label>
                        <textarea id="cmsSubEn" rows="2" class="w-full px-3.5 py-2 rounded-xl border v-border v-input text-sm">${escapeHtml(s.heroSubEn)}</textarea>
                    </div>
                </div>

                <div class="flex flex-col sm:flex-row sm:flex-wrap gap-4 pt-3 border-t v-border">
                    <label class="inline-flex items-center gap-2 text-xs font-semibold v-sub cursor-pointer">
                        <input id="cmsShowAnn" type="checkbox" ${s.showAnnouncement ? 'checked' : ''} class="rounded accent-brand w-4 h-4">
                        <span>Üst Duyuru Bandını Göster</span>
                    </label>
                    <label class="inline-flex items-center gap-2 text-xs font-semibold v-sub cursor-pointer">
                        <input id="cmsShowHint" type="checkbox" ${s.showAdminHint !== false ? 'checked' : ''} class="rounded accent-brand w-4 h-4">
                        <span>Demo Yönetici Giriş İpucunu Göster (Üretim Modunda Kapatın)</span>
                    </label>
                    <label class="inline-flex items-center gap-2 text-xs font-semibold text-red-600 dark:text-red-400 cursor-pointer">
                        <input id="cmsMaint" type="checkbox" ${s.maintenanceMode ? 'checked' : ''} class="rounded accent-brand w-4 h-4">
                        <span>Bakım Modunu Aç</span>
                    </label>
                </div>

                <div class="pt-3 border-t v-border flex justify-end">
                    <button type="submit" class="px-5 py-2.5 rounded-xl bg-brand text-white text-xs font-semibold">${t('btn_save')}</button>
                </div>
            </form>
        `;
    }

    function saveAdminCMS(e) {
        e.preventDefault();
        const A = app();
        A.state.settings = {
            siteName: document.getElementById('cmsSiteName').value.trim() || 'VitrinTR',
            contactEmail: document.getElementById('cmsEmail').value.trim() || 'vitrin.tr72@gmail.com',
            accentColor: A.safeHexColor(document.getElementById('cmsColor').value, '#E63946'),
            announcementTr: document.getElementById('cmsAnnTr').value.trim(),
            announcementEn: document.getElementById('cmsAnnEn').value.trim(),
            heroTitleTr: document.getElementById('cmsHeroTr').value.trim(),
            heroTitleEn: document.getElementById('cmsHeroEn').value.trim(),
            heroSubTr: document.getElementById('cmsSubTr').value.trim(),
            heroSubEn: document.getElementById('cmsSubEn').value.trim(),
            showAnnouncement: document.getElementById('cmsShowAnn').checked,
            showAdminHint: document.getElementById('cmsShowHint').checked,
            maintenanceMode: document.getElementById('cmsMaint').checked
        };
        A.saveLS('settings', A.state.settings);
        A.applySiteSettings();
        A.showToast(A.t('toast_saved'));
    }

    // ------------------------------------------------------------
    // TAB 3: STORE MANAGEMENT (INCLUDES BRAND COLOR, SHIPPING & PAYMENTS)
    // ------------------------------------------------------------
    function renderAdminStores(el, prefillUrl = '', prefillName = '') {
        const A = app();
        const { state, escapeHtml, t } = A;
        const editSt = state.editingStoreId ? state.stores.find(s => s.id === state.editingStoreId) : null;
        const paySet = new Set(editSt && Array.isArray(editSt.paymentMethods) ? editSt.paymentMethods : ['card', 'troy']);
        const shipAmt = editSt && editSt.freeShippingLimit ? editSt.freeShippingLimit.amount : 500;

        el.innerHTML = `
            <div class="max-w-6xl mx-auto space-y-5">
                <form data-form="admin-store" class="v-card p-5 rounded-2xl border v-border space-y-3">
                    <div class="flex items-center justify-between">
                        <h3 class="text-sm font-bold v-text">${editSt ? 'Mağazayı Düzenle: ' + escapeHtml(editSt.name) : 'Yeni Mağaza Ekle'}</h3>
                        ${editSt ? `<button type="button" data-action="admin-cancel-store" class="text-xs font-semibold v-muted hover:v-text">${t('btn_cancel')}</button>` : ''}
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <input id="asName" type="text" required placeholder="Mağaza Adı" value="${editSt ? escapeHtml(editSt.name) : escapeHtml(prefillName)}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <select id="asCat" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                            ${state.categories.map(c => `<option value="${c.id}" ${editSt && editSt.category === c.id ? 'selected' : ''}>${escapeHtml(c.tr)}</option>`).join('')}
                        </select>
                        <input id="asUrl" type="url" required placeholder="https://www.ornek.com.tr" value="${editSt ? escapeHtml(editSt.url) : escapeHtml(prefillUrl)}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <input id="asSearchUrl" type="url" placeholder="Arama URL ({q} ile, örn: https://.../ara?q={q})" value="${editSt ? escapeHtml(editSt.searchUrl || '') : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="asTags" type="text" placeholder="Etiketler (virgülle: Koltuk, Masa)" value="${editSt ? escapeHtml((editSt.tags || []).join(', ')) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <div class="flex items-center gap-2 px-3 py-1.5 rounded-xl border v-border v-input text-xs">
                            <label for="asBrandColor" class="v-muted font-semibold shrink-0">Marka Rengi:</label>
                            <input id="asBrandColor" type="color" value="${escapeHtml((editSt && editSt.brandColor) || '#E63946')}" class="w-8 h-6 rounded cursor-pointer border-0 bg-transparent">
                            <input id="asFreeShip" type="number" min="0" step="50" value="${shipAmt}" placeholder="Ücretsiz Kargo (0=Koşulsuz)" title="Ücretsiz Kargo Limiti (TL, 0 = Koşulsuz Ücretsiz)" class="flex-1 min-w-0 bg-transparent v-text text-xs focus:outline-none border-l v-border pl-2">
                        </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input id="asPhoto" type="url" placeholder="Kapak Fotoğrafı URL (opsiyonel, https://)" value="${editSt ? escapeHtml(editSt.photo || '') : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="asLogoUrl" type="url" placeholder="Özel Yüksek Çözünürlüklü Logo URL (opsiyonel, https://)" value="${editSt ? escapeHtml(editSt.logoUrl || '') : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input id="asDescTr" type="text" required placeholder="Kısa Açıklama (TR)" value="${editSt ? escapeHtml(editSt.desc.tr) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="asDescEn" type="text" placeholder="Short Description (EN)" value="${editSt ? escapeHtml(editSt.desc.en) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <input id="asDelTr" type="text" placeholder="Teslimat TR (örn: 1-2 Gün)" value="${editSt ? escapeHtml(editSt.delivery.tr) : '1-3 Gün'}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="asInstTr" type="text" placeholder="Taksit TR (örn: 9 Taksit)" value="${editSt ? escapeHtml(editSt.installments.tr) : '6 Taksit'}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="asRetTr" type="text" placeholder="İade TR (örn: 14 Gün)" value="${editSt ? escapeHtml(editSt.returns.tr) : '14 Gün'}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <input id="asDelEn" type="text" placeholder="Delivery EN (e.g. 1-2 Days)" value="${editSt ? escapeHtml(editSt.delivery.en) : '1-3 Days'}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="asInstEn" type="text" placeholder="Installments EN (e.g. 9 Installments)" value="${editSt ? escapeHtml(editSt.installments.en) : '6 Installments'}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="asRetEn" type="text" placeholder="Returns EN (e.g. 14 Days)" value="${editSt ? escapeHtml(editSt.returns.en) : '14 Days'}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <input id="asBaseRating" type="number" step="0.1" min="1" max="5" placeholder="VitrinTR Taban Puanı (1-5)" value="${editSt ? (editSt.baseRating || 4.6) : 4.6}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="asSvScore" type="number" step="0.1" min="0" max="5" placeholder="Şikayetvar Puanı (0-5)" value="${editSt ? (editSt.sikayetvarScore || 3.5) : 3.5}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="asSvSlug" type="text" placeholder="Şikayetvar Slug (örn: bellona)" value="${editSt ? escapeHtml(editSt.sikayetvarSlug || editSt.id) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                    </div>
                    <div class="p-3 rounded-xl v-elev border v-border flex flex-wrap items-center gap-4 text-xs">
                        <span class="font-bold v-muted">Ödeme Yöntemleri:</span>
                        ${Object.entries(D.PAYMENT_METHOD_LABELS).map(([code, lbl]) => `
                            <label class="inline-flex items-center gap-1.5 font-semibold v-sub cursor-pointer">
                                <input type="checkbox" name="asPayMethod" value="${code}" ${paySet.has(code) ? 'checked' : ''} class="rounded accent-brand w-3.5 h-3.5">
                                <span>${escapeHtml(lbl.tr)}</span>
                            </label>
                        `).join('')}
                    </div>
                    <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div class="flex flex-wrap items-center gap-4">
                            <label class="inline-flex items-center gap-2 text-xs font-semibold v-sub cursor-pointer">
                                <input id="asFeatured" type="checkbox" ${editSt && editSt.featured ? 'checked' : ''} class="rounded accent-brand w-4 h-4">
                                <span>Öne Çıkan Mağaza</span>
                            </label>
                            <label class="inline-flex items-center gap-2 text-xs font-semibold v-sub cursor-pointer">
                                <input id="asVerified" type="checkbox" ${!editSt || editSt.verified !== false ? 'checked' : ''} class="rounded accent-brand w-4 h-4">
                                <span>Doğrulanmış Mağaza (✓)</span>
                            </label>
                        </div>
                        <button type="submit" class="px-5 py-2 rounded-xl bg-brand text-white text-xs font-semibold">${editSt ? t('btn_save') : 'Mağaza Ekle'}</button>
                    </div>
                </form>

                <div class="v-card rounded-2xl border v-border overflow-hidden">
                    <div class="p-4 border-b v-border flex flex-wrap items-center justify-between gap-2">
                        <span class="text-xs font-bold v-text">Mağaza Listesi (${state.stores.length})</span>
                        <div class="flex flex-wrap items-center gap-2">
                            <select data-change-action="admin-store-cat-filter" class="px-3 py-1.5 rounded-xl border v-border v-input text-xs">
                                <option value="all" ${state.adminStoreCatFilter === 'all' ? 'selected' : ''}>Tüm Kategoriler</option>
                                ${state.categories.map(c => `<option value="${c.id}" ${state.adminStoreCatFilter === c.id ? 'selected' : ''}>${escapeHtml(c.tr)}</option>`).join('')}
                            </select>
                            <input id="adminStoreFilter" type="text" data-input-action="admin-store-search" value="${escapeHtml(state.adminStoreQuery)}" placeholder="Mağaza ara..." class="px-3 py-1.5 rounded-xl border v-border v-input text-xs w-44">
                        </div>
                    </div>
                    <div id="adminStoresList" class="divide-y v-border max-h-[440px] overflow-y-auto">
                        ${renderAdminStoresRows(getFilteredAdminStores())}
                    </div>
                </div>
            </div>
        `;
    }

    function getFilteredAdminStores() {
        const A = app();
        const { state, trMatches } = A;
        return state.stores.filter(s => {
            if (state.adminStoreCatFilter !== 'all' && s.category !== state.adminStoreCatFilter) return false;
            if (state.adminStoreQuery.trim() && !trMatches(s.name + ' ' + s.domain, state.adminStoreQuery)) return false;
            return true;
        });
    }

    function renderAdminStoresRows(list) {
        const A = app();
        const { state, escapeHtml, safeHexColor, t } = A;
        if (!list.length) return '<div class="p-6 text-center text-xs v-muted">Eşleşen mağaza bulunamadı.</div>';
        return list.map(s => {
            const c = state.categories.find(x => x.id === s.category);
            return `
                <div class="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div class="flex items-center gap-3 min-w-0">
                        <span class="w-3 h-3 rounded-full shrink-0 border border-black/10" style="background:${safeHexColor(s.brandColor)}"></span>
                        <div class="min-w-0">
                            <div class="font-bold v-text truncate">
                                ${escapeHtml(s.name)}
                                ${s.featured ? '<span class="text-amber-500 ml-1">★</span>' : ''}
                                ${s.verified ? '<span class="text-emerald-500 ml-1">✓</span>' : ''}
                            </div>
                            <div class="text-[11px] v-muted truncate">${c ? escapeHtml(c.tr) : ''} · ${escapeHtml(s.domain)} · ${escapeHtml(s.freeShippingLimit ? s.freeShippingLimit.tr : '')}</div>
                        </div>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                        <button type="button" data-action="admin-toggle-store" data-id="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-lg font-semibold ${s.active !== false ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'v-elev v-muted'}">${s.active !== false ? 'Aktif' : 'Pasif'}</button>
                        <button type="button" data-action="admin-edit-store" data-id="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-lg v-elev hover:opacity-80 font-semibold v-text">${t('btn_edit')}</button>
                        <button type="button" data-action="admin-delete-store" data-id="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 font-semibold">${t('btn_delete')}</button>
                    </div>
                </div>
            `;
        }).join('');
    }

    function filterAdminStores() {
        const el = document.getElementById('adminStoresList');
        if (el) el.innerHTML = renderAdminStoresRows(getFilteredAdminStores());
    }

    function saveAdminStore(e) {
        e.preventDefault();
        const A = app();
        const { state } = A;
        const name = document.getElementById('asName').value.trim();
        const cat = document.getElementById('asCat').value;
        const rawUrl = document.getElementById('asUrl').value.trim();
        const safe = A.safeHttpsUrl(rawUrl);
        if (!safe) return A.showToast('Geçerli bir https:// adresi girin.', true);

        const domain = new URL(safe).hostname;
        const rawSearchUrl = document.getElementById('asSearchUrl').value.trim();
        const searchUrl = (rawSearchUrl && A.safeHttpsUrl(rawSearchUrl.replace('{q}', 'test'))) ? rawSearchUrl : safe;
        const tags = document.getElementById('asTags').value.split(',').map(x => x.trim()).filter(Boolean);
        const rawPhoto = (document.getElementById('asPhoto') && document.getElementById('asPhoto').value.trim()) || '';
        const rawLogoUrl = (document.getElementById('asLogoUrl') && document.getElementById('asLogoUrl').value.trim()) || '';
        const fallbackPhoto = (D.PHOTO_POOLS[cat] && D.PHOTO_POOLS[cat][0]) || D.PHOTO_POOLS['pazaryerleri'][0];
        const photo = (rawPhoto && A.safeHttpsUrl(rawPhoto)) || fallbackPhoto;
        const logoUrl = (rawLogoUrl && A.safeHttpsUrl(rawLogoUrl)) || '';
        const brandColor = A.safeHexColor(document.getElementById('asBrandColor').value, '#E63946');
        const freeShippingLimit = A.formatFreeShippingObj(document.getElementById('asFreeShip').value);
        const paymentMethods = Array.from(document.querySelectorAll('input[name="asPayMethod"]:checked')).map(el => el.value);
        const descTr = document.getElementById('asDescTr').value.trim();
        const descEn = document.getElementById('asDescEn').value.trim() || descTr;
        const delivery = { tr: document.getElementById('asDelTr').value.trim() || '1-3 Gün', en: document.getElementById('asDelEn').value.trim() || '1-3 Days' };
        const installments = { tr: document.getElementById('asInstTr').value.trim() || '6 Taksit', en: document.getElementById('asInstEn').value.trim() || '6 Installments' };
        const returns = { tr: document.getElementById('asRetTr').value.trim() || '14 Gün', en: document.getElementById('asRetEn').value.trim() || '14 Days' };
        const baseRating = Math.min(5, Math.max(1, parseFloat(document.getElementById('asBaseRating').value) || 4.6));
        const sikayetvarScore = Math.min(5, Math.max(0, parseFloat(document.getElementById('asSvScore').value) || 3.5));
        const sikayetvarSlug = document.getElementById('asSvSlug').value.trim() || A.trFold(name).replace(/[^a-z0-9]+/g, '-');
        const featured = document.getElementById('asFeatured').checked;
        const verified = document.getElementById('asVerified').checked;

        if (state.editingStoreId) {
            const idx = state.stores.findIndex(s => s.id === state.editingStoreId);
            if (idx > -1) {
                state.stores[idx] = {
                    ...state.stores[idx],
                    name, category: cat, url: safe, domain, searchUrl, photo, logoUrl, tags,
                    brandColor, freeShippingLimit, paymentMethods: paymentMethods.length ? paymentMethods : ['card'],
                    desc: { tr: descTr, en: descEn }, delivery, installments, returns,
                    baseRating, sikayetvarScore, sikayetvarSlug, featured, verified
                };
            }
            state.editingStoreId = null;
        } else {
            state.stores.unshift({
                id: 'st-' + Date.now(), name, domain, url: safe, category: cat, searchUrl, photo, logoUrl,
                brandColor, freeShippingLimit, paymentMethods: paymentMethods.length ? paymentMethods : ['card'],
                desc: { tr: descTr, en: descEn }, tags: tags.length ? tags : [name],
                delivery, installments, returns,
                baseRating, sikayetvarScore, sikayetvarSlug, active: true, featured, verified
            });
        }
        A.saveLS('stores', state.stores);
        A.syncJsonLd();
        renderAdminPanel();
        A.showToast(A.t('toast_saved'));
    }

    // ------------------------------------------------------------
    // TAB 4: CATEGORY MANAGEMENT
    // ------------------------------------------------------------
    function renderAdminCategories(el) {
        const { state, escapeHtml, t } = app();
        const editCat = state.editingCatId ? state.categories.find(c => c.id === state.editingCatId) : null;
        el.innerHTML = `
            <div class="max-w-5xl mx-auto space-y-5">
                <form data-form="admin-category" class="v-card p-5 rounded-2xl border v-border space-y-3">
                    <div class="flex items-center justify-between">
                        <h3 class="text-sm font-bold v-text">${editCat ? 'Kategoriyi Düzenle: ' + escapeHtml(editCat.tr) : 'Yeni Kategori Ekle'}</h3>
                        ${editCat ? `<button type="button" data-action="admin-cancel-cat" class="text-xs font-semibold v-muted">${t('btn_cancel')}</button>` : ''}
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input id="ncTr" type="text" required placeholder="Kategori Adı (TR)" value="${editCat ? escapeHtml(editCat.tr) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="ncEn" type="text" required placeholder="Category Name (EN)" value="${editCat ? escapeHtml(editCat.en) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input id="ncPhoto" type="url" placeholder="Kapak Fotoğrafı URL" value="${editCat ? escapeHtml(editCat.photo) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="ncKw" type="text" placeholder="Anahtar Kelimeler (arama eşleşmesi için)" value="${editCat ? escapeHtml(editCat.kw || '') : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                    </div>
                    <div class="flex justify-end">
                        <button type="submit" class="px-5 py-2 rounded-xl bg-brand text-white text-xs font-semibold">${editCat ? t('btn_save') : 'Kategori Ekle'}</button>
                    </div>
                </form>

                <div class="v-card rounded-2xl border v-border divide-y v-border">
                    ${state.categories.map((c, idx) => {
                        const cnt = state.stores.filter(s => s.category === c.id).length;
                        return `
                            <div class="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                                <div class="flex items-center gap-3 min-w-0">
                                    <img src="${c.photo}" data-fallback="hide" alt="" class="w-12 h-9 rounded-lg object-cover shrink-0">
                                    <div class="min-w-0">
                                        <div class="font-bold v-text truncate">${escapeHtml(c.tr)} / ${escapeHtml(c.en)}</div>
                                        <div class="text-[11px] v-muted">${cnt} mağaza · Sıra #${idx + 1}</div>
                                    </div>
                                </div>
                                <div class="flex items-center gap-1.5 flex-wrap">
                                    <button type="button" data-action="admin-move-cat" data-idx="${idx}" data-dir="-1" ${idx === 0 ? 'disabled' : ''} class="px-2 py-1.5 rounded-lg v-elev v-sub disabled:opacity-30 font-bold" title="Yukarı Taşı">↑</button>
                                    <button type="button" data-action="admin-move-cat" data-idx="${idx}" data-dir="1" ${idx === state.categories.length - 1 ? 'disabled' : ''} class="px-2 py-1.5 rounded-lg v-elev v-sub disabled:opacity-30 font-bold" title="Aşağı Taşı">↓</button>
                                    <button type="button" data-action="admin-edit-cat" data-id="${escapeHtml(c.id)}" class="px-2.5 py-1.5 rounded-lg v-elev v-text font-semibold">${t('btn_edit')}</button>
                                    <button type="button" data-action="admin-toggle-cat" data-id="${escapeHtml(c.id)}" class="px-2.5 py-1.5 rounded-lg font-semibold ${c.visible !== false ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'v-elev v-muted'}">${c.visible !== false ? 'Görünür' : 'Gizli'}</button>
                                    ${cnt === 0 ? `<button type="button" data-action="admin-delete-cat" data-id="${escapeHtml(c.id)}" class="px-2.5 py-1.5 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 font-semibold">${t('btn_delete')}</button>` : ''}
                                </div>
                            </div>
                        `;
                    }).join('')}
                </div>
            </div>
        `;
    }

    function saveAdminCategory(e) {
        e.preventDefault();
        const A = app();
        const { state } = A;
        const tr = document.getElementById('ncTr').value.trim();
        const en = document.getElementById('ncEn').value.trim();
        const photo = document.getElementById('ncPhoto').value.trim() || D.PHOTO_POOLS['pazaryerleri'][0];
        const kw = document.getElementById('ncKw').value.trim() || (tr + ' ' + en);
        if (state.editingCatId) {
            const idx = state.categories.findIndex(c => c.id === state.editingCatId);
            if (idx > -1) state.categories[idx] = { ...state.categories[idx], tr, en, photo, kw };
            state.editingCatId = null;
        } else {
            state.categories.push({ id: 'cat-' + Date.now(), tr, en, photo, kw, visible: true });
        }
        A.saveLS('categories', state.categories);
        renderAdminPanel();
        A.showToast(A.t('toast_saved'));
    }

    // ------------------------------------------------------------
    // TAB 5: DEALS & COUPONS MANAGEMENT (WITH EXPIRY & VOTE STATS)
    // ------------------------------------------------------------
    function renderAdminDeals(el) {
        const A = app();
        const { state, escapeHtml, isDealExpired, t } = A;
        const editD = state.editingDealId ? state.deals.find(d => d.id === state.editingDealId) : null;
        el.innerHTML = `
            <div class="max-w-5xl mx-auto space-y-5">
                <form data-form="admin-deal" class="v-card p-5 rounded-2xl border v-border space-y-3">
                    <div class="flex items-center justify-between">
                        <h3 class="text-sm font-bold v-text">${editD ? 'Kampanyayı Düzenle' : 'Yeni Kampanya / Kupon Ekle'}</h3>
                        ${editD ? `<button type="button" data-action="admin-cancel-deal" class="text-xs font-semibold v-muted">${t('btn_cancel')}</button>` : ''}
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <select id="adStore" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                            ${state.stores.map(s => `<option value="${s.id}" ${editD && editD.storeId === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
                        </select>
                        <input id="adDiscount" type="text" required placeholder="İndirim Rozeti (örn: %20 İndirim)" value="${editD ? escapeHtml(editD.discount) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="adCode" type="text" placeholder="Kupon Kodu (örn: VITRIN20)" value="${editD ? escapeHtml(editD.code || '') : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm font-mono uppercase">
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input id="adTitleTr" type="text" required placeholder="Kampanya Başlığı (TR)" value="${editD ? escapeHtml(editD.title.tr) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="adTitleEn" type="text" placeholder="Deal Title (EN)" value="${editD ? escapeHtml(editD.title.en) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input id="adDescTr" type="text" required placeholder="Kısa Açıklama (TR)" value="${editD ? escapeHtml(editD.desc.tr) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="adDescEn" type="text" placeholder="Short Description (EN)" value="${editD ? escapeHtml(editD.desc.en) : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input id="adExpires" type="date" value="${editD ? escapeHtml(editD.expires || '2026-12-31') : '2026-12-31'}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                        <input id="adUrl" type="url" placeholder="Özel Kampanya Linki (opsiyonel, https://)" value="${editD ? escapeHtml(editD.url || '') : ''}" class="px-3 py-2 rounded-xl border v-border v-input text-xs sm:text-sm">
                    </div>
                    <div class="flex items-center justify-between pt-1">
                        <label class="inline-flex items-center gap-2 text-xs font-semibold v-sub cursor-pointer">
                            <input id="adActive" type="checkbox" ${!editD || editD.active !== false ? 'checked' : ''} class="rounded accent-brand w-4 h-4">
                            <span>Yayında (Aktif)</span>
                        </label>
                        <button type="submit" class="px-5 py-2 rounded-xl bg-brand text-white text-xs font-semibold">${editD ? t('btn_save') : 'Kampanya Ekle'}</button>
                    </div>
                </form>

                <div class="v-card rounded-2xl border v-border divide-y v-border">
                    ${!state.deals.length ? '<div class="p-6 text-center text-xs v-muted">Henüz kampanya yok.</div>' : state.deals.map(d => {
                        const st = state.stores.find(s => s.id === d.storeId);
                        const expired = isDealExpired(d);
                        return `
                            <div class="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                                <div class="min-w-0">
                                    <div class="flex items-center gap-2 flex-wrap">
                                        <span class="font-bold v-text">${st ? escapeHtml(st.name) : escapeHtml(d.storeId)}</span>
                                        <span class="px-2 py-0.5 rounded-full bg-brand-soft text-brand font-bold text-[11px]">${escapeHtml(d.discount)}</span>
                                        ${d.code ? `<span class="px-2 py-0.5 rounded-md v-elev font-mono font-bold v-text">${escapeHtml(d.code)}</span>` : ''}
                                        ${expired ? '<span class="px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-500/20 text-red-600 dark:text-red-400 font-bold text-[10px]">Süresi Doldu</span>' : ''}
                                    </div>
                                    <div class="v-sub mt-0.5">${escapeHtml(d.title.tr)} · <span class="v-muted">Bitiş: ${escapeHtml(d.expires || '-')} · 👍 ${d.workedCount || 0} / 👎 ${d.failedCount || 0}</span></div>
                                </div>
                                <div class="flex items-center gap-1.5 shrink-0">
                                    <button type="button" data-action="admin-toggle-deal" data-id="${escapeHtml(d.id)}" class="px-2.5 py-1 rounded-lg font-semibold ${d.active !== false ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'v-elev v-muted'}">${d.active !== false ? 'Aktif' : 'Pasif'}</button>
                                    <button type="button" data-action="admin-edit-deal" data-id="${escapeHtml(d.id)}" class="px-2.5 py-1 rounded-lg v-elev font-semibold v-text">${t('btn_edit')}</button>
                                    <button type="button" data-action="admin-delete-deal" data-id="${escapeHtml(d.id)}" class="px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 font-semibold">${t('btn_delete')}</button>
                                </div>
                            </div>
                        `;
                    }).join('')}
                </div>
            </div>
        `;
    }

    function saveAdminDeal(e) {
        e.preventDefault();
        const A = app();
        const { state } = A;
        const storeId = document.getElementById('adStore').value;
        const st = state.stores.find(s => s.id === storeId);
        const discount = document.getElementById('adDiscount').value.trim();
        const code = document.getElementById('adCode').value.trim().toUpperCase();
        const titleTr = document.getElementById('adTitleTr').value.trim();
        const titleEn = document.getElementById('adTitleEn').value.trim() || titleTr;
        const descTr = document.getElementById('adDescTr').value.trim();
        const descEn = document.getElementById('adDescEn').value.trim() || descTr;
        const expires = document.getElementById('adExpires').value || '2026-12-31';
        const rawUrl = document.getElementById('adUrl').value.trim();
        const url = (rawUrl && A.safeHttpsUrl(rawUrl)) || (st ? st.url : 'https://www.trendyol.com');
        const active = document.getElementById('adActive').checked;

        const obj = { storeId, title: { tr: titleTr, en: titleEn }, desc: { tr: descTr, en: descEn }, discount, code, expires, url, active };
        if (state.editingDealId) {
            const idx = state.deals.findIndex(d => d.id === state.editingDealId);
            if (idx > -1) state.deals[idx] = { ...state.deals[idx], ...obj };
            state.editingDealId = null;
        } else {
            state.deals.unshift({ id: 'deal-' + Date.now(), ...obj, workedCount: 0, failedCount: 0 });
        }
        A.saveLS('deals', state.deals);
        renderAdminPanel();
        A.showToast(A.t('toast_saved'));
    }

    // ------------------------------------------------------------
    // TAB 6: MEMBER MANAGEMENT
    // ------------------------------------------------------------
    function renderAdminUsers(el) {
        const { state, escapeHtml, t } = app();
        el.innerHTML = `
            <div class="max-w-5xl mx-auto v-card rounded-2xl border v-border overflow-hidden">
                <div class="p-4 border-b v-border font-bold text-xs v-text">Kayıtlı Üyeler (${state.users.length})</div>
                <div class="divide-y v-border">
                    ${state.users.map(u => {
                        const revCnt = state.reviews.filter(r => r.userId === u.id).length;
                        const isSelf = u.id === state.currentUserId;
                        return `
                            <div class="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                                <div>
                                    <div class="font-bold v-text">${escapeHtml(u.first + ' ' + u.last)}
                                        <span class="ml-1.5 px-2 py-0.5 rounded-md text-[10px] ${u.role === 'admin' ? 'bg-gray-900 dark:bg-white text-white dark:text-gray-900' : 'v-elev v-sub'}">${u.role === 'admin' ? 'Yönetici' : 'Üye'}</span>
                                        ${u.status === 'suspended' ? '<span class="ml-1 px-2 py-0.5 rounded-md text-[10px] bg-red-100 dark:bg-red-500/20 text-red-600 dark:text-red-400">Askıda</span>' : ''}
                                    </div>
                                    <div class="text-[11px] v-muted mt-0.5">${escapeHtml(u.email)} · Kayıt: ${escapeHtml(u.joined || '-')} · ${revCnt} yorum</div>
                                </div>
                                ${isSelf ? '<span class="text-[11px] v-muted font-semibold">Aktif Oturum</span>' : `
                                    <div class="flex items-center gap-1.5 flex-wrap">
                                        <button type="button" data-action="admin-toggle-user-role" data-id="${escapeHtml(u.id)}" class="px-2.5 py-1 rounded-lg v-elev font-semibold v-text">${u.role === 'admin' ? 'Üye Yap' : 'Yönetici Yap'}</button>
                                        <button type="button" data-action="admin-toggle-user-status" data-id="${escapeHtml(u.id)}" class="px-2.5 py-1 rounded-lg ${u.status === 'suspended' ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'} font-semibold">${u.status === 'suspended' ? 'Aktifleştir' : 'Askıya Al'}</button>
                                        <button type="button" data-action="admin-delete-user" data-id="${escapeHtml(u.id)}" class="px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 font-semibold">${t('btn_delete')}</button>
                                    </div>
                                `}
                            </div>
                        `;
                    }).join('')}
                </div>
            </div>
        `;
    }

    // ------------------------------------------------------------
    // TAB 7: REVIEW MODERATION
    // ------------------------------------------------------------
    function renderAdminReviews(el) {
        const { state, escapeHtml, t } = app();
        el.innerHTML = `
            <div class="max-w-5xl mx-auto v-card rounded-2xl border v-border overflow-hidden">
                <div class="p-4 border-b v-border font-bold text-xs v-text">Tüm Değerlendirmeler (${state.reviews.length})</div>
                <div class="divide-y v-border">
                    ${!state.reviews.length ? '<p class="p-6 text-xs v-muted text-center">Henüz yorum yok.</p>' : state.reviews.map(r => {
                        const st = state.stores.find(s => s.id === r.storeId);
                        return `
                            <div class="p-4 flex flex-wrap items-start justify-between gap-3 text-xs">
                                <div class="flex-1 min-w-[220px]">
                                    <div class="font-bold v-text">${escapeHtml(r.author)} · <span class="text-brand">${st ? escapeHtml(st.name) : escapeHtml(r.storeId)}</span> · <span class="text-amber-500">${r.rating}★</span></div>
                                    <p class="v-sub mt-1">${escapeHtml(r.text)}</p>
                                    <div class="text-[11px] v-muted mt-1">${escapeHtml(r.date)} · 👍 ${r.helpfulCount || 0}</div>
                                </div>
                                <div class="flex items-center gap-1.5 shrink-0">
                                    <button type="button" data-action="admin-toggle-review" data-id="${escapeHtml(r.id)}" class="px-2.5 py-1 rounded-lg font-semibold ${r.hidden ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'v-elev v-text'}">${r.hidden ? 'Yayına Al' : 'Gizle'}</button>
                                    <button type="button" data-action="admin-delete-review" data-id="${escapeHtml(r.id)}" class="px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 font-semibold">${t('btn_delete')}</button>
                                </div>
                            </div>
                        `;
                    }).join('')}
                </div>
            </div>
        `;
    }

    // ------------------------------------------------------------
    // TAB 8: INBOX
    // ------------------------------------------------------------
    function getInboxTypeBadge(type) {
        const { escapeHtml } = app();
        const map = {
            broken_link: { label: 'Kırık Link / Bilgi Hatası', cls: 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/30' },
            store: { label: 'Mağaza Önerisi', cls: 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/30' },
            suggestion: { label: 'İstek & Öneri', cls: 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30' },
            bug: { label: 'Hata Bildirimi', cls: 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30' },
            partner: { label: 'İş Birliği', cls: 'bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-500/30' }
        };
        const info = map[type] || { label: type || 'Genel', cls: 'v-elev v-sub v-border' };
        return `<span class="px-2 py-0.5 rounded-md border text-[10px] font-bold ${info.cls}">${escapeHtml(info.label)}</span>`;
    }

    function renderAdminInbox(el) {
        const { state, escapeHtml, t } = app();
        const filtered = state.messages.filter(m => {
            if (state.adminInboxFilter === 'all') return true;
            if (state.adminInboxFilter === 'unread') return m.status === 'unread';
            return m.type === state.adminInboxFilter;
        });

        el.innerHTML = `
            <div class="max-w-5xl mx-auto space-y-3">
                <div class="p-4 rounded-2xl v-card border v-border flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div><span class="font-bold v-text">Gelen Kutusu</span> · <span class="v-muted">${escapeHtml(state.settings.contactEmail)}</span></div>
                    <div class="flex flex-wrap items-center gap-1.5">
                        ${[
                            ['all', 'Tümü'],
                            ['unread', 'Okunmamış'],
                            ['broken_link', 'Kırık Link'],
                            ['store', 'Mağaza Önerisi'],
                            ['suggestion', 'Öneri']
                        ].map(([k, lbl]) => `
                            <button type="button" data-action="admin-inbox-filter" data-value="${k}" class="px-2.5 py-1 rounded-lg font-semibold ${state.adminInboxFilter === k ? 'bg-brand-static text-white' : 'v-elev v-sub'}">${lbl}</button>
                        `).join('')}
                    </div>
                </div>

                ${!filtered.length ? '<div class="v-card p-8 rounded-2xl border v-border text-center text-xs v-muted">Bu filtrede mesaj bulunmuyor.</div>' : filtered.map(m => `
                    <div class="v-card p-4 rounded-2xl border ${m.status === 'unread' ? 'border-brand/50' : 'v-border'} space-y-2.5 text-xs">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                            <div class="flex items-center gap-2 flex-wrap">
                                ${m.status === 'unread' ? '<span class="w-2 h-2 rounded-full bg-brand-static"></span>' : ''}
                                <span class="font-bold v-text">${escapeHtml(m.name)}</span>
                                <span class="v-muted">(${escapeHtml(m.email)})</span>
                                ${getInboxTypeBadge(m.type)}
                            </div>
                            <span class="text-[11px] v-muted">${escapeHtml(m.date)}</span>
                        </div>
                        <p class="v-sub leading-relaxed">${escapeHtml(m.message)}</p>
                        ${m.storeUrl ? `<div class="text-[11px] text-brand font-semibold">Bağlantı: ${escapeHtml(m.storeUrl)} ${m.storeName ? `(${escapeHtml(m.storeName)})` : ''}</div>` : ''}
                        <div class="pt-2 flex flex-wrap items-center gap-2">
                            <button type="button" data-action="admin-mark-msg" data-id="${escapeHtml(m.id)}" class="px-3 py-1.5 rounded-lg v-elev hover:opacity-80 font-semibold v-text">${m.status === 'unread' ? 'Okundu İşaretle' : 'Okunmadı Yap'}</button>
                            <a href="mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent('Re: VitrinTR İletişim')}" class="px-3 py-1.5 rounded-lg bg-gray-900 dark:bg-white text-white dark:text-gray-900 font-semibold">E-posta ile Yanıtla ↗</a>
                            ${m.type === 'store' && m.storeUrl ? `<button type="button" data-action="admin-transfer-msg" data-id="${escapeHtml(m.id)}" class="px-3 py-1.5 rounded-lg bg-brand text-white font-semibold">Mağaza Ekle Formuna Aktar</button>` : ''}
                            ${m.type === 'broken_link' && m.storeId ? `<button type="button" data-action="admin-edit-reported" data-id="${escapeHtml(m.id)}" data-store="${escapeHtml(m.storeId)}" class="px-3 py-1.5 rounded-lg bg-brand text-white font-semibold">Mağazayı Düzenle</button>` : ''}
                            <button type="button" data-action="admin-delete-msg" data-id="${escapeHtml(m.id)}" class="ml-auto px-3 py-1.5 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 font-semibold">${t('btn_delete')}</button>
                        </div>
                    </div>
                `).join('')}
            </div>
        `;
    }

    // ------------------------------------------------------------
    // TAB 9: BACKUP, VALIDATED JSON IMPORT & RESET
    // ------------------------------------------------------------
    function renderAdminSettings(el) {
        el.innerHTML = `
            <div class="max-w-3xl mx-auto space-y-5">
                <form data-form="admin-password" class="v-card p-5 rounded-2xl border v-border space-y-3">
                    <h3 class="text-sm font-bold v-text">Yönetici Şifresini Değiştir</h3>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input id="admNewPass" type="password" required minlength="8" placeholder="Yeni Şifre (en az 8 karakter)" class="px-3.5 py-2.5 rounded-xl border v-border v-input text-sm">
                        <input id="admNewPass2" type="password" required minlength="8" placeholder="Yeni Şifre Tekrar" class="px-3.5 py-2.5 rounded-xl border v-border v-input text-sm">
                    </div>
                    <button type="submit" class="px-4 py-2 rounded-xl bg-brand text-white text-xs font-semibold">Şifreyi Güncelle</button>
                </form>

                <div class="v-card p-5 rounded-2xl border v-border space-y-4">
                    <div>
                        <h3 class="text-sm font-bold v-text">JSON Yedekleme & Geri Yükleme</h3>
                        <p class="text-xs v-muted mt-1">Tüm mağazaları, kategorileri, kampanyaları, yorumları ve site ayarlarını JSON olarak dışa aktarabilir veya doğrulanmış yedek dosyasından geri yükleyebilirsiniz.</p>
                    </div>
                    <div class="flex flex-wrap items-center gap-2.5">
                        <button type="button" data-action="admin-export-json" class="px-4 py-2.5 rounded-xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-semibold inline-flex items-center gap-1.5">
                            <i data-lucide="download" class="w-3.5 h-3.5"></i>
                            <span>JSON Dışa Aktar (Export)</span>
                        </button>
                        <label class="px-4 py-2.5 rounded-xl border v-border v-elev hover:border-brand text-xs font-semibold v-text cursor-pointer inline-flex items-center gap-1.5">
                            <i data-lucide="upload" class="w-3.5 h-3.5 text-brand"></i>
                            <span>JSON İçe Aktar / Geri Yükle</span>
                            <input id="jsonImportInput" type="file" accept="application/json,.json" data-change-action="admin-import-json" class="hidden">
                        </label>
                    </div>
                </div>

                <div class="v-card p-5 rounded-2xl border border-red-200 dark:border-red-500/30 space-y-3">
                    <h3 class="text-sm font-bold text-red-600 dark:text-red-400">Tehlikeli Bölge & Sıfırlama</h3>
                    <p class="text-xs v-muted">Analiz sayaçlarını sıfırlayabilir veya tüm uygulama verilerini fabrika varsayılanlarına (12 kategori, 102 mağaza, 10 kampanya) döndürebilirsiniz.</p>
                    <div class="flex flex-wrap gap-2.5">
                        <button type="button" data-action="admin-reset-analytics" class="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-semibold">Analiz İstatistiklerini Sıfırla</button>
                        <button type="button" data-action="admin-reset-defaults" class="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold">Varsayılan Verilere Sıfırla</button>
                    </div>
                </div>
            </div>
        `;
    }

    async function changeAdminPassword(e) {
        e.preventDefault();
        const A = app();
        const p1 = document.getElementById('admNewPass').value;
        const p2 = document.getElementById('admNewPass2').value;
        if (p1 !== p2 || p1.length < 8) return A.showToast('Şifreler eşleşmiyor veya 8 karakterden kısa.', true);
        const u = A.getUser();
        if (!u) return;
        u.salt = A.randomHex(16);
        u.hash = await A.hashPassword(p1, u.salt);
        A.saveLS('users', A.state.users);
        e.target.reset();
        A.showToast('Yönetici şifresi güncellendi.');
    }

    function exportAllDataJson() {
        const A = app();
        const { state } = A;
        const payload = {
            schemaVersion: 'vitrintr-3.0',
            exportedAt: new Date().toISOString(),
            settings: state.settings,
            categories: state.categories,
            stores: state.stores,
            deals: state.deals,
            users: state.users.map(({ salt, hash, ...safe }) => safe),
            reviews: state.reviews,
            messages: state.messages,
            analytics: state.analytics
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `vitrintr-backup-${A.getTodayIso()}.json`;
        a.click();
        URL.revokeObjectURL(url);
        A.showToast('JSON yedeği indirildi.');
    }

    function handleImportJson(el) {
        const A = app();
        const { state } = A;
        const file = el.files && el.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const data = JSON.parse(String(reader.result || ''));
                if (!data || typeof data !== 'object') throw new Error('Geçersiz JSON.');
                if (!Array.isArray(data.stores) || !Array.isArray(data.categories)) {
                    throw new Error('JSON dosyasında stores ve categories dizileri bulunamadı.');
                }
                const validCats = data.categories.filter(c => c && typeof c.id === 'string' && typeof c.tr === 'string');
                const validStores = data.stores.filter(s => s && typeof s.id === 'string' && typeof s.name === 'string' && A.safeHttpsUrl(s.url));
                if (!validCats.length || !validStores.length) {
                    throw new Error('Geçerli kategori veya mağaza verisi doğrulanamadı.');
                }
                state.categories = validCats;
                state.stores = validStores;
                if (data.settings && typeof data.settings === 'object') {
                    state.settings = Object.assign({}, D.DEFAULT_SETTINGS, data.settings);
                }
                if (Array.isArray(data.deals)) state.deals = data.deals;
                if (Array.isArray(data.reviews)) state.reviews = data.reviews;
                if (Array.isArray(data.messages)) state.messages = data.messages;
                if (data.analytics && typeof data.analytics === 'object') state.analytics = data.analytics;

                A.hydrateStores();
                A.saveLS('categories', state.categories);
                A.saveLS('stores', state.stores);
                A.saveLS('settings', state.settings);
                A.saveLS('deals', state.deals);
                A.saveLS('reviews', state.reviews);
                A.saveLS('messages', state.messages);
                A.saveLS('analytics', state.analytics);

                A.applySiteSettings();
                A.syncJsonLd();
                renderAdminPanel();
                A.showToast(`Yedek geri yüklendi (${validStores.length} mağaza, ${validCats.length} kategori).`);
            } catch (err) {
                A.showToast('İçe aktarma hatası: ' + (err.message || 'Bozuk JSON'), true);
            } finally {
                el.value = '';
            }
        };
        reader.readAsText(file);
    }

    function resetAnalyticsData() {
        const A = app();
        A.state.analytics = {
            totalVisits: 1,
            daily: A.state.analytics.daily.map(d => ({ ...d, visits: 0, clicks: 0 })),
            storeClicks: {},
            catClicks: {},
            searches: {}
        };
        A.saveLS('analytics', A.state.analytics);
        A.showToast('Analiz verileri sıfırlandı.');
    }

    function resetAllToDefaults() {
        const A = app();
        const { state } = A;
        const msg = state.lang === 'tr'
            ? 'Tüm mağaza, kategori, kupon, yorum ve ayar değişiklikleri varsayılana sıfırlansın mı?'
            : 'Reset all stores, categories, deals, reviews, and settings to factory defaults?';
        if (!window.confirm(msg)) return;

        state.settings = JSON.parse(JSON.stringify(D.DEFAULT_SETTINGS));
        state.categories = JSON.parse(JSON.stringify(D.DEFAULT_CATEGORIES));
        state.stores = JSON.parse(JSON.stringify(D.DEFAULT_STORES));
        state.deals = JSON.parse(JSON.stringify(D.DEFAULT_DEALS));
        state.reviews = JSON.parse(JSON.stringify(D.DEFAULT_REVIEWS));
        state.messages = JSON.parse(JSON.stringify(D.DEFAULT_MESSAGES));
        state.analytics = JSON.parse(JSON.stringify(D.DEFAULT_ANALYTICS));
        state.compareIds = [];
        state.recentlyViewed = [];
        state.couponVotes = {};

        A.saveLS('settings', state.settings);
        A.saveLS('categories', state.categories);
        A.saveLS('stores', state.stores);
        A.saveLS('deals', state.deals);
        A.saveLS('reviews', state.reviews);
        A.saveLS('messages', state.messages);
        A.saveLS('analytics', state.analytics);
        A.saveLS('compareIds', []);
        A.saveLS('recentlyViewed', []);
        A.saveLS('couponVotes', {});

        A.applySiteSettings();
        A.syncJsonLd();
        renderAdminPanel();
        A.showToast('Tüm veriler varsayılana sıfırlandı.');
    }

    // ------------------------------------------------------------
    // DELEGATED ACTION / FORM / INPUT / CHANGE DISPATCHERS
    // ------------------------------------------------------------
    function handleAction(action, el) {
        const A = app();
        const { state } = A;

        switch (action) {
            case 'open-admin':
                openAdminPanel();
                return true;
            case 'open-admin-or-login':
                openAdminLoginOrPanel();
                return true;
            case 'close-admin':
                closeAdminPanel();
                return true;
            case 'admin-mobile-drawer':
                document.getElementById('adminMobileNav').scrollIntoView({ behavior: 'smooth' });
                return true;
            case 'admin-tab':
                setAdminTab(el.dataset.tab || 'overview');
                return true;
            case 'admin-set-color': {
                const c = document.getElementById('cmsColor');
                if (c) c.value = el.dataset.value || '#E63946';
                return true;
            }
            case 'admin-cancel-store':
                state.editingStoreId = null;
                renderAdminPanel();
                return true;
            case 'admin-edit-store':
                state.editingStoreId = el.dataset.id;
                renderAdminPanel();
                return true;
            case 'admin-toggle-store': {
                const s = state.stores.find(x => x.id === el.dataset.id);
                if (s) { s.active = s.active === false; A.saveLS('stores', state.stores); filterAdminStores(); }
                return true;
            }
            case 'admin-delete-store':
                state.stores = state.stores.filter(x => x.id !== el.dataset.id);
                A.saveLS('stores', state.stores);
                A.syncJsonLd();
                renderAdminPanel();
                A.showToast(A.t('toast_saved'));
                return true;
            case 'admin-cancel-cat':
                state.editingCatId = null;
                renderAdminPanel();
                return true;
            case 'admin-edit-cat':
                state.editingCatId = el.dataset.id;
                renderAdminPanel();
                return true;
            case 'admin-move-cat': {
                const idx = parseInt(el.dataset.idx, 10);
                const dir = parseInt(el.dataset.dir, 10);
                const target = idx + dir;
                if (target >= 0 && target < state.categories.length) {
                    const tmp = state.categories[idx];
                    state.categories[idx] = state.categories[target];
                    state.categories[target] = tmp;
                    A.saveLS('categories', state.categories);
                    renderAdminPanel();
                }
                return true;
            }
            case 'admin-toggle-cat': {
                const c = state.categories.find(x => x.id === el.dataset.id);
                if (c) { c.visible = c.visible === false; A.saveLS('categories', state.categories); renderAdminPanel(); }
                return true;
            }
            case 'admin-delete-cat': {
                const id = el.dataset.id;
                if (state.stores.some(s => s.category === id)) {
                    A.showToast('İçinde mağaza bulunan kategori silinemez.', true);
                    return true;
                }
                state.categories = state.categories.filter(c => c.id !== id);
                A.saveLS('categories', state.categories);
                renderAdminPanel();
                A.showToast(A.t('toast_saved'));
                return true;
            }
            case 'admin-cancel-deal':
                state.editingDealId = null;
                renderAdminPanel();
                return true;
            case 'admin-edit-deal':
                state.editingDealId = el.dataset.id;
                renderAdminPanel();
                return true;
            case 'admin-toggle-deal': {
                const d = state.deals.find(x => x.id === el.dataset.id);
                if (d) { d.active = d.active === false; A.saveLS('deals', state.deals); renderAdminPanel(); }
                return true;
            }
            case 'admin-delete-deal':
                state.deals = state.deals.filter(d => d.id !== el.dataset.id);
                A.saveLS('deals', state.deals);
                renderAdminPanel();
                A.showToast(A.t('toast_saved'));
                return true;
            case 'admin-toggle-user-role': {
                const u = state.users.find(x => x.id === el.dataset.id);
                if (u) { u.role = u.role === 'admin' ? 'member' : 'admin'; A.saveLS('users', state.users); renderAdminPanel(); A.showToast(A.t('toast_saved')); }
                return true;
            }
            case 'admin-toggle-user-status': {
                const u = state.users.find(x => x.id === el.dataset.id);
                if (u) { u.status = u.status === 'suspended' ? 'active' : 'suspended'; A.saveLS('users', state.users); renderAdminPanel(); A.showToast(A.t('toast_saved')); }
                return true;
            }
            case 'admin-delete-user':
                state.users = state.users.filter(x => x.id !== el.dataset.id);
                A.saveLS('users', state.users);
                renderAdminPanel();
                A.showToast(A.t('toast_saved'));
                return true;
            case 'admin-toggle-review': {
                const r = state.reviews.find(x => x.id === el.dataset.id);
                if (r) { r.hidden = !r.hidden; A.saveLS('reviews', state.reviews); renderAdminPanel(); }
                return true;
            }
            case 'admin-delete-review':
                state.reviews = state.reviews.filter(x => x.id !== el.dataset.id);
                A.saveLS('reviews', state.reviews);
                renderAdminPanel();
                A.showToast(A.t('toast_saved'));
                return true;
            case 'admin-inbox-filter':
                state.adminInboxFilter = el.dataset.value || 'all';
                renderAdminPanel();
                return true;
            case 'admin-mark-msg': {
                const m = state.messages.find(x => x.id === el.dataset.id);
                if (m) { m.status = m.status === 'unread' ? 'read' : 'unread'; A.saveLS('messages', state.messages); renderAdminPanel(); }
                return true;
            }
            case 'admin-transfer-msg': {
                const m = state.messages.find(x => x.id === el.dataset.id);
                if (m) {
                    m.status = 'read';
                    A.saveLS('messages', state.messages);
                    state.adminTab = 'stores';
                    state.editingStoreId = null;
                    renderAdminPanel();
                    renderAdminStores(document.getElementById('adminContent'), m.storeUrl, '');
                    if (window.lucide) lucide.createIcons();
                }
                return true;
            }
            case 'admin-edit-reported': {
                const m = state.messages.find(x => x.id === el.dataset.id);
                if (m) { m.status = 'read'; A.saveLS('messages', state.messages); }
                state.adminTab = 'stores';
                state.editingStoreId = el.dataset.store;
                renderAdminPanel();
                return true;
            }
            case 'admin-delete-msg':
                state.messages = state.messages.filter(x => x.id !== el.dataset.id);
                A.saveLS('messages', state.messages);
                renderAdminPanel();
                return true;
            case 'admin-export-json':
                exportAllDataJson();
                return true;
            case 'admin-reset-analytics':
                resetAnalyticsData();
                return true;
            case 'admin-reset-defaults':
                resetAllToDefaults();
                return true;
        }
        return false;
    }

    function handleSubmit(formName, form, e) {
        switch (formName) {
            case 'admin-cms':
                saveAdminCMS(e);
                return true;
            case 'admin-store':
                saveAdminStore(e);
                return true;
            case 'admin-category':
                saveAdminCategory(e);
                return true;
            case 'admin-deal':
                saveAdminDeal(e);
                return true;
            case 'admin-password':
                changeAdminPassword(e);
                return true;
        }
        return false;
    }

    function handleInput(action, el) {
        if (action === 'admin-store-search') {
            app().state.adminStoreQuery = el.value;
            filterAdminStores();
        }
    }

    function handleChange(action, el) {
        if (action === 'admin-store-cat-filter') {
            app().state.adminStoreCatFilter = el.value;
            filterAdminStores();
        } else if (action === 'admin-import-json') {
            handleImportJson(el);
        }
    }

    window.VitrinAdmin = {
        openAdminLoginOrPanel,
        openAdminPanel,
        closeAdminPanel,
        renderAdminPanel,
        handleAction,
        handleSubmit,
        handleInput,
        handleChange
    };
})();
