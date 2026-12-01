(function () {
    if (window.__HORIMETRO_AUDIT_LOGGER__) return;
    window.__HORIMETRO_AUDIT_LOGGER__ = true;

    const currentScript = document.currentScript;
    const firebaseDbUrl = 'https://academia-a7a24-default-rtdb.firebaseio.com';
    const firebaseDbRoot = 'horimetro_db';
    const auditTable = 'audit_logs';
    const MAX_QUEUE_SIZE = 300;
    const moduleName = (currentScript && currentScript.dataset.auditModule)
        || (location.pathname.split(/[\\/]/).pop() || 'index.html').replace(/\.html$/i, '')
        || 'sistema';

    const queue = [];
    let flushTimer = null;
    let isFlushing = false;
    let consecutiveFailures = 0;
    let lastFieldLog = new Map();

    const truncate = (value, max = 8000) => {
        const text = String(value === undefined || value === null ? '' : value);
        return text.length > max ? text.slice(0, max) : text;
    };

    const getLocalDateStr = () => {
        const now = new Date();
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, '0');
        const d = String(now.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    };

    const normalizePlantId = (value) => {
        const text = String(value || '').trim();
        return text || 'cambui';
    };

    const getPlantId = () => {
        try {
            const params = new URLSearchParams(location.search);
            const fromUrl = params.get('plantId') || params.get('plant') || params.get('unidade');
            if (fromUrl) return normalizePlantId(fromUrl);
        } catch (e) {}

        try {
            const stored = localStorage.getItem('selectedPlantId');
            if (stored) return normalizePlantId(stored);
        } catch (e) {}

        return 'cambui';
    };

    const getUserEmail = () => {
        try {
            if (window.HorimetroFirebase && typeof window.HorimetroFirebase.getAuthEmailSync === 'function') {
                const email = window.HorimetroFirebase.getAuthEmailSync();
                if (email) return email;
            }
        } catch (e) {}

        try {
            const fbRaw = localStorage.getItem('horimetro_firebase_auth_session');
            if (fbRaw) {
                const parsed = JSON.parse(fbRaw);
                if (parsed?.user?.email) return parsed.user.email;
            }
        } catch (e) {}

        try {
            const profile = JSON.parse(localStorage.getItem('userProfile') || '{}');
            if (profile?.email) return profile.email;
        } catch (e) {}

        return null;
    };

    const safeJson = (value) => {
        try {
            return JSON.stringify(value);
        } catch (e) {
            return JSON.stringify({ raw: String(value) });
        }
    };

    const sanitizeValue = (element) => {
        if (!element) return null;
        const type = String(element.type || element.tagName || '').toLowerCase();
        const name = `${element.name || ''} ${element.id || ''}`.toLowerCase();
        if (type === 'password' || /senha|password|token|apikey|api_key|secret|key/.test(name)) {
            return '[protegido]';
        }
        if (type === 'checkbox' || type === 'radio') return !!element.checked;
        if (type === 'file') return Array.from(element.files || []).map(file => ({
            name: file.name,
            size: file.size,
            type: file.type
        }));
        return truncate(element.value, 300);
    };

    const elementLabel = (element) => {
        if (!element) return '';
        const direct = element.getAttribute('aria-label') || element.getAttribute('title') || element.dataset.auditLabel;
        if (direct) return truncate(direct, 180);
        if (element.id) {
            const escapedId = window.CSS && CSS.escape
                ? CSS.escape(element.id)
                : String(element.id).replace(/"/g, '\\"');
            const label = document.querySelector(`label[for="${escapedId}"]`);
            if (label?.textContent) return truncate(label.textContent.trim(), 180);
        }
        const text = (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
        return truncate(text || element.name || element.id || element.tagName, 180);
    };

    const getElementPath = (element) => {
        if (!element) return '';
        const parts = [];
        let node = element;
        while (node && node.nodeType === 1 && parts.length < 4) {
            let part = node.tagName.toLowerCase();
            if (node.id) {
                part += `#${node.id}`;
                parts.unshift(part);
                break;
            }
            if (node.className && typeof node.className === 'string') {
                const cls = node.className.split(/\s+/).filter(Boolean).slice(0, 2).join('.');
                if (cls) part += `.${cls}`;
            }
            parts.unshift(part);
            node = node.parentElement;
        }
        return parts.join(' > ');
    };

    const guessFrenteId = (details) => {
        const candidates = [
            details?.frente_id,
            details?.frenteId,
            details?.frente,
            details?.front,
            details?.selectedFrente
        ];
        for (const candidate of candidates) {
            const text = String(candidate || '').trim();
            if (text) return truncate(text, 120);
        }
        return 'SISTEMA';
    };

    const buildDetails = (action, entity, details) => ({
        module: moduleName,
        year: window.HorimetroFirebase?.getActiveYear ? window.HorimetroFirebase.getActiveYear() : '2026',
        page: document.title || location.pathname,
        action,
        entity,
        details: details || {},
        path: location.pathname,
        query: location.search,
        url: location.href,
        userAgent: navigator.userAgent,
        capturedAt: new Date().toISOString()
    });

    const log = (action, entity = 'sistema', details = {}) => {
        if (!action) return;
        const payloadDetails = buildDetails(action, entity, details);
        if (queue.length >= MAX_QUEUE_SIZE) {
            queue.shift();
        }
        queue.push({
            plant_id: getPlantId(),
            frente_id: guessFrenteId(details),
            date: getLocalDateStr(),
            user_email: getUserEmail(),
            action: truncate(String(action).toUpperCase(), 120),
            details: truncate(safeJson(payloadDetails), 8000),
            timestamp: new Date().toISOString()
        });

        if (queue.length >= 10) {
            flush();
        } else if (!flushTimer) {
            flushTimer = setTimeout(flush, 1500);
        }
    };

    const hasAuthSession = () => {
        try {
            if (window.HorimetroFirebase && typeof window.HorimetroFirebase.getAuthTokenSync === 'function') {
                return !!window.HorimetroFirebase.getAuthTokenSync();
            }
            const raw = localStorage.getItem('horimetro_firebase_auth_session');
            return !!(raw && JSON.parse(raw)?.access_token);
        } catch (e) {
            return false;
        }
    };

    const flush = async (useKeepalive = false) => {
        if (isFlushing || queue.length === 0) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        if (!hasAuthSession()) return;
        isFlushing = true;
        clearTimeout(flushTimer);
        flushTimer = null;
        const rows = queue.splice(0, 25);

        try {
            if (window.HorimetroFirebase && typeof window.HorimetroFirebase.pushAuditRows === 'function') {
                await window.HorimetroFirebase.pushAuditRows(rows, { useKeepalive: !!useKeepalive });
            } else {
                const token = (() => {
                    try {
                        const raw = localStorage.getItem('horimetro_firebase_auth_session');
                        return raw ? JSON.parse(raw)?.access_token || null : null;
                    } catch (e) {
                        return null;
                    }
                })();
                const patch = {};
                const baseTs = Date.now() * 1000;
                rows.forEach((row, idx) => {
                    const id = baseTs + idx;
                    patch[`k_${id}`] = { ...row, id };
                });
                const url = `${firebaseDbUrl}/${firebaseDbRoot}/${auditTable}.json${token ? `?auth=${encodeURIComponent(token)}` : ''}`;
                const resp = await fetch(url, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(patch),
                    keepalive: !!useKeepalive
                });
                if (!resp.ok) {
                    throw new Error(`HTTP ${resp.status}`);
                }
            }
            consecutiveFailures = 0;
        } catch (e) {
            consecutiveFailures += 1;
            if (consecutiveFailures <= 3) {
                for (let i = rows.length - 1; i >= 0; i -= 1) {
                    queue.unshift(rows[i]);
                }
            }
        } finally {
            isFlushing = false;
            if (queue.length > 0 && !flushTimer) {
                const backoff = Math.min(30000, 2500 * Math.pow(2, Math.min(consecutiveFailures, 4)));
                flushTimer = setTimeout(flush, backoff);
            }
        }
    };

    const cleanEndpointUrl = (url) => {
        try {
            const parsed = new URL(url, location.href);
            return `${parsed.origin}${parsed.pathname}`;
        } catch (e) {
            return truncate(url, 500);
        }
    };

    const extractFirebaseTable = (url) => {
        try {
            const parsed = new URL(url, location.href);
            const marker = `/${firebaseDbRoot}/`;
            const idx = parsed.pathname.indexOf(marker);
            if (idx === -1) return '';
            const rest = parsed.pathname.slice(idx + marker.length);
            const segs = rest.split('/').filter(Boolean);
            const tableSeg = (segs[0] === 'anos' && segs.length >= 3) ? segs[2] : (segs[0] || '');
            return tableSeg.replace(/\.json$/i, '');
        } catch (e) {
            return '';
        }
    };

    const summarizeBody = (body) => {
        if (!body || typeof body !== 'string') return null;
        try {
            const parsed = JSON.parse(body);
            if (Array.isArray(parsed)) {
                return {
                    rows: parsed.length,
                    keys: parsed[0] && typeof parsed[0] === 'object' ? Object.keys(parsed[0]).slice(0, 20) : []
                };
            }
            if (parsed && typeof parsed === 'object') {
                return { keys: Object.keys(parsed).slice(0, 30) };
            }
        } catch (e) {}
        return { size: body.length };
    };

    const installFetchAudit = () => {
        if (!window.fetch || window.fetch.__horimetroAuditWrapped) return;
        const originalFetch = window.fetch.bind(window);
        const wrappedFetch = async (input, init = {}) => {
            const method = String(init?.method || input?.method || 'GET').toUpperCase();
            const url = String(input?.url || input || '');
            const table = extractFirebaseTable(url);
            const shouldAudit = table
                && table !== auditTable
                && ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method);

            const response = await originalFetch(input, init);

            if (shouldAudit) {
                log(`DB_${method}`, table, {
                    table,
                    method,
                    status: response.status,
                    ok: response.ok,
                    endpoint: cleanEndpointUrl(url),
                    body: summarizeBody(init?.body)
                });
            }

            return response;
        };
        wrappedFetch.__horimetroAuditWrapped = true;
        window.fetch = wrappedFetch;
    };

    const installStorageAudit = () => {
        try {
            if (Storage.prototype.setItem.__horimetroAuditWrapped) return;
            const originalSetItem = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, value) {
                const result = originalSetItem.apply(this, arguments);
                const storageName = this === localStorage ? 'localStorage' : 'sessionStorage';
                const textKey = String(key || '');
                const sensitive = /auth-token|firebase_auth_session|senha|password|token|apikey|api_key|secret|gemini|deepseek/i.test(textKey);
                const noisy = /^lastReminderTimestamp$|^horimetro_(complete_backup|local_snapshot)_last$/i.test(textKey);
                if (storageName === 'localStorage' && !sensitive && !noisy) {
                    log('LOCAL_SAVE', textKey, {
                        storage: storageName,
                        key: truncate(textKey, 180),
                        size: String(value || '').length
                    });
                }
                return result;
            };
            Storage.prototype.setItem.__horimetroAuditWrapped = true;
        } catch (e) {}
    };

    const installDomAudit = () => {
        document.addEventListener('click', (event) => {
            const target = event.target && typeof event.target.closest === 'function'
                ? event.target.closest('button, a, [role="button"], input[type="button"], input[type="submit"]')
                : null;
            if (!target) return;
            log('CLICK', 'interface', {
                label: elementLabel(target),
                id: target.id || null,
                name: target.name || null,
                href: target.getAttribute('href') || null,
                element: getElementPath(target)
            });
        }, true);

        document.addEventListener('change', (event) => {
            const target = event.target;
            if (!target || !/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
            const key = `${target.id || target.name || getElementPath(target)}:${target.type || target.tagName}`;
            const now = Date.now();
            const last = lastFieldLog.get(key) || 0;
            if (now - last < 500) return;
            lastFieldLog.set(key, now);
            log('FIELD_CHANGE', 'campo', {
                label: elementLabel(target),
                id: target.id || null,
                name: target.name || null,
                type: target.type || target.tagName,
                value: sanitizeValue(target),
                element: getElementPath(target)
            });
        }, true);

        document.addEventListener('submit', (event) => {
            const form = event.target;
            log('FORM_SUBMIT', 'formulario', {
                id: form.id || null,
                name: form.name || null,
                label: elementLabel(form),
                element: getElementPath(form)
            });
        }, true);
    };

    const installErrorAudit = () => {
        window.addEventListener('error', (event) => {
            log('PAGE_ERROR', 'erro', {
                message: event.message,
                source: event.filename,
                line: event.lineno,
                column: event.colno
            });
        });

        window.addEventListener('unhandledrejection', (event) => {
            log('PROMISE_ERROR', 'erro', {
                message: event.reason?.message || String(event.reason || ''),
                stack: truncate(event.reason?.stack || '', 1200)
            });
        });
    };

    window.HorimetroAudit = {
        log,
        flush,
        getPlantId
    };

    installFetchAudit();
    installStorageAudit();
    installDomAudit();
    installErrorAudit();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            log('PAGE_OPEN', 'pagina', { title: document.title, module: moduleName });
        }, { once: true });
    } else {
        log('PAGE_OPEN', 'pagina', { title: document.title, module: moduleName });
    }

    window.addEventListener('beforeunload', () => flush(true));
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flush(true);
    });
})();
