(function (window) {
    'use strict';

    if (window.HorimetroFirebase && window.HorimetroFirebase.__version === '1.1.0') {
        return;
    }

    const FIREBASE_CONFIG = {
        apiKey: "AIzaSyDQ-14rMkyznRayzHbSBH7BscdIXz5Tino",
        authDomain: "academia-a7a24.firebaseapp.com",
        databaseURL: "https://academia-a7a24-default-rtdb.firebaseio.com",
        projectId: "academia-a7a24",
        storageBucket: "academia-a7a24.firebasestorage.app",
        messagingSenderId: "985156561586",
        appId: "1:985156561586:web:6f6c1417f8aba35971f7ab",
        measurementId: "G-W51Z6YLL87"
    };

    const DB_URL = FIREBASE_CONFIG.databaseURL.replace(/\/+$/, '');
    const DB_ROOT = 'horimetro_db';
    const BASE_YEAR = '2026';
    const DEFAULT_YEARS = ['2026', '2027'];
    const AUTH_STORAGE_KEY = 'horimetro_firebase_auth_session';
    const YEAR_STORAGE_KEY = 'selectedSafraYear';
    const AVAILABLE_YEARS_KEY = 'horimetro_available_years';
    const IDENTITY_TOOLKIT_BASE = 'https://identitytoolkit.googleapis.com/v1';
    const SECURE_TOKEN_BASE = 'https://securetoken.googleapis.com/v1';
    const ADMIN_EMAILS = new Set(['gutemberggg10@gmail.com']);

    // Tables shared across ALL years (logins, permissions, shifts, audit trail, year list)
    const GLOBAL_TABLES = new Set([
        'profiles',
        'shift_config',
        'audit_logs',
        'system_years'
    ]);

    // localStorage keys that remain global across years
    const GLOBAL_STORAGE_KEYS = new Set([
        AUTH_STORAGE_KEY,
        YEAR_STORAGE_KEY,
        AVAILABLE_YEARS_KEY,
        'selectedPlantId',
        'horimetro_gemini_key',
        'horimetro_deepseek_key',
        'horimetro_ai_provider',
        'horimetro_ai_model',
        'admin_shift_settings',
        'admin_reminder_interval',
        'lastReminderTimestamp',
        'helpDismissed',
        'userProfile',
        'horimetro_complete_backup_last',
        'horimetro_local_snapshot_last',
        'supabase.gotrue-js.locks.debug'
    ]);

    const TABLE_CONFLICTS = {
        profiles: ['id'],
        system_years: ['year'],
        potencial_data: ['plant_id'],
        cota_data: ['plant_id'],
        entrega_hora_data: ['plant_id'],
        meta_data: ['plant_id'],
        shift_config: ['plant_id', 'shift_name'],
        daily_reports: ['frente_id', 'date'],
        daily_reports_cambui: ['frente_id', 'date'],
        daily_reports_panorama: ['frente_id', 'date'],
        daily_reports_vale_verdao: ['frente_id', 'date'],
        daily_reports_floresta: ['frente_id', 'date'],
        zeus_farms: ['plant_id', 'code'],
        harvest_transport_goals: ['plant_id', 'group_name']
    };

    const SINGLE_KEY_TABLES = {
        profiles: 'id',
        system_years: 'year',
        potencial_data: 'plant_id',
        cota_data: 'plant_id',
        entrega_hora_data: 'plant_id',
        meta_data: 'plant_id'
    };

    // --- Raw localStorage & Transparent Year Scoping ---
    const storageProto = (typeof Storage !== 'undefined' && Storage.prototype)
        ? Storage.prototype
        : (window.localStorage ? Object.getPrototypeOf(window.localStorage) : null);
    const rawGetItem = storageProto && storageProto.getItem ? storageProto.getItem : (k) => window.localStorage.getItem(k);
    const rawSetItem = storageProto && storageProto.setItem ? storageProto.setItem : (k, v) => window.localStorage.setItem(k, v);
    const rawRemoveItem = storageProto && storageProto.removeItem ? storageProto.removeItem : (k) => window.localStorage.removeItem(k);

    const rawLocalStorage = {
        getItem(key) {
            try { return rawGetItem.call(window.localStorage, key); } catch (e) { return null; }
        },
        setItem(key, value) {
            try { rawSetItem.call(window.localStorage, key, String(value)); } catch (e) {}
        },
        removeItem(key) {
            try { rawRemoveItem.call(window.localStorage, key); } catch (e) {}
        }
    };

    function normalizeYear(value) {
        const clean = String(value || '').trim();
        if (/^(20\d{2})$/.test(clean)) return clean;
        return null;
    }

    function readAvailableYears() {
        const set = new Set(DEFAULT_YEARS);
        try {
            const raw = rawLocalStorage.getItem(AVAILABLE_YEARS_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    parsed.forEach((y) => {
                        const n = normalizeYear(y);
                        if (n) set.add(n);
                    });
                }
            }
        } catch (e) {}
        return Array.from(set).sort();
    }

    function saveAvailableYears(years) {
        const set = new Set(DEFAULT_YEARS);
        (years || []).forEach((y) => {
            const n = normalizeYear(y);
            if (n) set.add(n);
        });
        const sorted = Array.from(set).sort();
        rawLocalStorage.setItem(AVAILABLE_YEARS_KEY, JSON.stringify(sorted));
        return sorted;
    }

    function resolveInitialYear() {
        try {
            const params = new URLSearchParams(window.location?.search || '');
            const fromQuery = normalizeYear(params.get('year') || params.get('ano') || params.get('safra'));
            if (fromQuery) {
                rawLocalStorage.setItem(YEAR_STORAGE_KEY, fromQuery);
                saveAvailableYears([...readAvailableYears(), fromQuery]);
                return fromQuery;
            }
        } catch (e) {}

        const fromStorage = normalizeYear(rawLocalStorage.getItem(YEAR_STORAGE_KEY));
        if (fromStorage) return fromStorage;
        return BASE_YEAR;
    }

    let activeYear = resolveInitialYear();

    function getActiveYear() {
        return activeYear;
    }

    function isBaseYear() {
        return activeYear === BASE_YEAR;
    }

    function getStorageYearPrefix() {
        return activeYear === BASE_YEAR ? '' : `y${activeYear}__`;
    }

    function shouldScopeStorageKey(key) {
        if (activeYear === BASE_YEAR) return false;
        const k = String(key || '');
        if (!k) return false;
        if (GLOBAL_STORAGE_KEYS.has(k)) return false;
        if (/^y\d{4}__/.test(k)) return false;
        if (/auth-token|supabase.*auth|firebase_auth/i.test(k)) return false;
        return true;
    }

    function mapScopedStorageKey(key) {
        return shouldScopeStorageKey(key) ? `${getStorageYearPrefix()}${key}` : key;
    }

    if (storageProto && !storageProto.__horimetroYearScoped) {
        storageProto.getItem = function (key) {
            if (this !== window.localStorage) return rawGetItem.call(this, key);
            return rawGetItem.call(this, mapScopedStorageKey(key));
        };
        storageProto.setItem = function (key, value) {
            if (this !== window.localStorage) return rawSetItem.call(this, key, value);
            return rawSetItem.call(this, mapScopedStorageKey(key), value);
        };
        storageProto.removeItem = function (key) {
            if (this !== window.localStorage) return rawRemoveItem.call(this, key);
            return rawRemoveItem.call(this, mapScopedStorageKey(key));
        };
        storageProto.__horimetroYearScoped = true;
    }

    function setActiveYear(year) {
        const normalized = normalizeYear(year);
        if (!normalized) return activeYear;
        activeYear = normalized;
        rawLocalStorage.setItem(YEAR_STORAGE_KEY, normalized);
        saveAvailableYears([...readAvailableYears(), normalized]);
        try {
            if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
                window.dispatchEvent(new CustomEvent('horimetro-year-changed', { detail: { year: normalized } }));
            }
        } catch (e) {}
        return activeYear;
    }

    async function syncAvailableYearsFromRemote() {
        try {
            const entries = await fetchTableEntries('system_years');
            const remoteYears = entries.map((e) => normalizeYear(e?.row?.year)).filter(Boolean);
            return saveAvailableYears([...readAvailableYears(), ...remoteYears]);
        } catch (e) {
            return readAvailableYears();
        }
    }

    async function addAvailableYear(year) {
        const normalized = normalizeYear(year);
        if (!normalized) throw new Error('Ano inválido. Informe um ano com 4 dígitos (ex.: 2027, 2028).');
        const updated = saveAvailableYears([...readAvailableYears(), normalized]);
        try {
            const key = makeStorageKey(normalized);
            await rtdbRequest('PUT', `system_years/${key}`, encodeForRtdb({
                year: normalized,
                created_at: new Date().toISOString()
            }));
        } catch (e) {}
        return updated;
    }

    function resolveTablePath(table) {
        const cleanTable = String(table || '').replace(/^\/+|\/+$/g, '');
        if (!cleanTable) return '';
        if (GLOBAL_TABLES.has(cleanTable) || activeYear === BASE_YEAR) {
            return cleanTable;
        }
        return `anos/${activeYear}/${cleanTable}`;
    }

    let idSeq = 0;
    function generateNumericId() {
        idSeq = (idSeq + 1) % 1000;
        return Date.now() * 1000 + idSeq;
    }

    function encodeKeySegment(value) {
        const str = String(value === undefined || value === null ? '' : value);
        if (!str) return '__empty__';
        return str.replace(/[%.\$#\[\]\/\x00-\x1F\x7F]/g, (ch) => {
            return '%' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
        });
    }

    function decodeKeySegment(value) {
        const str = String(value || '');
        if (str === '__empty__') return '';
        try {
            return str.replace(/%([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
        } catch (e) {
            return str;
        }
    }

    function makeStorageKey(rawKey) {
        const encoded = encodeKeySegment(rawKey);
        if (/^\d+$/.test(encoded)) return `k_${encoded}`;
        return encoded;
    }

    function encodeNestedKey(key) {
        const str = String(key);
        if (/[.$#\[\]\/\x00-\x1F\x7F]|^__fbk_/.test(str)) {
            return '__fbk_' + encodeKeySegment(str);
        }
        return str;
    }

    function decodeNestedKey(key) {
        const str = String(key);
        if (str.startsWith('__fbk_')) {
            return decodeKeySegment(str.slice(6));
        }
        return str;
    }

    function isPlainObject(value) {
        return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
    }

    function encodeForRtdb(value) {
        if (value === undefined) return undefined;
        if (value === null) return null;
        if (value instanceof Date) return value.toISOString();
        if (Array.isArray(value)) {
            if (value.length === 0) return { __fbEmptyArray: 1 };
            return value.map((item) => {
                if (item === null || item === undefined) return { __fbNull: 1 };
                return encodeForRtdb(item);
            });
        }
        if (isPlainObject(value)) {
            const out = {};
            let count = 0;
            Object.keys(value).forEach((k) => {
                const v = value[k];
                if (v === undefined || v === null) return;
                const encodedVal = encodeForRtdb(v);
                if (encodedVal !== undefined) {
                    out[encodeNestedKey(k)] = encodedVal;
                    count += 1;
                }
            });
            if (count === 0) return { __fbEmptyObject: 1 };
            return out;
        }
        if (typeof value === 'number' && !Number.isFinite(value)) return null;
        return value;
    }

    function decodeFromRtdb(value) {
        if (value === null || value === undefined) return value;
        if (Array.isArray(value)) {
            return value.map((item) => decodeFromRtdb(item));
        }
        if (isPlainObject(value)) {
            if (value.__fbEmptyArray === 1 && Object.keys(value).length === 1) return [];
            if (value.__fbEmptyObject === 1 && Object.keys(value).length === 1) return {};
            if (value.__fbNull === 1 && Object.keys(value).length === 1) return null;
            const out = {};
            Object.keys(value).forEach((k) => {
                out[decodeNestedKey(k)] = decodeFromRtdb(value[k]);
            });
            return out;
        }
        return value;
    }

    function parseConflictColumns(table, onConflict) {
        if (typeof onConflict === 'string' && onConflict.trim()) {
            return onConflict.split(',').map((s) => s.trim()).filter(Boolean);
        }
        if (Array.isArray(onConflict) && onConflict.length) {
            return onConflict.map((s) => String(s || '').trim()).filter(Boolean);
        }
        return TABLE_CONFLICTS[table] || null;
    }

    function computeRowKey(table, row, conflictCols) {
        const cols = conflictCols || TABLE_CONFLICTS[table];
        if (cols && cols.length > 0) {
            const allPresent = cols.every((c) => row[c] !== undefined && row[c] !== null && String(row[c]) !== '');
            if (allPresent) {
                if (cols.length === 1) {
                    return makeStorageKey(row[cols[0]]);
                }
                return cols.map((c) => encodeKeySegment(row[c])).join('__');
            }
        }
        if (row && row.id !== undefined && row.id !== null && String(row.id) !== '') {
            return makeStorageKey(row.id);
        }
        const generatedId = generateNumericId();
        if (row && typeof row === 'object') {
            row.id = generatedId;
        }
        return makeStorageKey(generatedId);
    }

    // --- Firebase Authentication (Email/Password via Identity Toolkit REST API) ---
    const authListeners = new Set();
    let refreshPromise = null;

    function readStoredSession() {
        try {
            const raw = rawLocalStorage.getItem(AUTH_STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.user || !parsed.access_token) return null;
            return parsed;
        } catch (e) {
            return null;
        }
    }

    function writeStoredSession(session) {
        try {
            if (!session) {
                rawLocalStorage.removeItem(AUTH_STORAGE_KEY);
            } else {
                rawLocalStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
            }
        } catch (e) {}
    }

    function notifyAuthListeners(event, session) {
        authListeners.forEach((cb) => {
            try {
                cb(event, session);
            } catch (e) {
                console.error('Erro em listener de autenticação Firebase:', e);
            }
        });
    }

    function normalizeFirebaseAuthError(code, fallbackMessage) {
        const raw = String(code || fallbackMessage || 'AUTH_ERROR').trim();
        const cleanCode = raw.split(' : ')[0].trim();
        const messages = {
            EMAIL_NOT_FOUND: 'Usuário não encontrado.',
            INVALID_PASSWORD: 'Email ou senha incorretos.',
            INVALID_LOGIN_CREDENTIALS: 'Email ou senha incorretos.',
            INVALID_EMAIL: 'Email inválido.',
            EMAIL_EXISTS: 'Este email já está cadastrado.',
            WEAK_PASSWORD: 'A senha deve ter pelo menos 6 caracteres.',
            TOO_MANY_ATTEMPTS_TRY_LATER: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
            USER_DISABLED: 'Esta conta foi desativada pelo administrador.',
            OPERATION_NOT_ALLOWED: 'Login por E-mail/Senha não está ativado no Firebase Authentication. Ative em Authentication > Sign-in method.',
            CONFIGURATION_NOT_FOUND: 'Firebase Authentication não configurado neste projeto. Ative Authentication > E-mail/senha no Console do Firebase.',
            ADMIN_RESTRICTED_OPERATION: 'Cadastro restrito nas configurações do Firebase Authentication.',
            MISSING_EMAIL: 'Informe um email válido.',
            MISSING_PASSWORD: 'Informe a senha.',
            NETWORK_REQUEST_FAILED: 'Falha na conexão. Verifique sua internet.'
        };
        const err = new Error(messages[cleanCode] || raw);
        err.code = cleanCode;
        return err;
    }

    function buildSessionFromAuthResponse(data, metadataOverride) {
        const nowSec = Math.floor(Date.now() / 1000);
        const expiresIn = Number(data.expiresIn || data.expires_in || 3600);
        const email = data.email || '';
        const existing = readStoredSession();
        const prevMeta = (existing && existing.user && existing.user.id === (data.localId || data.user_id))
            ? (existing.user.user_metadata || {})
            : {};
        return {
            access_token: data.idToken || data.id_token,
            refresh_token: data.refreshToken || data.refresh_token,
            expires_at: nowSec + (Number.isFinite(expiresIn) ? expiresIn : 3600),
            token_type: 'bearer',
            user: {
                id: data.localId || data.user_id,
                email: email || (existing && existing.user ? existing.user.email : ''),
                user_metadata: {
                    ...prevMeta,
                    ...(metadataOverride || {})
                }
            }
        };
    }

    async function refreshSessionIfNeeded(session) {
        if (!session) return null;
        const nowSec = Math.floor(Date.now() / 1000);
        if (session.expires_at && session.expires_at - nowSec > 300) {
            return session;
        }
        if (!session.refresh_token) return session;
        if (refreshPromise) return refreshPromise;

        refreshPromise = (async () => {
            try {
                const resp = await fetch(`${SECURE_TOKEN_BASE}/token?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(session.refresh_token)}`
                });
                const json = await resp.json().catch(() => ({}));
                if (!resp.ok) {
                    const code = json?.error?.message || '';
                    if (/TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN/i.test(code)) {
                        writeStoredSession(null);
                        notifyAuthListeners('SIGNED_OUT', null);
                        return null;
                    }
                    return session;
                }
                const updated = {
                    ...session,
                    access_token: json.id_token || session.access_token,
                    refresh_token: json.refresh_token || session.refresh_token,
                    expires_at: Math.floor(Date.now() / 1000) + Number(json.expires_in || 3600)
                };
                writeStoredSession(updated);
                notifyAuthListeners('TOKEN_REFRESHED', updated);
                return updated;
            } catch (e) {
                return session;
            } finally {
                refreshPromise = null;
            }
        })();

        return refreshPromise;
    }

    async function getValidAuthToken() {
        const session = readStoredSession();
        if (!session) return null;
        const valid = await refreshSessionIfNeeded(session);
        return valid ? valid.access_token : null;
    }

    function getAuthTokenSync() {
        const session = readStoredSession();
        return session ? session.access_token : null;
    }

    function getAuthEmailSync() {
        const session = readStoredSession();
        return session?.user?.email || null;
    }

    // --- RTDB Low-level REST Helpers ---
    function buildRtdbUrl(path, token) {
        const cleanPath = String(path || '').replace(/^\/+/, '');
        const base = `${DB_URL}/${DB_ROOT}/${cleanPath}.json`;
        if (token) {
            return `${base}?auth=${encodeURIComponent(token)}`;
        }
        return base;
    }

    async function rtdbRequest(method, path, body, options = {}) {
        const token = options.useKeepalive ? getAuthTokenSync() : await getValidAuthToken();
        const url = buildRtdbUrl(path, token);
        const fetchOpts = {
            method,
            headers: {}
        };
        if (body !== undefined) {
            fetchOpts.headers['Content-Type'] = 'application/json';
            fetchOpts.body = JSON.stringify(body);
        }
        if (options.useKeepalive) {
            fetchOpts.keepalive = true;
        }

        const resp = await fetch(url, fetchOpts);
        if (!resp.ok) {
            const text = await resp.text().catch(() => '');
            let parsedMsg = text;
            try {
                const j = JSON.parse(text);
                if (j && j.error) parsedMsg = j.error;
            } catch (e) {}
            const err = new Error(parsedMsg || `Firebase HTTP ${resp.status}`);
            err.status = resp.status;
            err.code = resp.status === 401 || /permission denied/i.test(String(parsedMsg))
                ? 'PERMISSION_DENIED'
                : `HTTP_${resp.status}`;
            throw err;
        }

        if (method === 'DELETE' || resp.status === 204) return null;
        const text = await resp.text().catch(() => '');
        if (!text) return null;
        try {
            return JSON.parse(text);
        } catch (e) {
            return null;
        }
    }

    function normalizeTableEntries(raw) {
        if (!raw || typeof raw !== 'object') return [];
        const entries = [];
        if (Array.isArray(raw)) {
            raw.forEach((val, idx) => {
                if (val && typeof val === 'object') {
                    entries.push({ key: String(idx), row: decodeFromRtdb(val) });
                }
            });
        } else {
            Object.keys(raw).forEach((key) => {
                const val = raw[key];
                if (val && typeof val === 'object') {
                    entries.push({ key, row: decodeFromRtdb(val) });
                }
            });
        }
        return entries;
    }

    async function fetchTableEntries(table) {
        const raw = await rtdbRequest('GET', resolveTablePath(table));
        return normalizeTableEntries(raw);
    }

    async function fetchSingleEntry(table, key) {
        const raw = await rtdbRequest('GET', `${resolveTablePath(table)}/${key}`);
        if (!raw || typeof raw !== 'object') return null;
        return { key, row: decodeFromRtdb(raw) };
    }

    // --- Filter & Query Evaluation ---
    function valuesEqual(a, b) {
        if (a === b) return true;
        if (a === null || a === undefined || b === null || b === undefined) {
            return (a === null || a === undefined) && (b === null || b === undefined);
        }
        if ((typeof a === 'number' && typeof b === 'string') || (typeof a === 'string' && typeof b === 'number')) {
            return String(a) === String(b);
        }
        return false;
    }

    function compareValues(a, b) {
        if (a === b) return 0;
        if (a === null || a === undefined) return -1;
        if (b === null || b === undefined) return 1;
        if (typeof a === 'number' && typeof b === 'number') return a - b;
        const sa = String(a);
        const sb = String(b);
        return sa < sb ? -1 : (sa > sb ? 1 : 0);
    }

    function matchLike(value, pattern, caseInsensitive) {
        if (value === null || value === undefined) return false;
        const text = String(value);
        const escaped = String(pattern || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regexStr = '^' + escaped.replace(/%/g, '.*').replace(/_/g, '.') + '$';
        const regex = new RegExp(regexStr, caseInsensitive ? 'i' : '');
        return regex.test(text);
    }

    function splitOrClauses(expr) {
        const parts = [];
        let current = '';
        let inQuotes = false;
        for (let i = 0; i < expr.length; i += 1) {
            const ch = expr[i];
            if (ch === '"') {
                inQuotes = !inQuotes;
                current += ch;
            } else if (ch === ',' && !inQuotes) {
                if (current.trim()) parts.push(current.trim());
                current = '';
            } else {
                current += ch;
            }
        }
        if (current.trim()) parts.push(current.trim());
        return parts;
    }

    function unquoteValue(v) {
        const s = String(v ?? '').trim();
        if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
            return s.slice(1, -1);
        }
        if (s === 'null') return null;
        if (s === 'true') return true;
        if (s === 'false') return false;
        return s;
    }

    function evalOrClause(row, clause) {
        const match = clause.match(/^([^.]+)\.(eq|neq|gt|gte|lt|lte|is|like|ilike)\.([\s\S]*)$/);
        if (!match) return false;
        const col = match[1].trim();
        const op = match[2].trim();
        const val = unquoteValue(match[3]);
        return evalFilter(row, { op, col, val });
    }

    function evalFilter(row, filter) {
        if (filter.op === 'or') {
            const clauses = splitOrClauses(String(filter.expr || ''));
            return clauses.some((clause) => evalOrClause(row, clause));
        }
        if (filter.op === 'not') {
            return !evalFilter(row, { op: filter.innerOp, col: filter.col, val: filter.val });
        }

        const fieldVal = row ? row[filter.col] : undefined;
        const target = filter.val;

        switch (filter.op) {
            case 'eq':
                return valuesEqual(fieldVal, target);
            case 'neq':
                return !valuesEqual(fieldVal, target);
            case 'gt':
                return fieldVal !== null && fieldVal !== undefined && compareValues(fieldVal, target) > 0;
            case 'gte':
                return fieldVal !== null && fieldVal !== undefined && compareValues(fieldVal, target) >= 0;
            case 'lt':
                return fieldVal !== null && fieldVal !== undefined && compareValues(fieldVal, target) < 0;
            case 'lte':
                return fieldVal !== null && fieldVal !== undefined && compareValues(fieldVal, target) <= 0;
            case 'is':
                if (target === null) return fieldVal === null || fieldVal === undefined;
                return fieldVal === target;
            case 'in':
                return Array.isArray(target) && target.some((item) => valuesEqual(fieldVal, item));
            case 'like':
                return matchLike(fieldVal, target, false);
            case 'ilike':
                return matchLike(fieldVal, target, true);
            case 'contains':
                if (Array.isArray(fieldVal)) {
                    if (Array.isArray(target)) return target.every((t) => fieldVal.some((f) => valuesEqual(f, t)));
                    return fieldVal.some((f) => valuesEqual(f, target));
                }
                if (typeof fieldVal === 'string') return fieldVal.includes(String(target));
                return false;
            default:
                return true;
        }
    }

    function projectRow(row, selectCols) {
        if (!row || !selectCols || selectCols === '*') return row;
        const cols = String(selectCols)
            .split(',')
            .map((c) => c.trim())
            .filter(Boolean);
        if (cols.length === 0 || cols.includes('*')) return row;
        const out = {};
        cols.forEach((c) => {
            if (Object.prototype.hasOwnProperty.call(row, c)) {
                out[c] = row[c];
            } else {
                out[c] = null;
            }
        });
        return out;
    }

    // --- Supabase-compatible Query Builder backed by Firebase RTDB ---
    class FirebaseQueryBuilder {
        constructor(table) {
            this._table = table;
            this._action = 'select';
            this._selectCols = '*';
            this._selectOptions = {};
            this._payload = null;
            this._upsertOptions = {};
            this._filters = [];
            this._orders = [];
            this._limit = null;
            this._range = null;
            this._singleMode = null;
            this._returnSelect = false;
        }

        select(columns = '*', options = {}) {
            if (this._action !== 'select') {
                this._returnSelect = true;
            } else {
                this._action = 'select';
            }
            this._selectCols = columns || '*';
            this._selectOptions = options || {};
            return this;
        }

        insert(payload) {
            this._action = 'insert';
            this._payload = payload;
            return this;
        }

        upsert(payload, options = {}) {
            this._action = 'upsert';
            this._payload = payload;
            this._upsertOptions = options || {};
            return this;
        }

        update(payload) {
            this._action = 'update';
            this._payload = payload;
            return this;
        }

        delete() {
            this._action = 'delete';
            return this;
        }

        eq(col, val) { this._filters.push({ op: 'eq', col, val }); return this; }
        neq(col, val) { this._filters.push({ op: 'neq', col, val }); return this; }
        gt(col, val) { this._filters.push({ op: 'gt', col, val }); return this; }
        gte(col, val) { this._filters.push({ op: 'gte', col, val }); return this; }
        lt(col, val) { this._filters.push({ op: 'lt', col, val }); return this; }
        lte(col, val) { this._filters.push({ op: 'lte', col, val }); return this; }
        like(col, val) { this._filters.push({ op: 'like', col, val }); return this; }
        ilike(col, val) { this._filters.push({ op: 'ilike', col, val }); return this; }
        is(col, val) { this._filters.push({ op: 'is', col, val }); return this; }
        in(col, val) { this._filters.push({ op: 'in', col, val }); return this; }
        contains(col, val) { this._filters.push({ op: 'contains', col, val }); return this; }
        or(expr) { this._filters.push({ op: 'or', expr }); return this; }
        not(col, op, val) { this._filters.push({ op: 'not', col, innerOp: op, val }); return this; }

        filter(col, op, val) {
            this._filters.push({ op, col, val });
            return this;
        }

        order(col, options = {}) {
            this._orders.push({
                col,
                ascending: options.ascending !== false,
                nullsFirst: !!options.nullsFirst
            });
            return this;
        }

        limit(count) {
            this._limit = Number(count);
            return this;
        }

        range(from, to) {
            this._range = { from: Number(from) || 0, to: Number(to) || 0 };
            return this;
        }

        single() {
            this._singleMode = 'single';
            return this;
        }

        maybeSingle() {
            this._singleMode = 'maybeSingle';
            return this;
        }

        _tryFastKeyLookup() {
            const singleKeyCol = SINGLE_KEY_TABLES[this._table];
            if (singleKeyCol && this._filters.length === 1 && this._filters[0].op === 'eq' && this._filters[0].col === singleKeyCol) {
                return makeStorageKey(this._filters[0].val);
            }
            const conflictCols = TABLE_CONFLICTS[this._table];
            if (conflictCols && conflictCols.length > 1 && this._filters.length === conflictCols.length) {
                const map = {};
                const allEq = this._filters.every((f) => {
                    if (f.op !== 'eq') return false;
                    map[f.col] = f.val;
                    return true;
                });
                if (allEq && conflictCols.every((c) => Object.prototype.hasOwnProperty.call(map, c))) {
                    return conflictCols.map((c) => encodeKeySegment(map[c])).join('__');
                }
            }
            return null;
        }

        _formatResultRows(rows) {
            const totalCount = rows.length;
            let list = rows;

            if (this._orders.length > 0) {
                list = list.slice().sort((a, b) => {
                    for (let i = 0; i < this._orders.length; i += 1) {
                        const ord = this._orders[i];
                        const va = a ? a[ord.col] : undefined;
                        const vb = b ? b[ord.col] : undefined;
                        const aNull = va === null || va === undefined;
                        const bNull = vb === null || vb === undefined;
                        if (aNull && bNull) continue;
                        if (aNull) return ord.nullsFirst ? -1 : 1;
                        if (bNull) return ord.nullsFirst ? 1 : -1;
                        const cmp = compareValues(va, vb);
                        if (cmp !== 0) return ord.ascending ? cmp : -cmp;
                    }
                    return 0;
                });
            }

            if (this._range) {
                list = list.slice(this._range.from, this._range.to + 1);
            } else if (this._limit !== null && Number.isFinite(this._limit) && this._limit >= 0) {
                list = list.slice(0, this._limit);
            }

            const projected = list.map((r) => projectRow(r, this._selectCols));

            if (this._selectOptions && this._selectOptions.head) {
                return {
                    data: null,
                    error: null,
                    count: this._selectOptions.count ? totalCount : null
                };
            }

            if (this._singleMode === 'single') {
                if (projected.length === 0) {
                    return { data: null, error: { message: 'Registro não encontrado.', code: 'PGRST116' }, count: totalCount };
                }
                return { data: projected[0], error: null, count: this._selectOptions.count ? totalCount : null };
            }

            if (this._singleMode === 'maybeSingle') {
                return { data: projected.length > 0 ? projected[0] : null, error: null, count: this._selectOptions.count ? totalCount : null };
            }

            return {
                data: projected,
                error: null,
                count: this._selectOptions.count ? totalCount : null
            };
        }

        async _execute() {
            try {
                const tablePath = resolveTablePath(this._table);

                if (this._action === 'select') {
                    const fastKey = this._tryFastKeyLookup();
                    if (fastKey) {
                        const entry = await fetchSingleEntry(this._table, fastKey);
                        const rows = entry && this._filters.every((f) => evalFilter(entry.row, f)) ? [entry.row] : [];
                        return this._formatResultRows(rows);
                    }
                    const entries = await fetchTableEntries(this._table);
                    const matched = entries
                        .map((e) => e.row)
                        .filter((row) => this._filters.every((f) => evalFilter(row, f)));
                    return this._formatResultRows(matched);
                }

                if (this._action === 'insert') {
                    const inputRows = Array.isArray(this._payload) ? this._payload : [this._payload];
                    const cleanRows = inputRows.filter((r) => r && typeof r === 'object');
                    if (cleanRows.length === 0) {
                        return { data: this._returnSelect ? [] : null, error: null };
                    }
                    const patch = {};
                    const nowIso = new Date().toISOString();
                    const prepared = cleanRows.map((item) => {
                        const row = { ...item };
                        if (!row.created_at) row.created_at = nowIso;
                        if (row.id === undefined || row.id === null) row.id = generateNumericId();
                        const key = computeRowKey(this._table, row, null);
                        patch[key] = encodeForRtdb(row);
                        return row;
                    });
                    await rtdbRequest('PATCH', tablePath, patch);
                    if (this._returnSelect || this._singleMode) {
                        return this._formatResultRows(prepared);
                    }
                    return { data: prepared, error: null };
                }

                if (this._action === 'upsert') {
                    const inputRows = Array.isArray(this._payload) ? this._payload : [this._payload];
                    const cleanRows = inputRows.filter((r) => r && typeof r === 'object');
                    if (cleanRows.length === 0) {
                        return { data: this._returnSelect ? [] : null, error: null };
                    }
                    const conflictCols = parseConflictColumns(this._table, this._upsertOptions.onConflict);
                    const defaultCols = TABLE_CONFLICTS[this._table];
                    const usesDeterministicKey = conflictCols && defaultCols
                        && conflictCols.length === defaultCols.length
                        && conflictCols.every((c, idx) => c === defaultCols[idx]);

                    let existingEntries = null;
                    if (conflictCols && !usesDeterministicKey) {
                        existingEntries = await fetchTableEntries(this._table);
                    }

                    const patch = {};
                    const nowIso = new Date().toISOString();
                    const prepared = cleanRows.map((item) => {
                        const row = { ...item };
                        let key = null;
                        if (existingEntries && conflictCols) {
                            const found = existingEntries.find((e) =>
                                conflictCols.every((c) => valuesEqual(e.row[c], row[c]))
                            );
                            if (found) {
                                key = found.key;
                                if (found.row.id !== undefined && row.id === undefined) row.id = found.row.id;
                                if (found.row.created_at && !row.created_at) row.created_at = found.row.created_at;
                            }
                        }
                        if (!row.created_at) row.created_at = nowIso;
                        if (!key) {
                            key = computeRowKey(this._table, row, conflictCols);
                        }
                        if (row.id === undefined || row.id === null) {
                            row.id = key;
                        }
                        patch[key] = encodeForRtdb(row);
                        return row;
                    });

                    await rtdbRequest('PATCH', tablePath, patch);
                    if (this._returnSelect || this._singleMode) {
                        return this._formatResultRows(prepared);
                    }
                    return { data: prepared, error: null };
                }

                if (this._action === 'update') {
                    const updates = this._payload && typeof this._payload === 'object' ? this._payload : {};
                    const fastKey = this._tryFastKeyLookup();
                    if (fastKey) {
                        const entry = await fetchSingleEntry(this._table, fastKey);
                        if (!entry) return { data: [], error: null };
                        const merged = { ...entry.row, ...updates };
                        await rtdbRequest('PUT', `${tablePath}/${fastKey}`, encodeForRtdb(merged));
                        return this._returnSelect || this._singleMode
                            ? this._formatResultRows([merged])
                            : { data: [merged], error: null };
                    }

                    const entries = await fetchTableEntries(this._table);
                    const matched = entries.filter((e) => this._filters.every((f) => evalFilter(e.row, f)));
                    if (matched.length === 0) {
                        return { data: [], error: null };
                    }
                    const patch = {};
                    const updatedRows = matched.map((e) => {
                        const merged = { ...e.row, ...updates };
                        patch[e.key] = encodeForRtdb(merged);
                        return merged;
                    });
                    await rtdbRequest('PATCH', tablePath, patch);
                    return this._returnSelect || this._singleMode
                        ? this._formatResultRows(updatedRows)
                        : { data: updatedRows, error: null };
                }

                if (this._action === 'delete') {
                    const fastKey = this._tryFastKeyLookup();
                    if (fastKey) {
                        await rtdbRequest('DELETE', `${tablePath}/${fastKey}`);
                        return { data: [], error: null };
                    }
                    const entries = await fetchTableEntries(this._table);
                    const matched = entries.filter((e) => this._filters.every((f) => evalFilter(e.row, f)));
                    if (matched.length === 0) {
                        return { data: [], error: null };
                    }
                    const patch = {};
                    matched.forEach((e) => {
                        patch[e.key] = null;
                    });
                    await rtdbRequest('PATCH', tablePath, patch);
                    return { data: matched.map((e) => e.row), error: null };
                }

                return { data: null, error: { message: `Ação desconhecida: ${this._action}` } };
            } catch (err) {
                return {
                    data: null,
                    error: {
                        message: err?.message || String(err),
                        code: err?.code || 'FIREBASE_ERROR',
                        status: err?.status || 0
                    }
                };
            }
        }

        then(resolve, reject) {
            return this._execute().then(resolve, reject);
        }

        catch(reject) {
            return this._execute().catch(reject);
        }

        finally(cb) {
            return this._execute().finally(cb);
        }
    }

    // --- Lightweight Realtime Channel Poller ---
    class FirebaseChannel {
        constructor(name) {
            this.name = name;
            this._handlers = [];
            this._timers = [];
            this._active = false;
        }

        on(type, filter, callback) {
            this._handlers.push({ type, filter: filter || {}, callback });
            return this;
        }

        subscribe() {
            if (this._active) return this;
            this._active = true;

            this._handlers.forEach((handler) => {
                const table = handler.filter?.table;
                if (!table || typeof handler.callback !== 'function') return;

                let initialized = false;
                let prevMap = new Map();

                const poll = async () => {
                    if (!this._active) return;
                    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
                    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
                    try {
                        const entries = await fetchTableEntries(table);
                        const nextMap = new Map();
                        entries.forEach((e) => {
                            nextMap.set(e.key, { row: e.row, sig: JSON.stringify(e.row) });
                        });

                        if (!initialized) {
                            prevMap = nextMap;
                            initialized = true;
                            return;
                        }

                        nextMap.forEach((val, key) => {
                            const old = prevMap.get(key);
                            if (!old) {
                                handler.callback({ eventType: 'INSERT', new: val.row, old: {} });
                            } else if (old.sig !== val.sig) {
                                handler.callback({ eventType: 'UPDATE', new: val.row, old: old.row });
                            }
                        });

                        prevMap.forEach((old, key) => {
                            if (!nextMap.has(key)) {
                                handler.callback({ eventType: 'DELETE', new: {}, old: old.row });
                            }
                        });

                        prevMap = nextMap;
                    } catch (e) {}
                };

                poll();
                const timer = setInterval(poll, 15000);
                this._timers.push(timer);
            });

            return this;
        }

        unsubscribe() {
            this._active = false;
            this._timers.forEach((t) => clearInterval(t));
            this._timers = [];
        }
    }

    // --- Profile Sync Helper for Firebase Auth ---
    async function ensureUserProfile(session, metadata = {}) {
        if (!session?.user?.id) return null;
        const uid = session.user.id;
        const key = makeStorageKey(uid);
        try {
            const existing = await fetchSingleEntry('profiles', key);
            if (existing && existing.row) return existing.row;

            const email = String(session.user.email || '').trim().toLowerCase();
            const isDefaultAdmin = ADMIN_EMAILS.has(email);

            let legacyProfile = null;
            if (email) {
                try {
                    const allProfiles = await fetchTableEntries('profiles');
                    const matched = allProfiles.find((entry) =>
                        String(entry?.row?.email || '').trim().toLowerCase() === email
                    );
                    if (matched && matched.row) {
                        legacyProfile = matched.row;
                    }
                } catch (e) {}
            }

            const profile = {
                ...(legacyProfile || {}),
                id: uid,
                email: session.user.email || legacyProfile?.email || '',
                first_name: metadata.first_name || legacyProfile?.first_name || session.user.user_metadata?.first_name || '',
                last_name: metadata.last_name || legacyProfile?.last_name || session.user.user_metadata?.last_name || '',
                plant_id: metadata.plant_id || legacyProfile?.plant_id || session.user.user_metadata?.plant_id || 'cambui',
                role: legacyProfile?.role || (isDefaultAdmin ? 'Gerente' : 'Operador'),
                is_admin: isDefaultAdmin || legacyProfile?.is_admin === true,
                created_at: legacyProfile?.created_at || new Date().toISOString()
            };
            await rtdbRequest('PUT', `profiles/${key}`, encodeForRtdb(profile));
            return profile;
        } catch (e) {
            return null;
        }
    }

    // --- Shared Auth API ---
    const authApi = {
        async getSession() {
            const stored = readStoredSession();
            if (!stored) return { data: { session: null }, error: null };
            const valid = await refreshSessionIfNeeded(stored);
            return { data: { session: valid }, error: null };
        },

        async getUser() {
            const { data } = await this.getSession();
            return { data: { user: data?.session?.user || null }, error: null };
        },

        async signInWithPassword({ email, password }) {
            try {
                const resp = await fetch(`${IDENTITY_TOOLKIT_BASE}/accounts:signInWithPassword?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        email: String(email || '').trim(),
                        password: String(password || ''),
                        returnSecureToken: true
                    })
                });
                const json = await resp.json().catch(() => ({}));
                if (!resp.ok) {
                    return { data: { user: null, session: null }, error: normalizeFirebaseAuthError(json?.error?.message, `HTTP ${resp.status}`) };
                }
                const session = buildSessionFromAuthResponse(json);
                writeStoredSession(session);
                const profile = await ensureUserProfile(session);
                if (profile) {
                    session.user.user_metadata = {
                        ...session.user.user_metadata,
                        first_name: profile.first_name || session.user.user_metadata.first_name || '',
                        last_name: profile.last_name || session.user.user_metadata.last_name || '',
                        plant_id: profile.plant_id || session.user.user_metadata.plant_id || 'cambui'
                    };
                    writeStoredSession(session);
                }
                notifyAuthListeners('SIGNED_IN', session);
                return { data: { user: session.user, session }, error: null };
            } catch (err) {
                return { data: { user: null, session: null }, error: normalizeFirebaseAuthError('NETWORK_REQUEST_FAILED', err?.message) };
            }
        },

        async signUp({ email, password, options = {} }) {
            try {
                const metadata = options?.data || {};
                const resp = await fetch(`${IDENTITY_TOOLKIT_BASE}/accounts:signUp?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        email: String(email || '').trim(),
                        password: String(password || ''),
                        returnSecureToken: true
                    })
                });
                const json = await resp.json().catch(() => ({}));
                if (!resp.ok) {
                    return { data: { user: null, session: null }, error: normalizeFirebaseAuthError(json?.error?.message, `HTTP ${resp.status}`) };
                }
                const session = buildSessionFromAuthResponse(json, metadata);
                writeStoredSession(session);
                await ensureUserProfile(session, metadata);
                notifyAuthListeners('SIGNED_IN', session);
                return { data: { user: session.user, session }, error: null };
            } catch (err) {
                return { data: { user: null, session: null }, error: normalizeFirebaseAuthError('NETWORK_REQUEST_FAILED', err?.message) };
            }
        },

        async signOut() {
            writeStoredSession(null);
            notifyAuthListeners('SIGNED_OUT', null);
            return { error: null };
        },

        async resetPasswordForEmail(email) {
            try {
                const cleanEmail = String(email || '').trim();
                if (!cleanEmail) {
                    return { data: null, error: normalizeFirebaseAuthError('MISSING_EMAIL') };
                }
                const resp = await fetch(`${IDENTITY_TOOLKIT_BASE}/accounts:sendOobCode?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        requestType: 'PASSWORD_RESET',
                        email: cleanEmail
                    })
                });
                const json = await resp.json().catch(() => ({}));
                if (!resp.ok) {
                    return { data: null, error: normalizeFirebaseAuthError(json?.error?.message, `HTTP ${resp.status}`) };
                }
                return { data: json, error: null };
            } catch (err) {
                return { data: null, error: normalizeFirebaseAuthError('NETWORK_REQUEST_FAILED', err?.message) };
            }
        },

        onAuthStateChange(callback) {
            if (typeof callback === 'function') {
                authListeners.add(callback);
            }
            return {
                data: {
                    subscription: {
                        unsubscribe: () => {
                            authListeners.delete(callback);
                        }
                    }
                }
            };
        }
    };

    if (typeof window.addEventListener === 'function') {
        window.addEventListener('storage', (event) => {
            if (event.key === AUTH_STORAGE_KEY) {
                const session = readStoredSession();
                notifyAuthListeners(session ? 'SIGNED_IN' : 'SIGNED_OUT', session);
            }
        });
    }

    // --- Direct Helpers for Snapshots, Audit Logs, and Backups ---
    async function upsertSnapshot(table, plantId, payload, options = {}) {
        const key = makeStorageKey(plantId);
        const row = {
            ...payload,
            plant_id: plantId,
            updated_at: payload.updated_at || new Date().toISOString()
        };
        const encoded = encodeForRtdb(row);
        if (options.useKeepalive) {
            const bodyStr = JSON.stringify(encoded);
            if (bodyStr.length > 60000) {
                const err = new Error('Payload grande demais para sincronização keepalive.');
                err.status = 'keepalive-size';
                throw err;
            }
        }
        await rtdbRequest('PUT', `${resolveTablePath(table)}/${key}`, encoded, { useKeepalive: !!options.useKeepalive });
        return true;
    }

    async function getSnapshot(table, plantId) {
        const key = makeStorageKey(plantId);
        const entry = await fetchSingleEntry(table, key);
        return entry ? entry.row : null;
    }

    async function pushAuditRows(rows, options = {}) {
        if (!Array.isArray(rows) || rows.length === 0) return true;
        const patch = {};
        rows.forEach((row) => {
            const item = { ...row };
            if (!item.id) item.id = generateNumericId();
            const key = makeStorageKey(item.id);
            patch[key] = encodeForRtdb(item);
        });
        await rtdbRequest('PATCH', resolveTablePath('audit_logs'), patch, { useKeepalive: !!options.useKeepalive });
        return true;
    }

    async function getTableRows(table) {
        const entries = await fetchTableEntries(table);
        return entries.map((e) => e.row);
    }

    async function upsertTableRows(table, rows, onConflict) {
        if (!Array.isArray(rows) || rows.length === 0) return { imported: 0, skipped: true };
        const conflictCols = parseConflictColumns(table, onConflict);
        const tablePath = resolveTablePath(table);
        const chunkSize = 200;
        let imported = 0;

        for (let i = 0; i < rows.length; i += chunkSize) {
            const chunk = rows.slice(i, i + chunkSize);
            const patch = {};
            chunk.forEach((item) => {
                if (!item || typeof item !== 'object') return;
                const row = { ...item };
                const key = computeRowKey(table, row, conflictCols);
                if (row.id === undefined || row.id === null) row.id = key;
                patch[key] = encodeForRtdb(row);
            });
            await rtdbRequest('PATCH', tablePath, patch);
            imported += chunk.length;
        }
        return { imported };
    }

    // Visual badge on standalone sub-pages (potencial, cota, entrega-hora, meta) so operator always sees active year
    function mountSubpageYearBadge() {
        try {
            if (typeof document === 'undefined' || !document.body) return;
            const pathName = String(window.location?.pathname || '').toLowerCase();
            if (!pathName || pathName.endsWith('/') || pathName.endsWith('/index.html') || pathName.endsWith('\\index.html')) {
                return;
            }
            if (!document.title.startsWith(`[${activeYear}]`)) {
                document.title = `[${activeYear}] ${document.title}`;
            }
            if (document.getElementById('horimetro-year-badge')) return;
            const badge = document.createElement('div');
            badge.id = 'horimetro-year-badge';
            badge.style.cssText = [
                'position:fixed',
                'bottom:12px',
                'left:12px',
                'z-index:99999',
                'display:inline-flex',
                'align-items:center',
                'gap:8px',
                'padding:6px 12px',
                'border-radius:999px',
                'font-family:system-ui,-apple-system,sans-serif',
                'font-size:12px',
                'font-weight:700',
                'box-shadow:0 4px 12px rgba(0,0,0,0.22)',
                activeYear === BASE_YEAR
                    ? 'background:#1f2937;color:#f9fafb;border:1px solid #374151'
                    : 'background:#059669;color:#ffffff;border:1px solid #10b981'
            ].join(';');
            badge.innerHTML = `<span>Ano ${activeYear}</span><a href="./index.html?year=${encodeURIComponent(activeYear)}" style="color:inherit;text-decoration:underline;opacity:0.9">Voltar</a>`;
            document.body.appendChild(badge);
        } catch (e) {}
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', mountSubpageYearBadge, { once: true });
        } else {
            mountSubpageYearBadge();
        }
    }

    function createClient() {
        return {
            auth: authApi,
            from(table) {
                return new FirebaseQueryBuilder(table);
            },
            channel(name) {
                return new FirebaseChannel(name);
            },
            removeChannel(channel) {
                if (channel && typeof channel.unsubscribe === 'function') {
                    channel.unsubscribe();
                }
            }
        };
    }

    const sharedClient = createClient();

    window.HorimetroFirebase = {
        __version: '1.1.0',
        config: { ...FIREBASE_CONFIG },
        databaseUrl: DB_URL,
        dbRoot: DB_ROOT,
        baseYear: BASE_YEAR,
        authStorageKey: AUTH_STORAGE_KEY,
        globalTables: Array.from(GLOBAL_TABLES),
        createClient,
        client: sharedClient,
        getActiveYear,
        setActiveYear,
        isBaseYear,
        getStorageYearPrefix,
        getAvailableYears: readAvailableYears,
        addAvailableYear,
        syncAvailableYearsFromRemote,
        resolveTablePath,
        rawLocalStorage,
        upsertSnapshot,
        getSnapshot,
        pushAuditRows,
        getTableRows,
        upsertTableRows,
        getSessionSync: readStoredSession,
        getAuthTokenSync,
        getAuthEmailSync,
        encodeForRtdb,
        decodeFromRtdb
    };

    window.supabase = {
        createClient: () => sharedClient
    };
})(window);
