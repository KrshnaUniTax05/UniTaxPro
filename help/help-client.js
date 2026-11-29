/* UniTax Pro Help Center - server-driven renderer.
   All article content is read from Firebase RTDB at HelpCenter/Articles
   (mapped by assets/js/paths.js to Utilities/HelpCenter/Articles). */
(function () {
    'use strict';

    const DEFAULT_TITLE = 'UniTax Pro Help Center - Guides, FAQs and GST tutorials';
    const DEFAULT_DESCRIPTION = 'Step-by-step UniTax Pro guides for account setup, GST invoicing, GSTR-1, inventory, team access, plans and troubleshooting.';

    const firebaseConfig = window.UNITAX_FIREBASE_CONFIG;
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    const db = firebase.database();

    const $ = (id) => document.getElementById(id);
    const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const plain = (v) => String(v == null ? '' : v).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const slugify = (v) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    // Server nodes are the only source of article content. Keep the server's
    // category spelling, but treat case variants as one section so a node saved
    // as "Getting Started" and one saved as "Getting started" stay together.
    function canonicalCategory(value, categories) {
        const found = categories.find((c) => c.toLowerCase() === String(value || '').toLowerCase());
        return found || String(value || '').trim() || 'General Guidance';
    }

    /**
     * Strip hard-coded page wrappers, comments and active tags from a server
     * node before it is rendered. The article remains server-sourced; only
     * inert, safe markup survives.
     */
    function safeArticleHtml(value) {
        let html = String(value == null ? '' : value).replace(/<!--[\s\S]*?-->/g, '');
        if (!html) return '';
        let doc;
        try {
            doc = new DOMParser().parseFromString(html, 'text/html');
        } catch (e) {
            return plain(html);
        }
        Array.prototype.slice.call(doc.body.querySelectorAll(
            'script,style,link,meta,base,iframe,object,embed,form,input,button,select,textarea,svg,math,noscript,template'
        )).forEach((el) => el.remove());
        Array.prototype.slice.call(doc.body.querySelectorAll('*')).forEach((el) => {
            Array.prototype.slice.call(el.attributes).forEach((attr) => {
                const name = attr.name.toLowerCase();
                const val = String(attr.value || '').trim().toLowerCase();
                if (name.indexOf('on') === 0 || name === 'style' || name === 'srcdoc' ||
                    ((name === 'href' || name === 'src') && /^(javascript|data):/.test(val))) {
                    el.removeAttribute(attr.name);
                }
            });
        });
        Array.prototype.slice.call(doc.body.querySelectorAll('a')).forEach((a) => {
            if (!a.getAttribute('href')) return;
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener noreferrer');
        });
        return doc.body.innerHTML;
    }

    let articles = [];
    let loaded = false;

    function setMeta(title, description) {
        document.title = title;
        const desc = document.querySelector('meta[name="description"]');
        if (desc) desc.setAttribute('content', description);
        const ogTitle = document.querySelector('meta[property="og:title"]');
        if (ogTitle) ogTitle.setAttribute('content', title);
        const ogDesc = document.querySelector('meta[property="og:description"]');
        if (ogDesc) ogDesc.setAttribute('content', description);
    }

    function currentSlug() {
        const match = (window.location.hash || '').match(/#\/article\/([^?]+)/);
        return match ? decodeURIComponent(match[1]) : '';
    }

    function findArticle(slug) {
        const wanted = String(slug || '').toLowerCase();
        return articles.find((a) =>
            String(a.slug || '').toLowerCase() === wanted ||
            String(a.id || '').toLowerCase() === wanted ||
            String(a.key || '').toLowerCase() === wanted
        ) || null;
    }

    function articleHref(a) {
        return '#/article/' + encodeURIComponent(a.slug || a.id || a.key);
    }

    function renderGroups() {
        const root = $('helpGroups');
        if (!root) return;
        if (!articles.length) {
            root.innerHTML = '<div class="help-empty">No published guides are available yet.</div>';
            return;
        }
        // Categories come from the published server nodes only; there is no
        // hard-coded category or article list in this page.
        const categories = [];
        articles.forEach((a) => {
            const cat = a.category || 'General Guidance';
            if (!categories.some((c) => c.toLowerCase() === cat.toLowerCase())) categories.push(cat);
        });
        root.innerHTML = categories.map((cat) => {
            const items = articles.filter((a) => String(a.category || 'General Guidance').toLowerCase() === cat.toLowerCase());
            const id = slugify(cat) || 'general';
            return `<section class="section" id="${id}">
                <div class="section-title">${esc(cat)}</div>
                <div class="section-sub">${items.length} guide${items.length === 1 ? '' : 's'} currently published.</div>
                <div class="grid" data-help-grid>
                    ${items.map((a) => `<a class="card" href="${articleHref(a)}" data-search="${esc((a.title + ' ' + a.description + ' ' + (a.keywords || '') + ' ' + (a.category || '')).toLowerCase())}">
                        <span class="tag">${esc(a.readTime || '3 min read')}</span>
                        <h3>${esc(a.title || 'Untitled guide')}</h3>
                        <p>${esc(a.description || plain(a.htmlContent).slice(0, 160))}</p>
                        <span class="more">Read guide &rarr;</span>
                    </a>`).join('')}
                </div>
            </section>`;
        }).join('');
    }

    function renderFaq() {
        const root = $('helpFaq');
        if (!root) return;
        const items = articles.slice(0, 8).map((a) => ({ article: a, faq: (a.faq || [])[0] })).filter((x) => x.faq);
        if (!items.length) {
            root.innerHTML = '<div class="help-empty">No quick answers are published yet.</div>';
            return;
        }
        root.innerHTML = items.map(({ article: a, faq }) => `<div class="faq-item">
            <h3>${esc(faq.q)}</h3>
            <p>${esc(faq.answer)} <a href="${articleHref(a)}">Read the full guide &rarr;</a></p>
        </div>`).join('');
    }

    function filterCards() {
        const input = $('helpSearch');
        if (!input) return;
        const terms = String(input.value || '').toLowerCase().split(/\s+/).filter(Boolean);
        let visible = 0;
        document.querySelectorAll('[data-help-grid] .card').forEach((card) => {
            const haystack = String(card.getAttribute('data-search') || '');
            const match = terms.every((term) => haystack.indexOf(term) !== -1);
            card.style.display = match ? '' : 'none';
            if (match) visible++;
        });
        document.querySelectorAll('[data-help-grid]').forEach((grid) => {
            const any = Array.prototype.some.call(grid.querySelectorAll('.card'), (card) => card.style.display !== 'none');
            grid.style.display = any ? '' : 'none';
        });
        const empty = $('helpNoResults');
        if (empty) empty.style.display = visible ? 'none' : 'block';
    }

    function showHome() {
        $('helpHome').classList.remove('d-none');
        $('helpArticleView').classList.add('d-none');
        setMeta(DEFAULT_TITLE, DEFAULT_DESCRIPTION);
        const status = $('helpStatus');
        if (status) status.textContent = loaded ? `${articles.length} guides loaded from the UniTax Pro server.` : 'Connecting to the help server...';
        if (loaded) {
            renderGroups();
            renderFaq();
            filterCards();
        }
        window.scrollTo({ top: 0, behavior: 'auto' });
    }

    function renderRelated(a) {
        const section = $('relatedSection');
        const grid = $('relatedGrid');
        if (!section || !grid) return;
        const wanted = a.related || [];
        const related = articles.filter((other) => other.slug !== a.slug && (wanted.indexOf(other.slug) !== -1 || other.category === a.category)).slice(0, 3);
        if (!related.length) {
            section.classList.add('d-none');
            return;
        }
        grid.innerHTML = related.map((other) => `<a class="card" href="${articleHref(other)}">
            <span class="tag">${esc(other.category || 'Guide')}</span>
            <h3>${esc(other.title || 'Untitled guide')}</h3>
            <p>${esc(other.description || '')}</p>
            <span class="more">Read guide &rarr;</span>
        </a>`).join('');
        section.classList.remove('d-none');
    }

    function showArticle(slug) {
        const a = findArticle(slug);
        $('helpHome').classList.add('d-none');
        $('helpArticleView').classList.remove('d-none');

        if (!a) {
            const title = loaded ? 'Guide not found | UniTax Pro Help Center' : 'Loading guide | UniTax Pro Help Center';
            setMeta(title, DEFAULT_DESCRIPTION);
            $('articleCategory').textContent = 'Help Center';
            $('articleTitle').textContent = loaded ? 'Guide not found' : 'Loading guide...';
            $('articleIntro').textContent = '';
            $('articleMeta').innerHTML = '';
            $('articleBody').className = 'help-error';
            $('articleBody').innerHTML = loaded
                ? 'The requested guide is not published on the server. <a href="index.html">Browse all guides</a>.'
                : 'Connecting to the help server...';
            $('articleToc').innerHTML = '';
            $('relatedSection').classList.add('d-none');
            return;
        }

        const category = a.category || 'General Guidance';
        setMeta(`${a.title} | UniTax Pro Help Center`, a.description || plain(a.htmlContent).slice(0, 155));
        $('articleBreadcrumb').innerHTML = `<a href="../index.html">Home</a> <span>&rsaquo;</span>
            <a href="index.html">Help Center</a> <span>&rsaquo;</span>
            <span>${esc(category)}</span> <span>&rsaquo;</span> <span>${esc(a.title)}</span>`;
        $('articleCategory').textContent = category;
        $('articleTitle').textContent = a.title || 'Untitled guide';
        $('articleIntro').textContent = a.description || '';
        $('articleMeta').innerHTML = `<span class="badge">${esc(category)}</span>
            <span>${esc(a.author || 'UniTax Pro Support Team')}</span>
            <span>${esc(a.readTime || '3 min read')}</span>`;

        const body = $('articleBody');
        body.className = '';
        body.innerHTML = a.htmlContent || '<p class="text-muted">No content is published for this guide yet.</p>';

        const toc = Array.prototype.slice.call(body.querySelectorAll('h2'));
        toc.forEach((heading, i) => {
            if (!heading.id) heading.id = 'section-' + (i + 1);
        });
        $('articleToc').innerHTML = toc.map((heading) => `<a href="#${esc(heading.id)}" onclick="event.preventDefault();document.getElementById('${esc(heading.id)}').scrollIntoView({behavior:'smooth'})">${esc(heading.textContent)}</a>`).join('') || '<a href="index.html">All guides</a>';

        renderRelated(a);
        window.scrollTo({ top: 0, behavior: 'auto' });
    }

    function route() {
        const slug = currentSlug();
        if (slug) showArticle(slug);
        else showHome();
    }

    window.helpBack = function () {
        if (window.location.hash) window.location.hash = '';
        else showHome();
    };
    window.helpPrint = function () { window.print(); };
    window.helpCopyLink = function () {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(window.location.href).catch(function () {});
        }
    };

    $('helpSearch').addEventListener('input', filterCards);
    window.addEventListener('hashchange', route);

    db.ref('HelpCenter/Articles').on('value', function (snap) {
        const raw = snap.val() || {};
        const categories = [];
        articles = Object.entries(raw).map(function (entry) {
            const key = entry[0];
            const value = entry[1] || {};
            const htmlContent = safeArticleHtml(value.htmlContent);
            const category = canonicalCategory(value.category, categories);
            if (!categories.some((c) => c.toLowerCase() === category.toLowerCase())) categories.push(category);
            return Object.assign({}, value, {
                key: key,
                slug: value.slug || value.id || key,
                category: category,
                status: value.status || 'published',
                htmlContent: htmlContent,
                description: value.description || plain(htmlContent).slice(0, 180)
            });
        }).filter(function (a) { return a.status === 'published'; });
        articles.sort(function (a, b) {
            return (a.order || 0) - (b.order || 0) || (b.publishedAt || 0) - (a.publishedAt || 0);
        });
        loaded = true;
        route();
    }, function (error) {
        loaded = true;
        articles = [];
        const status = $('helpStatus');
        if (status) status.textContent = 'Help server unavailable. Please try again shortly.';
        const groups = $('helpGroups');
        if (groups) groups.innerHTML = '<div class="help-error">The help server could not be reached. Please try again shortly.</div>';
    });

    route();
})();
