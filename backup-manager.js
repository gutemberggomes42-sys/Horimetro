(function (window) {
    'use strict';

    const FIREBASE_DB_URL = 'https://academia-a7a24-default-rtdb.firebaseio.com';
    const DB_ROOT = 'horimetro_db';
    const BACKUP_STORAGE_KEY = 'horimetro_complete_backup_last';
    const LOCAL_SNAPSHOT_KEY = 'horimetro_local_snapshot_last';
    const VERSION = 2;

    const TABLES = [
        { name: 'profiles', conflict: 'id' },
        { name: 'shift_config', conflict: 'plant_id,shift_name' },
        { name: 'audit_logs' },
        { name: 'daily_reports_cambui', conflict: 'frente_id,date' },
        { name: 'daily_reports_panorama', conflict: 'frente_id,date' },
        { name: 'daily_reports_vale_verdao', conflict: 'frente_id,date' },
        { name: 'daily_reports_floresta', conflict: 'frente_id,date' },
        { name: 'frentes_cambui' },
        { name: 'frentes_panorama' },
        { name: 'frentes_vale_verdao' },
        { name: 'frentes_floresta' },
        { name: 'equipments_cambui' },
        { name: 'equipments_panorama' },
        { name: 'equipments_vale_verdao' },
        { name: 'equipments_floresta' },
        { name: 'rain_logs' },
        { name: 'zeus_farms', conflict: 'plant_id,code' },
        { name: 'planting_daily_logs' },
        { name: 'availability_logs' },
        { name: 'farms' },
        { name: 'frente_targets' },
        { name: 'soil_prep_farms' },
        { name: 'soil_prep_daily_entries' },
        { name: 'soil_prep_daily_logs' },
        { name: 'soil_prep_frente_targets' },
        { name: 'industry_stops' },
        { name: 'harvest_schedule' },
        { name: 'harvest_frentes' },
        { name: 'harvest_goals' },
        { name: 'harvest_daily_entries' },
        { name: 'harvest_transport_goals', conflict: 'plant_id,group_name' },
        { name: 'harvest_transport_daily_entries' },
        { name: 'potencial_data', conflict: 'plant_id' },
        { name: 'cota_data', conflict: 'plant_id' },
        { name: 'entrega_hora_data', conflict: 'plant_id' },
        { name: 'meta_data', conflict: 'plant_id' }
    ];

    function safeJsonParse(value, fallback = null) {
        if (value === null || typeof value === 'undefined') return fallback;
        try {
            return JSON.parse(value);
        } catch (error) {
            return fallback;
        }
    }

    function shouldSkipStorageKey(key) {
        const normalized = String(key || '').toLowerCase();
        if (!normalized) return true;
        if (normalized === BACKUP_STORAGE_KEY.toLowerCase()) return true;
        if (normalized === LOCAL_SNAPSHOT_KEY.toLowerCase()) return true;
        if (normalized.includes('auth-token')) return true;
        if (normalized.includes('firebase_auth_session')) return true;
        if (normalized.includes('supabase') && normalized.includes('auth')) return true;
        if (/gemini_key|deepseek_key|apikey|api_key|secret/.test(normalized)) return true;
        return false;
    }

    function collectLocalStorage() {
        const items = {};
        try {
            for (let i = 0; i < localStorage.length; i += 1) {
                const key = localStorage.key(i);
                if (shouldSkipStorageKey(key)) continue;
                items[key] = localStorage.getItem(key);
            }
        } catch (error) {
            return { items, error: String(error && error.message ? error.message : error) };
        }
        return { items, count: Object.keys(items).length };
    }

    function readStoredBackup() {
        return safeJsonParse(localStorage.getItem(BACKUP_STORAGE_KEY), null)
            || safeJsonParse(localStorage.getItem(LOCAL_SNAPSHOT_KEY), null);
    }

    function storeBackup(backup) {
        try {
            const serialized = JSON.stringify(backup);
            if (serialized.length > 2 * 1024 * 1024) {
                return;
            }
            localStorage.setItem(BACKUP_STORAGE_KEY, serialized);
        } catch (error) {
            console.warn('Nao foi possivel guardar backup completo no localStorage:', error);
        }
    }

    function storeLocalSnapshot(reason) {
        const snapshot = {
            version: VERSION,
            app: 'horimetro',
            kind: 'local-snapshot',
            reason: reason || 'manual',
            createdAt: new Date().toISOString(),
            sourceUrl: window.location.href,
            localStorage: collectLocalStorage()
        };
        try {
            localStorage.setItem(LOCAL_SNAPSHOT_KEY, JSON.stringify(snapshot));
        } catch (error) {
            console.warn('Nao foi possivel guardar snapshot local:', error);
        }
        return snapshot;
    }

    function downloadJson(data, filename) {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        setTimeout(() => {
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
        }, 100);
    }

    function getAuthToken() {
        if (window.HorimetroFirebase && typeof window.HorimetroFirebase.getAuthTokenSync === 'function') {
            return window.HorimetroFirebase.getAuthTokenSync();
        }
        return null;
    }

    async function fetchTableRows(tableName) {
        if (window.HorimetroFirebase && typeof window.HorimetroFirebase.getTableRows === 'function') {
            return await window.HorimetroFirebase.getTableRows(tableName);
        }

        const token = getAuthToken();
        const url = `${FIREBASE_DB_URL}/${DB_ROOT}/${tableName}.json${token ? `?auth=${encodeURIComponent(token)}` : ''}`;
        const response = await fetch(url, { method: 'GET' });
        if (!response.ok) {
            const text = await response.text().catch(() => '');
            throw new Error(`${response.status} ${response.statusText}${text ? ` - ${text}` : ''}`);
        }
        const raw = await response.json();
        if (!raw || typeof raw !== 'object') return [];
        if (Array.isArray(raw)) return raw.filter((item) => item && typeof item === 'object');
        return Object.values(raw).filter((item) => item && typeof item === 'object');
    }

    async function exportBackup(options = {}) {
        const tables = {};
        const errors = [];

        for (const table of TABLES) {
            try {
                const rows = await fetchTableRows(table.name);
                tables[table.name] = {
                    rows,
                    count: rows.length,
                    exportedAt: new Date().toISOString()
                };
            } catch (error) {
                const message = String(error && error.message ? error.message : error);
                tables[table.name] = {
                    rows: [],
                    count: 0,
                    error: message,
                    exportedAt: new Date().toISOString()
                };
                errors.push({ table: table.name, error: message });
            }
        }

        const activeYear = window.HorimetroFirebase?.getActiveYear ? window.HorimetroFirebase.getActiveYear() : '2026';
        const localData = collectLocalStorage();
        const backup = {
            version: VERSION,
            app: 'horimetro',
            backend: 'firebase-rtdb',
            year: activeYear,
            createdAt: new Date().toISOString(),
            sourceUrl: window.location.href,
            firebaseDatabaseUrl: FIREBASE_DB_URL,
            tables,
            localStorage: localData,
            summary: {
                tablesTotal: TABLES.length,
                tablesOk: TABLES.length - errors.length,
                tablesWithError: errors.length,
                rowsTotal: Object.values(tables).reduce((sum, table) => sum + (table.count || 0), 0),
                localStorageKeys: Object.keys(localData.items || {}).length
            },
            errors
        };

        storeBackup(backup);

        if (options.download !== false) {
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            downloadJson(backup, `backup-horimetro-${activeYear}-${stamp}.json`);
        }

        return backup;
    }

    function normalizeLocalStorageBackup(localStorageBackup) {
        if (!localStorageBackup || typeof localStorageBackup !== 'object') return { items: {} };
        if (localStorageBackup.items && typeof localStorageBackup.items === 'object') return localStorageBackup;
        return {
            items: localStorageBackup,
            count: Object.keys(localStorageBackup).length
        };
    }

    function normalizeBackup(raw) {
        if (!raw || typeof raw !== 'object') throw new Error('Arquivo de backup invalido.');
        if (raw.app !== 'horimetro' && !raw.tables && !raw.localStorage && !raw.items && raw.kind !== 'local-snapshot') {
            throw new Error('Este arquivo nao parece ser um backup do Horimetro.');
        }

        const backup = { ...raw };
        if (!backup.app) backup.app = 'horimetro';
        if (!backup.localStorage && backup.items && typeof backup.items === 'object') {
            backup.localStorage = { items: backup.items, count: Object.keys(backup.items).length };
        }
        backup.localStorage = normalizeLocalStorageBackup(backup.localStorage);
        if (!backup.tables || typeof backup.tables !== 'object') backup.tables = {};
        return backup;
    }

    function isRemoteUnavailableError(error) {
        const status = Number(error && error.status) || 0;
        const message = String(error && error.message ? error.message : error).toLowerCase();
        return status >= 500
            || message.includes('failed to fetch')
            || message.includes('network');
    }

    function restoreLocalStorage(backup) {
        const items = backup && backup.localStorage && backup.localStorage.items;
        if (!items || typeof items !== 'object') return 0;

        let restored = 0;
        Object.entries(items).forEach(([key, value]) => {
            if (shouldSkipStorageKey(key)) return;
            try {
                if (typeof value === 'undefined') return;
                const storageValue = typeof value === 'string' ? value : JSON.stringify(value);
                localStorage.setItem(key, storageValue === undefined ? '' : storageValue);
                restored += 1;
            } catch (error) {
                console.warn(`Nao foi possivel restaurar localStorage ${key}:`, error);
            }
        });
        return restored;
    }

    async function upsertTableRows(table, rows) {
        if (!Array.isArray(rows) || rows.length === 0) return { imported: 0, skipped: true };

        if (window.HorimetroFirebase && typeof window.HorimetroFirebase.upsertTableRows === 'function') {
            return await window.HorimetroFirebase.upsertTableRows(table.name, rows, table.conflict);
        }

        const token = getAuthToken();
        const url = `${FIREBASE_DB_URL}/${DB_ROOT}/${table.name}.json${token ? `?auth=${encodeURIComponent(token)}` : ''}`;
        const patch = {};
        rows.forEach((row, idx) => {
            if (!row || typeof row !== 'object') return;
            const key = row.id ? `k_${String(row.id).replace(/[.$#\[\]\/]/g, '_')}` : `imp_${Date.now()}_${idx}`;
            patch[key] = row;
        });

        const response = await fetch(url, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch)
        });
        if (!response.ok) {
            const text = await response.text().catch(() => '');
            const error = new Error(`${response.status} ${response.statusText}${text ? ` - ${text}` : ''}`);
            error.status = response.status;
            error.table = table.name;
            throw error;
        }
        return { imported: rows.length };
    }

    function enrichBackupTablesFromLocalStorage(backup) {
        const items = backup?.localStorage?.items;
        if (!items || typeof items !== 'object') return backup;
        const tables = backup.tables && typeof backup.tables === 'object' ? { ...backup.tables } : {};
        const ensureTableRows = (name) => {
            if (!tables[name] || !Array.isArray(tables[name].rows)) {
                tables[name] = { rows: [], count: 0 };
            } else {
                tables[name] = { ...tables[name], rows: [...tables[name].rows] };
            }
            return tables[name].rows;
        };

        const plants = ['cambui', 'panorama', 'vale-verdao', 'floresta'];
        const plantSuffix = (p) => p.replace(/-/g, '_');

        // 1. Recover frentes_* from cachedTypes_* if table is empty
        plants.forEach((plant) => {
            const cachedTypes = safeJsonParse(items[`cachedTypes_${plant}`], null);
            const tableName = `frentes_${plantSuffix(plant)}`;
            if (cachedTypes && typeof cachedTypes === 'object') {
                const rows = ensureTableRows(tableName);
                const existingNames = new Set(rows.map((r) => String(r?.name || '').trim().toUpperCase()));
                Object.entries(cachedTypes).forEach(([name, type]) => {
                    const cleanName = String(name || '').trim();
                    if (!cleanName || existingNames.has(cleanName.toUpperCase())) return;
                    rows.push({ name: cleanName, type: type || 'trator' });
                    existingNames.add(cleanName.toUpperCase());
                });
                tables[tableName].count = rows.length;
            }
        });

        // 2. Recover daily_reports_* from cachedData_* if missing
        plants.forEach((plant) => {
            const cachedData = safeJsonParse(items[`cachedData_${plant}`], null);
            const tableName = `daily_reports_${plantSuffix(plant)}`;
            if (cachedData && typeof cachedData === 'object') {
                const rows = ensureTableRows(tableName);
                const existingKeys = new Set(rows.map((r) => `${r?.frente_id}|${r?.date}`));
                Object.entries(cachedData).forEach(([frenteId, datesMap]) => {
                    if (!datesMap || typeof datesMap !== 'object') return;
                    Object.entries(datesMap).forEach(([date, reportData]) => {
                        if (!reportData || typeof reportData !== 'object') return;
                        const k = `${frenteId}|${date}`;
                        if (existingKeys.has(k)) return;
                        rows.push({ frente_id: frenteId, date, report_data: reportData });
                        existingKeys.add(k);
                    });
                });
                tables[tableName].count = rows.length;
            }
        });

        // 3. Recover potencial_data from safraTransportesData_* if missing
        plants.forEach((plant) => {
            const pot = safeJsonParse(items[`safraTransportesData_${plant}`], null);
            if (!pot || typeof pot !== 'object') return;
            const rows = ensureTableRows('potencial_data');
            if (!rows.some((r) => r?.plant_id === plant)) {
                rows.push({
                    plant_id: plant,
                    data: pot,
                    updated_at: pot.lastUpdated || new Date().toISOString()
                });
                tables.potencial_data.count = rows.length;
            }
        });

        // 4. Merge extra entrega_hora_data dates from ggomes-log-data-v83-date_*
        plants.forEach((plant) => {
            const prefix = `ggomes-log-data-v83-date_${plant}-`;
            const dateKeys = Object.keys(items).filter((k) => k.startsWith(prefix)).sort();
            if (dateKeys.length === 0) return;

            const rows = ensureTableRows('entrega_hora_data');
            let row = rows.find((r) => r?.plant_id === plant);
            const cfg = safeJsonParse(items[`ggomes-log-data-v83-config_${plant}`], {}) || {};
            if (!row) {
                row = {
                    plant_id: plant,
                    data: {
                        version: cfg.version || '8.3',
                        timestamp: cfg.timestamp || new Date().toISOString(),
                        currentDate: dateKeys[dateKeys.length - 1].slice(prefix.length),
                        fronts: cfg.fronts || [],
                        frontConfigs: cfg.data?.frontConfigs || cfg.frontConfigs || {},
                        dailyGoals: cfg.data?.dailyGoals || cfg.dailyGoals || {},
                        ui: cfg.ui || {},
                        reports: cfg.reports || [],
                        dateEntries: {}
                    },
                    updated_at: cfg.timestamp || new Date().toISOString()
                };
                rows.push(row);
            }
            if (!row.data || typeof row.data !== 'object') row.data = {};
            if (!row.data.dateEntries || typeof row.data.dateEntries !== 'object') row.data.dateEntries = {};
            let newestTs = row.updated_at || '';
            dateKeys.forEach((k) => {
                const dateStr = k.slice(prefix.length);
                const parsed = safeJsonParse(items[k], null);
                if (!parsed || typeof parsed !== 'object') return;
                const existing = row.data.dateEntries[dateStr];
                if (!existing || String(parsed.timestamp || '') >= String(existing.timestamp || '')) {
                    row.data.dateEntries[dateStr] = parsed;
                }
                if (parsed.timestamp && parsed.timestamp > newestTs) {
                    newestTs = parsed.timestamp;
                }
            });
            const allDates = Object.keys(row.data.dateEntries).sort();
            if (allDates.length > 0) row.data.currentDate = allDates[allDates.length - 1];
            if (newestTs) {
                row.updated_at = newestTs;
                row.data.timestamp = newestTs;
            }
            tables.entrega_hora_data.count = rows.length;
        });

        return { ...backup, tables };
    }

    async function importBackupObject(rawBackup, options = {}) {
        const backup = enrichBackupTablesFromLocalStorage(normalizeBackup(rawBackup));
        const result = {
            accepted: true,
            localStorageRestored: 0,
            tablesImported: {},
            errors: [],
            remoteAttempted: false,
            remoteSkipped: false,
            remoteSkippedReason: ''
        };

        storeBackup(backup);
        result.localStorageRestored = restoreLocalStorage(backup);

        if (options.restoreRemote !== false && backup.tables && typeof backup.tables === 'object') {
            const tableDefs = [...TABLES];
            // Also restore any extra tables present in the backup JSON
            Object.keys(backup.tables).forEach((name) => {
                if (!tableDefs.some((t) => t.name === name)) {
                    tableDefs.push({ name });
                }
            });

            for (const table of tableDefs) {
                const tableBackup = backup.tables[table.name];
                if (!tableBackup || !Array.isArray(tableBackup.rows) || tableBackup.rows.length === 0) {
                    result.tablesImported[table.name] = { imported: 0, skipped: true };
                    continue;
                }

                try {
                    result.remoteAttempted = true;
                    result.tablesImported[table.name] = await upsertTableRows(table, tableBackup.rows);
                } catch (error) {
                    const message = String(error && error.message ? error.message : error);
                    result.tablesImported[table.name] = { imported: 0, error: message };
                    result.errors.push({ table: table.name, error: message });
                    if (isRemoteUnavailableError(error)) {
                        result.remoteSkipped = true;
                        result.remoteSkippedReason = message;
                        break;
                    }
                }
            }
        }

        storeLocalSnapshot('import');
        window.dispatchEvent(new CustomEvent('horimetro-backup-imported', { detail: result }));
        return result;
    }

    async function importBackupFile(file, options = {}) {
        if (!file) throw new Error('Nenhum arquivo selecionado.');
        const text = (await file.text()).replace(/^\uFEFF/, '').trim();
        if (!text) throw new Error('Arquivo de backup vazio.');
        const backup = safeJsonParse(text, null);
        if (!backup) throw new Error('Arquivo JSON invalido.');
        return importBackupObject(backup, options);
    }

    function getStoredLocalStorageItems() {
        const stored = readStoredBackup();
        return stored && stored.localStorage && stored.localStorage.items
            ? stored.localStorage.items
            : {};
    }

    function getStorageValue(key) {
        const direct = localStorage.getItem(key);
        if (direct !== null) return direct;
        const storedItems = getStoredLocalStorageItems();
        return Object.prototype.hasOwnProperty.call(storedItems, key) ? storedItems[key] : null;
    }

    function getParsedStorageValue(key, fallback = null) {
        return safeJsonParse(getStorageValue(key), fallback);
    }

    function getHorimetroCache(plantId) {
        const dataKey = `cachedData_${plantId}`;
        const typeKey = `cachedTypes_${plantId}`;
        const data = getParsedStorageValue(dataKey, null);
        const types = getParsedStorageValue(typeKey, null);

        if (data && typeof data === 'object') {
            return {
                data,
                types: types && typeof types === 'object' ? types : {},
                source: localStorage.getItem(dataKey) !== null ? 'cache local' : 'backup importado'
            };
        }

        return null;
    }

    window.HorimetroBackupManager = {
        version: VERSION,
        tables: TABLES.map((table) => ({ ...table })),
        exportBackup,
        importBackupFile,
        importBackupObject,
        storeLocalSnapshot,
        readStoredBackup,
        getStorageValue,
        getParsedStorageValue,
        getHorimetroCache
    };

    try {
        window.addEventListener('beforeunload', () => storeLocalSnapshot('beforeunload'));
    } catch (error) {
        console.warn('Nao foi possivel registrar snapshot local automatico:', error);
    }
})(window);
