// La lógica de actualización la maneja la Chrome Web Store automáticamente


// Variable para rastrear la ventana de login/registro
let loginWindowId = null;

// Limpiar referencia si el usuario cierra la ventana manualmente
chrome.windows.onRemoved.addListener((windowId) => {
    if (windowId === loginWindowId) {
        loginWindowId = null;
    }
});

// Escuchar peticiones del popup para re-verificar
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    // (checkVersion eliminado)
    if (request.action === 'checkAuth') {
        // Ejecutar verificación de forma asíncrona y responder cuando termine
        verificarSesionWordpress().then(isAuthenticated => {
            sendResponse({ authenticated: isAuthenticated });
        });
        return true; // Indica que la respuesta será asíncrona
    }

    if (request.action === 'openAuthWindow' && request.url) {
        // Calcular dimensiones centradas (opcional, chrome lo maneja más o menos bien)
        // Usamos un tamaño razonable para el login/registro
        chrome.windows.create({
            url: request.url,
            type: 'popup',
            width: 580,
            height: 700
        }, (win) => {
            if (win) {
                loginWindowId = win.id;
            }
        });
    }
});

// Ejecutar verificación de versión al iniciar el service worker
// (Verificación de versión eliminada)
// Verifica sesión de usuario en WordPress usando cookies
async function verificarSesionWordpress() {
    try {
        const cookies = await chrome.cookies.getAll({ domain: 'empretics.com' });
        // Solo verificamos si existe la cookie de autenticación, no importa si está logueado activamente
        // La presencia de la cookie indica que tiene una cuenta y ha iniciado sesión alguna vez
        const loggedInCookie = cookies.find(cookie => cookie.name.startsWith('wordpress_logged_in_'));

        const isAuthenticated = !!loggedInCookie;

        // Guarda el estado en storage para que el popup lo pueda leer
        await chrome.storage.local.set({ wpAuthenticated: isAuthenticated });

        if (isAuthenticated) {
            // Si está autenticado, intentamos sincronizar
            sincronizarConNube();
        }

        // Si tenemos una ventana de login abierta y detectamos login exitoso, la cerramos
        if (isAuthenticated && loginWindowId) {
            chrome.windows.remove(loginWindowId).catch(() => {
                // Ignorar error si la ventana ya no existe
            });
            loginWindowId = null;
        }

        return isAuthenticated;
    } catch (error) {
        // Usar callback y no await para evitar errores en cascada dentro del catch
        chrome.storage.local.set({ wpAuthenticated: false }, () => {
            if (chrome.runtime.lastError) {
                // Ignorar silenciosamente errores de guardado en este punto
            }
        });
        console.warn('Problema verificando sesión WordPress (usando fallback false):', error);
        return false;
    }
}

// Ejecutar verificación al iniciar el service worker
verificarSesionWordpress();

// Escuchar cambios en las cookies de empretics.com para detectar login/logout automáticamente
chrome.cookies.onChanged.addListener((changeInfo) => {
    // Verificar si es una cookie de empretics.com y si es la cookie de WordPress login
    if (changeInfo.cookie.domain.includes('empretics.com') &&
        changeInfo.cookie.name.startsWith('wordpress_logged_in_')) {

        console.log('🔄 Cambio detectado en cookie de sesión de WordPress');

        // Re-verificar la sesión cuando cambia la cookie
        verificarSesionWordpress().then(isAuthenticated => {
            console.log('✅ Estado de autenticación actualizado:', isAuthenticated);
        });
    }
});

chrome.runtime.onInstalled.addListener(async (details) => {
    // Definir los nuevos defaults
    const codigosPorDefecto = {
        '.hola': 'Hola, ¿cómo estás?',
        ',gracias': 'Muchas gracias por tu ayuda',
        '#saludos': 'Saludos cordiales'
    };

    let resultado;
    try {
        // Intentar leer de local primero
        resultado = await chrome.storage.local.get('shortcuts');

        // Si local falla o está vacío, intentar leer de sync para ver si hay "basura" antigua
        if (!resultado.shortcuts || Object.keys(resultado.shortcuts).length === 0) {
            try {
                const syncResult = await chrome.storage.sync.get('shortcuts');
                if (syncResult.shortcuts) {
                    resultado = syncResult;
                }
            } catch (e) { }
        }
    } catch (error) {
        resultado = {};
    }

    const shortcuts = resultado.shortcuts || {};
    const keys = Object.keys(shortcuts);

    // CRITERIO DE LIMPIEZA:
    // 1. Si está vacío (Instalación limpia) -> Poner defaults.
    // 2. Si contiene los códigos "basura" antiguos (.1, +nuevo) -> Sobrescribir con defaults.
    const tieneBasura = keys.includes('.1') || keys.includes('+nuevo');
    const estaVacio = keys.length === 0;

    if (estaVacio || tieneBasura) {
        console.log('📦 Inicializando/Limpiando códigos por defecto...', { estaVacio, tieneBasura });

        // Guardamos en LOCAL y marcamos hasInitialSync: false
        await chrome.storage.local.set({
            shortcuts: codigosPorDefecto,
            hasInitialSync: false
        });

        // Forzamos la actualización en SYNC para eliminar la basura de la nube también
        try {
            await chrome.storage.sync.set({ shortcuts: codigosPorDefecto });
        } catch (error) {
            // Ignorar errores de sync
        }
    }
});

// =========================================================
// NUEVA LÓGICA PARA CÓDIGOS RECIENTES
// =========================================================

// NUEVO LISTENER: Maneja el código usado reportado por content.js
chrome.runtime.onMessage.addListener(
    function (request, sender, sendResponse) {
        // Aseguramos que solo procesamos la acción de 'codeUsed'
        if (request.action === "codeUsed" && request.code) {

            // 1. Obtener y actualizar la lista de códigos recientes en el storage
            // Usamos storage.local ya que es más rápido y la sincronización no es crítica para "recientes".
            chrome.storage.local.get('recentCodes', (data) => {
                let recent = data.recentCodes || [];
                const newCode = request.code;

                // Eliminar el código si ya existe para moverlo al principio (frescura)
                recent = recent.filter(item => item !== newCode);

                // Añadir el código al inicio
                recent.unshift(newCode);

                // Limitar a los últimos 3 códigos
                recent = recent.slice(0, 3);

                // Guardar la lista actualizada. Esto DISPARA chrome.storage.onChanged,
                // lo que el popup.js estará escuchando para la actualización instantánea.
                chrome.storage.local.set({ recentCodes: recent }, () => {
                    if (chrome.runtime.lastError) {
                        console.error("Error al guardar códigos recientes:", chrome.runtime.lastError);
                    }
                    // Opcional: Responder al script de contenido
                    sendResponse({ status: "success", newRecents: recent });
                });
            });

            // Importante: Retornar true para indicar que sendResponse será llamado asíncronamente.
            return true;
        }
    }
);

// =========================================================
// SINCRONIZACIÓN EN LA NUBE (EMPRETICS)
// =========================================================

const API_BASE = 'https://empretics.com/wp-json/xpando/v1';
// Agregamos una función helper para fetch con mejores logs
async function fetchConLogs(url, options) {
    const method = options.method || 'GET';
    let bodyPreview = '';
    if (options.body && method === 'POST') {
        const bodyParsed = JSON.parse(options.body);
        const count = bodyParsed.shortcuts ? Object.keys(bodyParsed.shortcuts).length : 0;
        bodyPreview = ` (${count} comandos)`;
    }

    console.log(`📡 Solicitando: ${url} [${method}]${bodyPreview}`);
    try {
        const resp = await fetch(url, options);
        console.log(`📩 Respuesta: ${resp.status} ${resp.statusText}`);
        return resp;
    } catch (err) {
        console.error(`❌ Error en fetch a ${url}:`, err);
        throw err;
    }
}
let isSyncing = false;
let pushTimeout;

async function getCloudCommands() {
    try {
        const response = await fetchConLogs(`${API_BASE}/commands`, {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include'
        });
        if (response.ok) {
            const data = await response.json();
            return data.shortcuts || null;
        }
    } catch (e) {
        console.error('Error obteniendo comandos de la nube:', e);
    }
    return null;
}

async function saveCloudCommands(shortcuts) {
    if (!shortcuts || typeof shortcuts !== 'object') {
        return;
    }
    try {
        const response = await fetchConLogs(`${API_BASE}/commands`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shortcuts }),
            credentials: 'include'
        });
        if (!response.ok) throw new Error(`Status ${response.status}`);
        console.log('✅ Comandos sincronizados con la nube de Empretics');
    } catch (e) {
        console.warn('⚠️ No se pudo guardar en la nube (posiblemente offline o sin sesión):', e.message);
    }
}

async function sincronizarConNube() {
    if (isSyncing) return;
    isSyncing = true;
    console.log('☁️ Iniciando sincronización con la nube...');

    try {
        // Test de conexión y autenticación previo
        const testResp = await fetchConLogs(`${API_BASE}/test`, { credentials: 'include' });
        if (testResp.ok) {
            const testData = await testResp.json();
            console.log('🔍 Estado API:', testData);
            if (!testData.logged_in) {
                console.warn('⚠️ La API informa que el usuario NO está logueado en WordPress.');
            }
        }

        const cloudCmds = await getCloudCommands();
        if (cloudCmds) {
            const localData = await chrome.storage.local.get(['shortcuts', 'hasInitialSync']);
            const localCmds = localData.shortcuts || {};
            const hasInitialSync = localData.hasInitialSync || false;
            let merged;

            if (!hasInitialSync) {
                // PRIMERA VEZ (Migración/Instalación):
                // Prioridad a la Nube. Traemos todo lo que hay allá.
                console.log('✨ Primera sincronización detectada: Importando desde la nube...');
                merged = { ...localCmds, ...cloudCmds };

                // Marcar que ya hicimos la carga inicial
                await chrome.storage.local.set({ hasInitialSync: true });
            } else {
                // SINCRONIZACIONES POSTERIORES:
                // Para evitar que códigos borrados "resuciten" desde la nube (efecto zombie),
                // adoptamos una estrategia de "Autoridad Local".
                // Asumimos que la versión local es la correcta y más reciente.
                // Esto significa que local SOBRESCRIBE a la nube en el uso diario.
                merged = localCmds;

                // Nota: Esto asegura que si borras un código localmente, desaparecerá de la nube.
            }

            // Verificar si hubo cambios reales antes de guardar
            if (JSON.stringify(merged) !== JSON.stringify(localCmds)) {
                await chrome.storage.local.set({ shortcuts: merged });
                console.log('✅ Comandos locales actualizados desde la nube');
            }

            // Actualizar nube si es necesario (incluyendo si merged es {})
            if (JSON.stringify(merged) !== JSON.stringify(cloudCmds)) {
                await saveCloudCommands(merged);
            }
        }
    } catch (error) {
        console.error('Error en proceso de sincronización:', error);
    } finally {
        isSyncing = false;
    }
}

function debouncedPushToCloud(shortcuts) {
    clearTimeout(pushTimeout);
    pushTimeout = setTimeout(() => {
        saveCloudCommands(shortcuts);
    }, 500); // Debounce reducido a 500ms para actualizaciones más ágiles
}

// Escuchar cambios en storage local para subir a la nube
chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace === 'local' && changes.shortcuts) {
        // Solo subir si no estamos en medio de una sincronización "bajada"
        // y si tenemos autenticación
        chrome.storage.local.get('wpAuthenticated', (data) => {
            if (data.wpAuthenticated && !isSyncing) {
                debouncedPushToCloud(changes.shortcuts.newValue);
            }
        });
    }
});

// Listener para forzar subida inmediata (ej: al eliminar códigos)
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'forceSyncUp') {
        clearTimeout(pushTimeout); // Cancelar cualquier debounce pendiente
        chrome.storage.local.get(['shortcuts', 'wpAuthenticated'], (data) => {
            if (data.wpAuthenticated && data.shortcuts) {
                console.log('🚀 Forzando subida inmediata a la nube...');
                saveCloudCommands(data.shortcuts);
            }
        });
    }
});
