(function () {
    var site = window.SITE;
    if (!site) return;

    function get(path) {
        return String(path || '').split('.').reduce(function (acc, key) {
            return acc && acc[key] != null ? acc[key] : '';
        }, site);
    }

    function featureOn(name) {
        return !!(site.features && site.features[name]);
    }

    function applyMeta() {
        var page = document.body && document.body.getAttribute('data-page');
        var pageMeta = page && site.pages ? site.pages[page] : null;
        var title = (pageMeta && pageMeta.title) || (site.meta && site.meta.defaultTitle);
        if (title) document.title = title;

        var description = document.querySelector('meta[name="description"]');
        if (description && site.meta && site.meta.description) {
            description.setAttribute('content', site.meta.description);
        }

        var theme = document.querySelector('meta[name="theme-color"]');
        if (theme && site.meta && site.meta.themeColor) {
            theme.setAttribute('content', site.meta.themeColor);
        }

        var ogTitle = document.querySelector('meta[property="og:title"]');
        if (ogTitle && site.share && site.share.title) ogTitle.setAttribute('content', site.share.title);

        var ogDesc = document.querySelector('meta[property="og:description"]');
        if (ogDesc && site.meta && site.meta.description) ogDesc.setAttribute('content', site.meta.description);

        var ogImage = document.querySelector('meta[property="og:image"]');
        if (ogImage && site.assets && site.assets.heroImage) {
            ogImage.setAttribute('content', site.assets.heroImage);
        }
    }

    function applyCopy() {
        document.querySelectorAll('[data-copy]').forEach(function (el) {
            var value = get(el.getAttribute('data-copy'));
            if (value) el.textContent = value;
        });

        document.querySelectorAll('[data-copy-html]').forEach(function (el) {
            var value = get(el.getAttribute('data-copy-html'));
            if (value) el.innerHTML = value;
        });

        document.querySelectorAll('[data-copy-src]').forEach(function (el) {
            var value = get(el.getAttribute('data-copy-src'));
            if (value) el.setAttribute('src', value);
        });

        document.querySelectorAll('[data-copy-alt]').forEach(function (el) {
            var value = get(el.getAttribute('data-copy-alt'));
            if (value) el.setAttribute('alt', value);
        });

        document.querySelectorAll('[data-copy-href]').forEach(function (el) {
            var value = get(el.getAttribute('data-copy-href'));
            if (value) el.setAttribute('href', value);
        });
    }

    function applyFeatures() {
        document.querySelectorAll('[data-feature]').forEach(function (el) {
            var name = el.getAttribute('data-feature');
            var on = featureOn(name);
            el.hidden = !on;
            if (!on) el.setAttribute('aria-hidden', 'true');
        });
    }

    function apply() {
        applyMeta();
        applyCopy();
        applyFeatures();
        if (site.features && site.features.gallery === false && document.body.getAttribute('data-page') === 'gallery') {
            window.location.replace('index.html');
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', apply);
    } else {
        apply();
    }
})();
