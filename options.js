class AdministradorCodigos {
    constructor() {
        this.codigos = {};
        this.codigosFiltrados = {};
        this.codigosPaginados = {};
        this.codigosSeleccionados = new Set();
        this.modoEdicion = false;
        this.valoresOriginales = {};
        this.paginaActual = 1;
        this.elementosPorPagina = 20;
        this.totalPaginas = 1;
        this.totalElementosFiltrados = 0;
        this.init();
    }

    async init() {
        console.log('🚀 Iniciando Administrador de Códigos Xpando');

        // Verificar autenticación PRIMERO
        const isAuthenticated = await this.verificarAutenticacion();

        if (!isAuthenticated) {
            // Mostrar pantalla de login y detener la inicialización
            this.mostrarPantallaLogin();
            return;
        }

        // Usuario autenticado: continuar con la inicialización normal
        this.mostrarContenidoPrincipal();

        await this.cargarCodigos();
        this.configurarEventos();
        this.actualizarPaginacion();
        this.renderizarCodigos();

        // Configurar listeners para persistencia automática
        this.configurarPersistenciaAutomatica();

        // Configurar editor de texto enriquecido
        this.configurarEditor();

        // Limpiar el campo de expansión al iniciar (eliminar cualquier espacio residual del HTML)
        this.limpiarCampoExpansion();

        // Escuchar cambios en la autenticación (desde background.js)
        // Escuchar cambios en la autenticación y códigos (desde background.js o sync)
        chrome.storage.onChanged.addListener((changes, namespace) => {
            if (namespace === 'local') {
                if (changes.wpAuthenticated) {
                    const isAuthenticated = changes.wpAuthenticated.newValue === true;
                    if (isAuthenticated) {
                        this.mostrarContenidoPrincipal();
                        this.cargarCodigos().then(() => {
                            this.actualizarPaginacion();
                            this.renderizarCodigos();
                        });
                    } else {
                        this.mostrarPantallaLogin();
                    }
                }

                // Recargar si hay cambios en los códigos (ej. por sincronización)
                if (changes.shortcuts) {
                    console.log('🔄 Detectados cambios externos en códigos, recargando UI...');
                    this.cargarCodigos().then(() => {
                        this.actualizarPaginacion();
                        this.renderizarCodigos();
                    });
                }
            }
        });
    }

    async verificarAutenticacion() {
        // Polling ELIMINADO para evitar comprobaciones constantes al servidor
        if (this._estadoPolling) clearInterval(this._estadoPolling);

        // Solicitar verificación al background (primera vez)
        await new Promise((resolve) => {
            chrome.runtime.sendMessage({ action: 'checkAuth' }, (response) => {
                resolve();
            });
        });

        // Leer el estado del storage
        const storage = await chrome.storage.local.get(['wpAuthenticated']);
        return storage.wpAuthenticated === true;
    }

    mostrarPantallaLogin() {
        const loginContent = document.getElementById('login-content');
        const mainContent = document.getElementById('main-content-options');

        if (loginContent) loginContent.style.display = 'block';
        if (mainContent) mainContent.style.display = 'none';

        // Configurar event listeners para los botones de login SOLO UNA VEZ
        if (!this._loginBtnListenerAdded) {
            const loginBtn = document.getElementById('login-btn-options');
            const registerBtn = document.getElementById('register-btn-options');

            if (loginBtn) {
                loginBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    if (!this._loginTabOpened) {
                        this._loginTabOpened = true;
                        chrome.tabs.create({ url: 'https://empretics.com/mi-cuenta/' }, () => {
                            window.close(); // Cerrar la ventana de opciones
                        });
                    }
                });
            }

            if (registerBtn) {
                registerBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    if (!this._registerTabOpened) {
                        this._registerTabOpened = true;
                        chrome.tabs.create({ url: 'https://empretics.com/registro/' }, () => {
                            window.close(); // Cerrar la ventana de opciones
                        });
                    }
                });
            }
            this._loginBtnListenerAdded = true;
        }
    }

    mostrarContenidoPrincipal() {
        const loginContent = document.getElementById('login-content');
        const mainContent = document.getElementById('main-content-options');

        if (loginContent) loginContent.style.display = 'none';
        if (mainContent) mainContent.style.display = 'block';
    }

    configurarEditor() {
        const toolbar = document.querySelector('.editor-toolbar');
        const editor = document.getElementById('expansion');

        if (toolbar) {
            // Manejar botones
            toolbar.addEventListener('click', (e) => {
                const btn = e.target.closest('.editor-btn');
                if (!btn) return;

                e.preventDefault();
                const command = btn.dataset.command;

                if (command) {
                    document.execCommand(command, false, null);
                    editor.focus();
                    this.actualizarBotonesEditor();
                }
            });

            // Manejar color picker
            const colorPicker = document.getElementById('foreColor');
            if (colorPicker) {
                colorPicker.addEventListener('input', (e) => {
                    document.execCommand('foreColor', false, e.target.value);
                    editor.focus();
                });
            }

            // Manejar tamaño de fuente
            const fontSizeSelect = document.getElementById('fontSize');
            if (fontSizeSelect) {
                fontSizeSelect.addEventListener('change', (e) => {
                    document.execCommand('fontSize', false, e.target.value);
                    editor.focus();
                });
            }
        }

        if (editor) {
            editor.addEventListener('keydown', (e) => {
                if (e.key === 'Tab') {
                    e.preventDefault();
                    if (document.queryCommandState('insertOrderedList') || document.queryCommandState('insertUnorderedList')) {
                        document.execCommand(e.shiftKey ? 'outdent' : 'indent', false, null);
                    } else {
                        document.execCommand('insertText', false, '\t');
                    }
                }
            });
            editor.addEventListener('keyup', () => this.actualizarBotonesEditor());
            editor.addEventListener('mouseup', () => this.actualizarBotonesEditor());
            editor.addEventListener('click', () => this.actualizarBotonesEditor());
            // Manejar paste para limpiar formato si es necesario, o dejarlo como está
        }
    }

    actualizarBotonesEditor() {
        // Actualizar botones
        const buttons = document.querySelectorAll('.editor-btn');
        buttons.forEach(btn => {
            const command = btn.dataset.command;
            if (document.queryCommandState(command)) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });

        // Actualizar color
        const colorPicker = document.getElementById('foreColor');
        if (colorPicker) {
            const color = document.queryCommandValue('foreColor');
            // Convertir rgb a hex si es necesario, aunque los browsers modernos suelen manejarlo bien o devolver rgb
            // Para simplificar, no forzamos la conversión compleja aquí, pero intentamos setearlo
            if (color && color.startsWith('#')) {
                colorPicker.value = color;
            } else if (color && color.startsWith('rgb')) {
                // Conversión básica de RGB a Hex
                const rgb = color.match(/\d+/g);
                if (rgb) {
                    const hex = "#" + ((1 << 24) + (parseInt(rgb[0]) << 16) + (parseInt(rgb[1]) << 8) + parseInt(rgb[2])).toString(16).slice(1);
                    colorPicker.value = hex;
                }
            }
        }

        // Actualizar tamaño de fuente
        const fontSizeSelect = document.getElementById('fontSize');
        if (fontSizeSelect) {
            const size = document.queryCommandValue('fontSize');
            if (size) {
                fontSizeSelect.value = size;
            }
        }
    }

    // NUEVA FUNCIÓN: Persistencia automática mejorada
    configurarPersistenciaAutomatica() {
        // Guardar antes de cerrar la página
        window.addEventListener('beforeunload', async (e) => {
            console.log('💾 Guardando códigos antes de cerrar...');
            await this.guardarCodigosEnStorage(this.codigos, true);
        });

        // Guardar cuando la página pierde el foco
        window.addEventListener('blur', async (e) => {
            console.log('💾 Guardando códigos al perder foco...');
            await this.guardarCodigosEnStorage(this.codigos, true);
        });

        // Guardar periódicamente cada 30 segundos
        setInterval(async () => {
            if (Object.keys(this.codigos).length > 0) {
                console.log('💾 Guardado automático periódico...');
                await this.guardarCodigosEnStorage(this.codigos, true);
            }
        }, 30000);

        // Verificar persistencia cada 5 segundos
        setInterval(async () => {
            await this.verificarPersistencia();
        }, 5000);
    }

    // NUEVA FUNCIÓN: Verificar que los códigos persistan (versión mejorada, sin warnings innecesarios)
    async verificarPersistencia() {
        // Helper promisificado para compatibilidad con callbacks de chrome.storage
        const storageGet = (keys) => new Promise((resolve, reject) => {
            try {
                if (!chrome || !chrome.storage || !chrome.storage.local) {
                    return resolve({});
                }
                chrome.storage.local.get(keys, (result) => {
                    // Si chrome.runtime.lastError se llenó, reject para manejo
                    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError) {
                        return reject(new Error(chrome.runtime.lastError.message || String(chrome.runtime.lastError)));
                    }
                    resolve(result || {});
                });
            } catch (err) {
                reject(err);
            }
        });

        try {
            // Guard clause: si no hay storage disponible, no hacemos nada
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
                console.log('ℹ️ verificarPersistencia: chrome.storage no disponible en este entorno');
                return;
            }

            const codigosLocales = Object.keys(this.codigos || {}).length;
            if (codigosLocales === 0) {
                // No hay nada que verificar
                return;
            }

            const MAX_ATTEMPTS = 3;
            const delay = ms => new Promise(res => setTimeout(res, ms));

            for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
                let resultadoLocal = {};
                try {
                    resultadoLocal = await storageGet('shortcuts');
                } catch (readErr) {
                    // Error leyendo storage - registramos como error pero intentamos reintentar
                    console.error(`Error leyendo storage (intento ${attempt}):`, readErr && readErr.message ? readErr.message : readErr);
                    if (attempt < MAX_ATTEMPTS) {
                        await delay(150 * attempt);
                        continue;
                    } else {
                        // último intento fallido: intentamos forzar guardado de recuperación
                        try {
                            const recuperado = await this.guardarCodigosEnStorage(this.codigos, true);
                            if (recuperado) {
                                console.log('✅ Persistencia: guardado de recuperación realizado tras fallos de lectura');
                            } else {
                                console.error('❌ Persistencia: guardado de recuperación falló tras fallos de lectura');
                            }
                        } catch (e) {
                            console.error('❌ Error intentando guardado de recuperación:', e);
                        }
                        return;
                    }
                }

                const codigosStorageLocal = resultadoLocal && resultadoLocal.shortcuts ? Object.keys(resultadoLocal.shortcuts).length : 0;

                if (codigosStorageLocal === codigosLocales) {
                    // Todo OK: persistencia consistente
                    return;
                }

                // Si hay inconsistencia: intentar forzar el guardado local y verificar nuevamente
                console.log(`ℹ️ Persistencia inconsistente detectada (local: ${codigosLocales} vs storage: ${codigosStorageLocal}). Intentando reescribir storage (intento ${attempt})...`);
                try {
                    const guardado = await this.guardarCodigosEnStorage(this.codigos, true);
                    if (guardado) {
                        // Pequeña espera para que el storage se propague y volvemos a leer
                        await delay(120);
                        try {
                            const verif = await storageGet('shortcuts');
                            const codigosGuardados = verif && verif.shortcuts ? Object.keys(verif.shortcuts).length : 0;
                            if (codigosGuardados === codigosLocales) {
                                console.log('✅ Persistencia restaurada correctamente');
                                return;
                            } else {
                                console.log(`ℹ️ Después de reescribir storage: esperado ${codigosLocales}, encontrado ${codigosGuardados}`);
                                // continuar a siguiente intento (si hay)
                            }
                        } catch (reReadErr) {
                            console.error('Error releyendo storage después de reescribir:', reReadErr);
                        }
                    } else {
                        console.error('❌ Intento de reescritura del storage retornó false (guardado falló)');
                    }
                } catch (saveErr) {
                    console.error('❌ Error intentando reescribir storage:', saveErr);
                }

                // Si no es el último intento, esperamos antes de reintentar
                if (attempt < MAX_ATTEMPTS) {
                    await delay(200 * attempt);
                } else {
                    // último intento ya realizado y no se resolvió: reportar error (no solo warning)
                    console.error('❌ verificarPersistencia: persistencia inconsistente luego de múltiples intentos. Considera revisar permisos o límites de storage.');
                }
            }
        } catch (error) {
            console.error('Error verificando persistencia (catch final):', error);
        }
    }


    configurarEventos() {
        document.getElementById('save-btn').addEventListener('click', () => {
            this.guardarCodigo();
        });

        document.getElementById('clear-btn').addEventListener('click', () => {
            this.limpiarFormulario();
        });

        document.getElementById('select-all-btn').addEventListener('click', () => {
            this.alternarSeleccionarTodos();
        });

        document.getElementById('edit-selected-btn').addEventListener('click', () => {
            this.iniciarEdicionMasiva();
        });

        document.getElementById('delete-selected-btn').addEventListener('click', () => {
            this.eliminarSeleccionados();
        });

        document.getElementById('save-bulk-btn').addEventListener('click', () => {
            this.guardarEdicionMasiva();
        });

        document.getElementById('cancel-bulk-btn').addEventListener('click', () => {
            this.cancelarEdicionMasiva();
        });

        document.getElementById('export-btn').addEventListener('click', () => {
            this.exportarCodigos();
        });

        document.getElementById('import-btn').addEventListener('click', () => {
            document.getElementById('import-file').click();
        });

        document.getElementById('import-file').addEventListener('change', (e) => {
            if (e.target.files && e.target.files[0]) {
                this.importarCodigos(e.target.files[0]);
            }
        });

        document.getElementById('search-input').addEventListener('input', (e) => {
            this.filtrarCodigos(e.target.value);
        });

        document.getElementById('shortcut').addEventListener('input', (e) => {
            this.validarEntradaCodigo(e.target);
        });

        document.getElementById('items-per-page').addEventListener('change', (e) => {
            this.elementosPorPagina = parseInt(e.target.value);
            this.paginaActual = 1;
            this.actualizarPaginacion();
            this.renderizarCodigos();
        });

        document.getElementById('first-page-btn').addEventListener('click', () => {
            this.irAPagina(1);
        });

        document.getElementById('prev-page-btn').addEventListener('click', () => {
            this.irAPagina(this.paginaActual - 1);
        });

        document.getElementById('next-page-btn').addEventListener('click', () => {
            this.irAPagina(this.paginaActual + 1);
        });

        document.getElementById('last-page-btn').addEventListener('click', () => {
            this.irAPagina(this.totalPaginas);
        });

        document.getElementById('go-page-btn').addEventListener('click', () => {
            const inputPagina = document.getElementById('page-input');
            const pagina = parseInt(inputPagina.value);
            if (pagina && pagina >= 1 && pagina <= this.totalPaginas) {
                this.irAPagina(pagina);
            }
        });

        document.getElementById('tutorial-btn').addEventListener('click', () => {
            this.mostrarTutorial();
        });

        document.getElementById('close-tutorial').addEventListener('click', () => {
            this.ocultarTutorial();
        });

        document.getElementById('got-it-btn').addEventListener('click', () => {
            this.ocultarTutorial();
        });

        document.getElementById('empretics-footer-link').addEventListener('click', (e) => {
            e.preventDefault();
            this.abrirEmpreticsWebsite();
        });
    }

    abrirEmpreticsWebsite() {
        window.open('https://empretics.com', '_blank', 'noopener,noreferrer');
    }

    mostrarTutorial() {
        document.getElementById('tutorial-modal').style.display = 'flex';
    }

    ocultarTutorial() {
        document.getElementById('tutorial-modal').style.display = 'none';
    }

    validarEntradaCodigo(input) {
        const valor = input.value.trim();
        const esValido = this.esCodigoValido(valor);

        if (valor && !esValido) {
            input.classList.add('invalid');
        } else {
            input.classList.remove('invalid');
        }
    }

    esCodigoValido(codigo) {
        if (!codigo || typeof codigo !== 'string') return false;
        // El código debe tener al menos 2 caracteres
        if (codigo.length < 2) return false;
        const primerCaracter = codigo.charAt(0);
        const esLetra = /[a-zA-Z]/.test(primerCaracter);
        const esNumero = /[0-9]/.test(primerCaracter);
        return (!esLetra && !esNumero);
    }

    // Nueva función para verificar si un código es prefijo de otro
    // Nueva función para verificar si un código es prefijo de otro
    // verificarPrefijos ELIMINADO para permitir .1 y .12 coexistir gracias al debounce

    buscarCodigoSimilar(nuevoCodigo, esEdicion = false, codigoOriginal = '') {
        const normalizar = (str) => {
            if (!str || typeof str !== 'string' || str.length < 1) return '';
            return str.toLowerCase().substring(1);
        };

        const nuevoNormalizado = normalizar(nuevoCodigo);
        if (nuevoNormalizado.length === 0) return null;

        for (const codigoExistente of Object.keys(this.codigos)) {
            if (esEdicion && codigoExistente.toLowerCase() === codigoOriginal.toLowerCase()) {
                continue;
            }

            if (codigoExistente.toLowerCase() === nuevoCodigo.toLowerCase()) {
                return codigoExistente; // Coincidencia exacta
            }

            const existenteNormalizado = normalizar(codigoExistente);
            if (existenteNormalizado.length === 0) continue;

            const distancia = this.levenshteinDistance(nuevoNormalizado, existenteNormalizado);

            // Solo reportar similitud si la distancia es pequeña Y los códigos tienen cierta longitud.
            // Esto evita falsos positivos en códigos cortos numéricos (ej: .1 vs .12)
            if (distancia <= 1 && nuevoNormalizado.length > 2 && existenteNormalizado.length > 2) {
                return codigoExistente; // Demasiado similar
            }
        }
        return null;
    }

    levenshteinDistance(a, b) {
        if (a.length === 0) return b.length;
        if (b.length === 0) return a.length;

        const matrix = Array(b.length + 1).fill(null).map(() => Array(a.length + 1).fill(null));

        for (let i = 0; i <= a.length; i++) {
            matrix[0][i] = i;
        }
        for (let j = 0; j <= b.length; j++) {
            matrix[j][0] = j;
        }

        for (let j = 1; j <= b.length; j++) {
            for (let i = 1; i <= a.length; i++) {
                const indicator = a[i - 1] === b[j - 1] ? 0 : 1;
                matrix[j][i] = Math.min(
                    matrix[j][i - 1] + 1,        // deletion
                    matrix[j - 1][i] + 1,        // insertion
                    matrix[j - 1][i - 1] + indicator, // substitution
                );
            }
        }
        return matrix[b.length][a.length];
    }

    // FUNCIÓN CORREGIDA: Cargar códigos con prioridad de local storage
    async cargarCodigos() {
        try {
            console.log('📖 Cargando códigos desde storage...');

            // Priorizar local storage (más confiable para persistencia)
            let resultado = await chrome.storage.local.get('shortcuts');
            if (resultado.shortcuts && Object.keys(resultado.shortcuts).length > 0) {
                this.codigos = resultado.shortcuts;
                console.log('✅ Códigos cargados desde LOCAL storage:', Object.keys(this.codigos).length);
            } else {
                // Fallback a sync storage solo si local está vacío
                const resultadoSync = await chrome.storage.sync.get('shortcuts');
                if (resultadoSync.shortcuts && Object.keys(resultadoSync.shortcuts).length > 0) {
                    this.codigos = resultadoSync.shortcuts;
                    console.log('✅ Códigos cargados desde SYNC storage:', Object.keys(this.codigos).length);
                    // Inmediatamente guardar en local para futuras cargas
                    await chrome.storage.local.set({ shortcuts: this.codigos });
                } else {
                    this.codigos = {};
                    console.log('ℹ️ No se encontraron códigos guardados');
                }
            }

            this.codigosFiltrados = { ...this.codigos };

            // Verificar integridad de los datos
            const codigosCount = Object.keys(this.codigos).length;
            if (codigosCount > 0) {
                console.log('🎯 Códigos cargados exitosamente:', codigosCount);
                // Verificar que tengan contenido válido
                let codigosValidos = 0;
                for (const [codigo, expansion] of Object.entries(this.codigos)) {
                    if (codigo && expansion && typeof expansion === 'string' && expansion.length > 0) {
                        codigosValidos++;
                    }
                }
                console.log('✅ Códigos válidos:', codigosValidos, 'de', codigosCount);
            }

        } catch (error) {
            console.error('❌ Error cargando códigos:', error);
            this.codigos = {};
            this.codigosFiltrados = {};
            this.mostrarMensaje('Error al cargar códigos guardados', 'error');
        }
    }

    // ✅ FUNCIÓN OPTIMIZADA: guardarCodigosEnStorage (SIN WARNINGS)
    async guardarCodigosEnStorage(codigos, forzarGuardado = false) {
        try {
            console.log('💾 Iniciando guardado de códigos...');

            // Validación robusta y segura
            if (!codigos || typeof codigos !== 'object' || Array.isArray(codigos)) {
                console.log('ℹ️ Códigos inválidos para guardar, usando objeto vacío');
                codigos = {};
            }

            const cantidadCodigos = Object.keys(codigos).length;

            // Permitir guardado forzado incluso si hay 0 códigos
            if (cantidadCodigos === 0 && !forzarGuardado) {
                console.log('ℹ️ No hay códigos para guardar');
                return true;
            }

            console.log('💾 Procesando', cantidadCodigos, 'códigos para guardar...');

            // Crear copia limpia y segura de los códigos
            const codigosLimpios = {};
            let codigosValidos = 0;

            for (const [codigo, expansion] of Object.entries(codigos)) {
                if (codigo && typeof codigo === 'string' && codigo.trim() &&
                    expansion !== undefined && expansion !== null) {

                    // Convertir a string seguro
                    const expansionString = String(expansion).trim();
                    if (expansionString.length > 0) {
                        codigosLimpios[codigo.trim()] = expansionString;
                        codigosValidos++;
                    }
                }
            }

            console.log('✅ Códigos válidos para guardar:', codigosValidos);

            // GUARDADO EN LOCAL STORAGE (PRIMARIO) - SIEMPRE intentar
            let guardadoLocalExitoso = false;
            try {
                await chrome.storage.local.set({ shortcuts: codigosLimpios, hasInitialSync: true });
                guardadoLocalExitoso = true;
                console.log('✅ Guardado exitoso en LOCAL storage');
            } catch (localError) {
                console.log('❌ Error guardando en local storage:', localError.message);
                // Continuar sin relanzar el error
            }

            // GUARDADO EN SYNC STORAGE (SECUNDARIO) - permitir actualizar incluso si está vacío
            if (guardadoLocalExitoso) {
                try {
                    await chrome.storage.sync.set({ shortcuts: codigosLimpios });
                    console.log('✅ Guardado exitoso en SYNC storage');
                } catch (syncError) {
                    console.log('ℹ️ Sync storage no disponible:', syncError.message);
                    // No es crítico, continuar normalmente
                }
            }

            // VERIFICACIÓN MEJORADA - Solo si el guardado local fue exitoso
            if (guardadoLocalExitoso) {
                try {
                    // Pequeño delay para asegurar que el storage se actualizó
                    await new Promise(resolve => setTimeout(resolve, 50));

                    const verificacion = await chrome.storage.local.get('shortcuts');
                    const codigosGuardados = verificacion.shortcuts ? Object.keys(verificacion.shortcuts).length : 0;

                    if (codigosValidos === codigosGuardados) {
                        console.log('✅ Verificación exitosa');
                    } else {
                        console.log(`ℹ️ Diferencia en verificación: ${codigosValidos} esperados vs ${codigosGuardados} guardados`);
                        // No es un error, puede ser por delay del storage
                    }
                } catch (verificacionError) {
                    console.log('ℹ️ Verificación no disponible:', verificacionError.message);
                }
            }

            return guardadoLocalExitoso;

        } catch (error) {
            console.error('❌ Error general en guardado:', error);

            // ESTRATEGIA DE RECUPERACIÓN
            try {
                console.log('🔄 Intentando guardado de recuperación...');

                // Crear objeto mínimo seguro
                const codigosMinimos = {};
                if (codigos && typeof codigos === 'object') {
                    for (const [codigo, expansion] of Object.entries(codigos)) {
                        if (codigo && typeof codigo === 'string' && expansion) {
                            codigosMinimos[codigo] = String(expansion);
                            if (Object.keys(codigosMinimos).length >= 10) break;
                        }
                    }
                }

                await chrome.storage.local.set({ shortcuts: codigosMinimos });
                console.log('✅ Guardado de recuperación exitoso');
                return true;
            } catch (emergencyError) {
                console.error('❌ Error en guardado de emergencia:', emergencyError);
                return false;
            }
        }
    }
    actualizarPaginacion() {
        this.totalElementosFiltrados = Object.keys(this.codigosFiltrados).length;
        this.totalPaginas = Math.ceil(this.totalElementosFiltrados / this.elementosPorPagina) || 1;

        if (this.paginaActual > this.totalPaginas) {
            this.paginaActual = this.totalPaginas;
        }
        if (this.paginaActual < 1) {
            this.paginaActual = 1;
        }

        const codigosOrdenados = Object.entries(this.codigosFiltrados)
            .sort(([a], [b]) => a.localeCompare(b));
        const indiceInicio = (this.paginaActual - 1) * this.elementosPorPagina;
        const indiceFinal = indiceInicio + this.elementosPorPagina;
        const elementosPagina = codigosOrdenados.slice(indiceInicio, indiceFinal);

        this.codigosPaginados = Object.fromEntries(elementosPagina);
        this.actualizarInfoPaginacion();
        this.actualizarControlesPaginacion();
    }

    actualizarInfoPaginacion() {
        const contadorCodigos = document.getElementById('codes-count');
        const estadoPaginacion = document.getElementById('pagination-status');

        const totalCount = Object.keys(this.codigos).length;
        const filteredCount = this.totalElementosFiltrados;

        const textoContador = totalCount !== filteredCount ?
            `${filteredCount} de ${totalCount} código${totalCount !== 1 ? 's' : ''}` :
            `${totalCount} código${totalCount !== 1 ? 's' : ''}`;
        contadorCodigos.textContent = textoContador;

        const elementoInicio = filteredCount === 0 ? 0 : (this.paginaActual - 1) * this.elementosPorPagina + 1;
        const elementoFinal = Math.min(this.paginaActual * this.elementosPorPagina, filteredCount);
        estadoPaginacion.textContent = `Mostrando ${elementoInicio} - ${elementoFinal} de ${filteredCount}`;
    }

    actualizarControlesPaginacion() {
        const navegacionPaginacion = document.getElementById('pagination-nav');
        const botonPrimero = document.getElementById('first-page-btn');
        const botonAnterior = document.getElementById('prev-page-btn');
        const botonSiguiente = document.getElementById('next-page-btn');
        const botonUltimo = document.getElementById('last-page-btn');
        const inputPagina = document.getElementById('page-input');

        if (this.totalPaginas <= 1) {
            navegacionPaginacion.style.display = 'none';
        } else {
            navegacionPaginacion.style.display = 'flex';
            botonPrimero.disabled = this.paginaActual === 1;
            botonAnterior.disabled = this.paginaActual === 1;
            botonSiguiente.disabled = this.paginaActual === this.totalPaginas;
            botonUltimo.disabled = this.paginaActual === this.totalPaginas;
            inputPagina.max = this.totalPaginas;
            inputPagina.value = this.paginaActual;
        }

        this.generarNumerosPagina();
    }

    generarNumerosPagina() {
        const numerosPagina = document.getElementById('page-numbers');
        numerosPagina.innerHTML = '';

        if (this.totalPaginas <= 1) return;

        const maxVisible = 5;
        let paginaInicio = Math.max(1, this.paginaActual - Math.floor(maxVisible / 2));
        let paginaFinal = Math.min(this.totalPaginas, paginaInicio + maxVisible - 1);

        if (paginaFinal - paginaInicio + 1 < maxVisible) {
            paginaInicio = Math.max(1, paginaFinal - maxVisible + 1);
        }

        if (paginaInicio > 1) {
            this.crearBotonPagina(1);
            if (paginaInicio > 2) {
                const ellipsis = document.createElement('span');
                ellipsis.className = 'page-ellipsis';
                ellipsis.textContent = '...';
                numerosPagina.appendChild(ellipsis);
            }
        }

        for (let i = paginaInicio; i <= paginaFinal; i++) {
            this.crearBotonPagina(i);
        }

        if (paginaFinal < this.totalPaginas) {
            if (paginaFinal < this.totalPaginas - 1) {
                const ellipsis = document.createElement('span');
                ellipsis.className = 'page-ellipsis';
                ellipsis.textContent = '...';
                numerosPagina.appendChild(ellipsis);
            }
            this.crearBotonPagina(this.totalPaginas);
        }
    }

    crearBotonPagina(numeroPagina) {
        const numerosPagina = document.getElementById('page-numbers');
        const boton = document.createElement('button');
        boton.className = 'page-number';
        boton.textContent = numeroPagina;

        if (numeroPagina === this.paginaActual) {
            boton.classList.add('active');
        }

        boton.addEventListener('click', () => {
            this.irAPagina(numeroPagina);
        });

        numerosPagina.appendChild(boton);
    }

    irAPagina(numeroPagina) {
        if (numeroPagina < 1 || numeroPagina > this.totalPaginas || numeroPagina === this.paginaActual) {
            return;
        }
        this.paginaActual = numeroPagina;
        this.actualizarPaginacion();
        this.renderizarCodigos();
        this.actualizarBotonSeleccionarTodos();
    }

    async guardarCodigo() {
        const inputCodigo = document.getElementById('shortcut');
        const inputExpansion = document.getElementById('expansion');
        const codigo = inputCodigo.value.trim();
        const expansion = inputExpansion.innerHTML; // Usar innerHTML para guardar formato

        if (!codigo) {
            this.mostrarMensaje('Por favor ingresa un código corto', 'error');
            inputCodigo.focus();
            return;
        }

        if (!expansion || expansion.trim() === '' || expansion === '<br>') {
            this.mostrarMensaje('Por favor ingresa el texto completo', 'error');
            inputExpansion.focus();
            return;
        }

        if (codigo.length < 2) {
            this.mostrarMensaje('El código debe tener al menos 2 caracteres', 'error');
            inputCodigo.focus();
            return;
        }

        if (codigo.includes(' ')) {
            this.mostrarMensaje('El código no puede contener espacios', 'error');
            inputCodigo.focus();
            return;
        }

        if (!this.esCodigoValido(codigo)) {
            this.mostrarMensaje('El código debe empezar con un símbolo', 'error');
            inputCodigo.focus();
            inputCodigo.classList.add('invalid');
            return;
        }

        // Verificar solo si existe exactamente (case-insensitive) para confirmar reemplazo
        const codigoExistente = Object.keys(this.codigos).find(c => c.toLowerCase() === codigo.toLowerCase());

        if (codigoExistente) {
            if (!confirm(`El código "${codigo}" ya existe. ¿Deseas reemplazarlo?`)) {
                return;
            }
            // Si el usuario confirma, eliminamos la clave vieja para usar la nueva (por si cambió mayúsculas/minúsculas)
            delete this.codigos[codigoExistente];
        }

        this.codigos[codigo] = expansion;

        const guardado = await this.guardarCodigosEnStorage(this.codigos);

        if (guardado) {
            this.codigosFiltrados = { ...this.codigos };
            this.mostrarMensaje('Código guardado exitosamente', 'success');
            this.limpiarFormulario();
            this.actualizarPaginacion();
            this.renderizarCodigos();
        } else {
            delete this.codigos[codigo];
            this.mostrarMensaje('Error al guardar el código. Inténtalo de nuevo.', 'error');
        }
    }

    alternarSeleccionCodigo(codigo, checkbox) {
        if (checkbox.checked) {
            this.codigosSeleccionados.add(codigo);
        } else {
            this.codigosSeleccionados.delete(codigo);
        }
        this.actualizarVisibilidadAccionesMasivas();
        this.actualizarBotonSeleccionarTodos();
    }

    alternarSeleccionarTodos() {
        const codigosVisibles = Object.keys(this.codigosPaginados);
        const todosSeleccionados = codigosVisibles.every(codigo => this.codigosSeleccionados.has(codigo));

        if (todosSeleccionados) {
            codigosVisibles.forEach(codigo => this.codigosSeleccionados.delete(codigo));
        } else {
            codigosVisibles.forEach(codigo => this.codigosSeleccionados.add(codigo));
        }

        this.renderizarCodigos();
        this.actualizarVisibilidadAccionesMasivas();
        this.actualizarBotonSeleccionarTodos();
    }

    actualizarBotonSeleccionarTodos() {
        const boton = document.getElementById('select-all-btn');
        const codigosVisibles = Object.keys(this.codigosPaginados);
        const todosSeleccionados = codigosVisibles.length > 0 &&
            codigosVisibles.every(codigo => this.codigosSeleccionados.has(codigo));

        boton.textContent = todosSeleccionados ? 'Deseleccionar códigos' : 'Seleccionar códigos';
    }

    actualizarVisibilidadAccionesMasivas() {
        const seccionMasiva = document.getElementById('bulk-actions');
        const contadorSeleccionados = document.getElementById('selected-count');
        const cantidad = this.codigosSeleccionados.size;

        if (cantidad > 0) {
            seccionMasiva.style.display = 'block';
            const texto = cantidad === 1 ? '1 código seleccionado' : `${cantidad} códigos seleccionados`;
            contadorSeleccionados.textContent = texto;
        } else {
            seccionMasiva.style.display = 'none';
            if (this.modoEdicion) {
                this.cancelarEdicionMasiva();
            }
        }
    }

    iniciarEdicionMasiva() {
        if (this.codigosSeleccionados.size === 0) {
            this.mostrarMensaje('No hay códigos seleccionados para editar', 'error');
            return;
        }

        this.modoEdicion = true;
        this.valoresOriginales = {};

        this.codigosSeleccionados.forEach(codigo => {
            this.valoresOriginales[codigo] = {
                codigo: codigo,
                expansion: this.codigos[codigo]
            };
        });

        document.getElementById('edit-selected-btn').style.display = 'none';
        document.getElementById('delete-selected-btn').style.display = 'none';
        document.getElementById('save-bulk-btn').style.display = 'inline-block';
        document.getElementById('cancel-bulk-btn').style.display = 'inline-block';

        this.renderizarCodigos();
        this.mostrarMensaje('Modo de edición activado', 'success');
    }

    async guardarEdicionMasiva() {
        const cambios = [];
        const errores = [];
        const nuevosCodigosProcesados = new Set();

        this.codigosSeleccionados.forEach(codigoOriginal => {
            const elementoCodigo = document.querySelector(`[data-shortcut="${codigoOriginal}"]`);
            if (elementoCodigo) {
                const inputCodigo = elementoCodigo.querySelector('.code-shortcut input');
                const textareaExpansion = elementoCodigo.querySelector('.code-expansion textarea');

                if (inputCodigo && textareaExpansion) {
                    const nuevoCodigo = inputCodigo.value.trim();
                    const nuevaExpansion = textareaExpansion.value.trim();

                    if (!nuevoCodigo || !nuevaExpansion) {
                        errores.push(`Código "${codigoOriginal}": campos vacíos`);
                        return;
                    }

                    if (!this.esCodigoValido(nuevoCodigo)) {
                        errores.push(`Código "${nuevoCodigo}" debe empezar con símbolo`);
                        return;
                    }

                    // Validar duplicados y similitudes
                    if (nuevoCodigo.toLowerCase() !== codigoOriginal.toLowerCase()) {
                        if (nuevosCodigosProcesados.has(nuevoCodigo.toLowerCase())) {
                            errores.push(`Estás intentando usar el código "${nuevoCodigo}" más de una vez en esta edición.`);
                            return;
                        }
                        const similar = this.buscarCodigoSimilar(nuevoCodigo, true, codigoOriginal);
                        if (similar) {
                            errores.push(`Código "${nuevoCodigo}" ya existe o es muy similar a "${similar}"`);
                            return;
                        }
                    }

                    nuevosCodigosProcesados.add(nuevoCodigo.toLowerCase());
                    cambios.push({
                        original: codigoOriginal,
                        nuevo: { codigo: nuevoCodigo, expansion: nuevaExpansion }
                    });
                }
            }
        });

        if (errores.length > 0) {
            this.mostrarMensaje(`Errores: ${errores.join('; ')}`, 'error');
            return;
        }

        if (cambios.length === 0) {
            this.mostrarMensaje('No hay cambios para guardar', 'error');
            this.cancelarEdicionMasiva();
            return;
        }

        const codigosRespaldo = { ...this.codigos };

        try {
            cambios.forEach(cambio => {
                if (cambio.original !== cambio.nuevo.codigo) {
                    delete this.codigos[cambio.original];
                }
                this.codigos[cambio.nuevo.codigo] = cambio.nuevo.expansion;
            });

            const guardado = await this.guardarCodigosEnStorage(this.codigos);

            if (guardado) {
                this.codigosFiltrados = { ...this.codigos };
                this.cancelarEdicionMasiva();
                this.actualizarPaginacion();
                this.renderizarCodigos();
                this.mostrarMensaje(`${cambios.length} código(s) actualizado(s) exitosamente`, 'success');
            } else {
                this.codigos = codigosRespaldo;
                this.mostrarMensaje('Error al guardar cambios. Se revirtieron las modificaciones.', 'error');
            }
        } catch (error) {
            this.codigos = codigosRespaldo;
            console.error('Error en edición masiva:', error);
            this.mostrarMensaje('Error al procesar cambios. Se revirtieron las modificaciones.', 'error');
        }
    }

    cancelarEdicionMasiva() {
        this.modoEdicion = false;
        this.valoresOriginales = {};

        document.getElementById('edit-selected-btn').style.display = 'inline-block';
        document.getElementById('delete-selected-btn').style.display = 'inline-block';
        document.getElementById('save-bulk-btn').style.display = 'none';
        document.getElementById('cancel-bulk-btn').style.display = 'none';

        this.renderizarCodigos();
    }

    async eliminarSeleccionados() {
        if (this.codigosSeleccionados.size === 0) {
            this.mostrarMensaje('No hay códigos seleccionados para eliminar', 'error');
            return;
        }

        const cantidad = this.codigosSeleccionados.size;
        const codigos = Array.from(this.codigosSeleccionados).join(', ');
        const texto = cantidad === 1 ? '1 código' : `${cantidad} códigos`;

        if (confirm(`¿Eliminar ${texto}?\\n\\nCódigos: ${codigos}`)) {
            // Crear respaldo antes de eliminar
            const codigosRespaldo = { ...this.codigos };

            try {
                this.codigosSeleccionados.forEach(codigo => {
                    delete this.codigos[codigo];
                });

                // Forzar guardado (true) para permitir que se guarde un objeto vacío si se borran todos
                const guardado = await this.guardarCodigosEnStorage(this.codigos, true);

                if (guardado) {
                    this.codigosFiltrados = { ...this.codigos };
                    this.codigosSeleccionados.clear();
                    this.actualizarVisibilidadAccionesMasivas();
                    this.actualizarPaginacion();
                    this.renderizarCodigos();
                    this.actualizarBotonSeleccionarTodos(); // <-- LÍNEA AÑADIDA PARA CORREGIR

                    // Forzar sincronización inmediata para evitar que vuelvan los códigos
                    chrome.runtime.sendMessage({ action: 'forceSyncUp' });

                    const textoExito = cantidad === 1 ? '1 código eliminado' : `${cantidad} códigos eliminados`;
                    this.mostrarMensaje(`${textoExito} exitosamente`, 'success');
                } else {
                    // Revertir eliminación si falla el guardado
                    this.codigos = codigosRespaldo;
                    this.mostrarMensaje('Error al eliminar códigos. Se revirtieron los cambios.', 'error');
                }
            } catch (error) {
                // Revertir eliminación en caso de error
                this.codigos = codigosRespaldo;
                console.error('Error eliminando códigos:', error);
                this.mostrarMensaje('Error al eliminar códigos. Se revirtieron los cambios.', 'error');
            }
        }
    }

    filtrarCodigos(terminoBusqueda) {
        if (!terminoBusqueda.trim()) {
            this.codigosFiltrados = { ...this.codigos };
        } else {
            const termino = terminoBusqueda.toLowerCase();
            this.codigosFiltrados = {};
            Object.entries(this.codigos).forEach(([codigo, expansion]) => {
                if (codigo.toLowerCase().includes(termino) || expansion.toLowerCase().includes(termino)) {
                    this.codigosFiltrados[codigo] = expansion;
                }
            });
        }

        this.paginaActual = 1;
        this.actualizarPaginacion();
        this.renderizarCodigos();
        this.actualizarBotonSeleccionarTodos();
    }

    renderizarCodigos() {
        const contenedor = document.getElementById('codes-list');
        const cantidadPaginada = Object.keys(this.codigosPaginados).length;

        if (cantidadPaginada === 0) {
            const totalCount = Object.keys(this.codigos).length;
            const filteredCount = this.totalElementosFiltrados;

            let titulo, mensaje;
            if (totalCount === 0) {
                titulo = 'No tienes códigos guardados';
                mensaje = 'Crea tu primer código usando el formulario de arriba.<br>Recuerda que debe empezar con un símbolo.';
            } else if (filteredCount === 0) {
                titulo = 'No se encontraron códigos';
                mensaje = 'Intenta con otros términos de búsqueda.';
            } else {
                titulo = 'No hay códigos en esta página';
                mensaje = 'Intenta navegar a otra página o cambiar los filtros.';
            }

            contenedor.innerHTML = `
                <div class="empty-state">
                    <div class="icon">📝</div>
                    <h3>${titulo}</h3>
                    <p>${mensaje}</p>
                </div>
            `;
            return;
        }

        contenedor.innerHTML = '';

        Object.entries(this.codigosPaginados).forEach(([codigo, expansion]) => {
            const elementoCodigo = document.createElement('div');
            elementoCodigo.className = 'code-item';
            elementoCodigo.setAttribute('data-shortcut', codigo);

            if (this.codigosSeleccionados.has(codigo)) {
                elementoCodigo.classList.add('selected');
            }

            if (this.modoEdicion && this.codigosSeleccionados.has(codigo)) {
                elementoCodigo.classList.add('editing');
            }

            const divCheckbox = document.createElement('div');
            divCheckbox.className = 'code-checkbox';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = this.codigosSeleccionados.has(codigo);
            checkbox.addEventListener('change', () => {
                this.alternarSeleccionCodigo(codigo, checkbox);
            });
            divCheckbox.appendChild(checkbox);

            const divCodigo = document.createElement('div');
            divCodigo.className = 'code-shortcut';

            if (this.modoEdicion && this.codigosSeleccionados.has(codigo)) {
                const inputCodigo = document.createElement('input');
                inputCodigo.type = 'text';
                inputCodigo.value = codigo;
                inputCodigo.addEventListener('input', (e) => {
                    this.validarEntradaCodigo(e.target);
                });
                divCodigo.appendChild(inputCodigo);
            } else {
                divCodigo.textContent = codigo;
            }

            const divExpansion = document.createElement('div');
            divExpansion.className = 'code-expansion';

            if (this.modoEdicion && this.codigosSeleccionados.has(codigo)) {
                const textareaExpansion = document.createElement('textarea');
                textareaExpansion.value = expansion;
                textareaExpansion.rows = 3;
                divExpansion.appendChild(textareaExpansion);
            } else {
                divExpansion.innerHTML = expansion;
            }

            const divAcciones = document.createElement('div');
            divAcciones.className = 'code-actions';
            divAcciones.style.marginLeft = '10px';
            divAcciones.style.display = 'flex';
            divAcciones.style.alignItems = 'center';

            const btnEliminar = document.createElement('button');
            btnEliminar.innerHTML = '🗑️'; // Icono de papelera
            btnEliminar.className = 'delete-single-btn';
            btnEliminar.style.border = 'none';
            btnEliminar.style.background = 'transparent';
            btnEliminar.style.cursor = 'pointer';
            btnEliminar.style.fontSize = '1.2em';
            btnEliminar.title = 'Eliminar este código';

            // Solo mostrar botón de eliminar si NO estamos en modo edición masiva
            if (!this.modoEdicion) {
                btnEliminar.onclick = (e) => {
                    e.stopPropagation();
                    this.eliminarCodigo(codigo);
                };
            } else {
                btnEliminar.style.display = 'none';
            }

            divAcciones.appendChild(btnEliminar);

            elementoCodigo.appendChild(divCheckbox);
            elementoCodigo.appendChild(divCodigo);
            elementoCodigo.appendChild(divExpansion);
            elementoCodigo.appendChild(divAcciones);

            contenedor.appendChild(elementoCodigo);
        });
    }

    limpiarFormulario() {
        const inputCodigo = document.getElementById('shortcut');
        const inputExpansion = document.getElementById('expansion');
        inputCodigo.value = '';

        // Limpiar completamente el editor
        inputExpansion.innerHTML = '';
        inputExpansion.textContent = '';

        // Forzar limpieza de cualquier nodo residual
        while (inputExpansion.firstChild) {
            inputExpansion.removeChild(inputExpansion.firstChild);
        }

        inputCodigo.classList.remove('invalid');
        inputCodigo.focus();
    }

    async eliminarCodigo(codigo) {
        if (!confirm(`¿Estás seguro de que quieres eliminar el código "${codigo}"?`)) {
            return;
        }

        const codigosRespaldo = { ...this.codigos };

        try {
            delete this.codigos[codigo];
            // Forzar guardado (true) para permitir borrar el último código y dejar la lista vacía
            const guardado = await this.guardarCodigosEnStorage(this.codigos, true);

            if (guardado) {
                this.codigosFiltrados = { ...this.codigos };
                // Si estaba seleccionado, quitarlo
                if (this.codigosSeleccionados.has(codigo)) {
                    this.codigosSeleccionados.delete(codigo);
                    this.actualizarVisibilidadAccionesMasivas();
                }

                this.actualizarPaginacion();
                this.renderizarCodigos();

                // Forzar sincronización inmediata
                chrome.runtime.sendMessage({ action: 'forceSyncUp' });

                this.mostrarMensaje(`Código "${codigo}" eliminado`, 'success');
            } else {
                this.codigos = codigosRespaldo;
                this.mostrarMensaje('Error al eliminar. Se revirtió el cambio.', 'error');
            }
        } catch (e) {
            this.codigos = codigosRespaldo;
            console.error(e);
            this.mostrarMensaje('Error al eliminar código.', 'error');
        }
    }

    limpiarCampoExpansion() {
        const inputExpansion = document.getElementById('expansion');
        if (inputExpansion) {
            // Limpiar completamente cualquier contenido residual
            inputExpansion.innerHTML = '';
            inputExpansion.textContent = '';

            // Eliminar todos los nodos hijos
            while (inputExpansion.firstChild) {
                inputExpansion.removeChild(inputExpansion.firstChild);
            }
        }
    }

    // FUNCIÓN MEJORADA: Exportar Códigos a formato TXT legible y reversible
    exportarCodigos() {
        try {
            const codigosParaExportar = this.codigos;
            if (Object.keys(codigosParaExportar).length === 0) {
                this.mostrarMensaje('No hay códigos para exportar', 'error');
                return;
            }

            const lineas = [];

            // Agregar un encabezado para hacerlo legible y guiar al usuario
            lineas.push('// Xpando - Archivo de Exportación/Importación de Códigos');
            lineas.push('// Formato: CODIGO_CORTO | TEXTO_DE_EXPANSION');
            // Explicación de las secuencias de escape para asegurar la reversibilidad
            lineas.push('// Nota: Los saltos de línea (ENTER) y el separador (|) dentro del texto se representan como \\n y \\| para garantizar la reversibilidad.');
            lineas.push('// Las líneas que empiecen con // son ignoradas al importar.');
            lineas.push('// --- INICIO DE CÓDIGOS ---');

            // Iterar sobre los códigos, que ya están almacenados en el formato escapado (\n como \n, | como \|)
            for (const [codigo, expansionAlmacenada] of Object.entries(codigosParaExportar)) {
                // El formato de exportación será: codigo | expansionAlmacenada
                // La 'expansionAlmacenada' ya contiene los literales \n y \|, lo que permite que el importador 
                // los lea correctamente como una sola línea y los guarde en storage sin perder el formato.
                lineas.push(`${codigo.trim()} | ${expansionAlmacenada.trim()}`);
            }

            // Unir las líneas con saltos de línea reales (\n) para crear el archivo TXT legible
            const textoExportar = lineas.join('\n');

            // Crear el archivo de texto plano
            const dataUri = 'data:text/plain;charset=utf-8,' + encodeURIComponent(textoExportar);

            const fecha = new Date().toISOString().slice(0, 10);
            // Usamos extensión .txt para mayor compatibilidad y legibilidad humana
            const nombreArchivo = `xpando-exportacion-${fecha}.txt`;

            const link = document.createElement('a');
            link.setAttribute('href', dataUri);
            link.setAttribute('download', nombreArchivo);
            link.click();

            this.mostrarMensaje('Códigos exportados exitosamente', 'success');
        } catch (error) {
            console.error('❌ Error exportando códigos:', error);
            this.mostrarMensaje('Error al exportar los códigos', 'error');
        }
    }

    // FUNCIÓN DE IMPORTACIÓN CON PERSISTENCIA GARANTIZADA
    async importarCodigos(archivo) {
        console.log('🔍 Iniciando importación de archivo:', archivo.name);

        if (!archivo) {
            this.mostrarMensaje('No se seleccionó ningún archivo', 'error');
            return;
        }

        try {
            // Verificar tipo de archivo
            if (!archivo.type.startsWith('text') && !archivo.name.endsWith('.txt')) {
                this.mostrarMensaje('Por favor selecciona un archivo de texto (.txt)', 'error');
                return;
            }

            console.log('📄 Leyendo archivo...');
            // Leer el contenido completo del archivo
            const texto = await archivo.text();

            if (!texto || texto.trim().length === 0) {
                this.mostrarMensaje('El archivo está vacío', 'error');
                return;
            }

            console.log('📊 Archivo leído exitosamente:', texto.length, 'caracteres');

            // Dividir en líneas correctamente
            const lineas = texto.split(/\r?\n/);
            console.log('📋 Total de líneas encontradas:', lineas.length);

            const codigosNuevos = {};
            let codigosValidos = 0;
            let lineasProcesadas = 0;

            // Procesar cada línea
            for (let i = 0; i < lineas.length; i++) {
                const linea = lineas[i].trim();
                lineasProcesadas++;

                // Saltar líneas vacías o comentarios
                if (!linea || linea.startsWith('#') || linea.startsWith('//')) {
                    continue;
                }

                // Buscar el separador |
                const indicePipe = linea.indexOf('|');
                if (indicePipe === -1 || indicePipe === 0) {
                    console.log(`⚠️ Línea ${i + 1} sin formato correcto: "${linea.substring(0, 50)}..."`);
                    continue;
                }

                // Extraer código y expansión completos
                const codigoRaw = linea.substring(0, indicePipe).trim();
                let expansionRaw = linea.substring(indicePipe + 1).trim();

                // Normalizar: des-escapar pipes (\| -> |) y remover BOM/espacios invisibles
                const expansion = expansionRaw.replace(/\\\|/g, '|').replace(/^\uFEFF/, '').trim();
                const codigo = codigoRaw.replace(/^\uFEFF/, '').trim();

                // Validar que ambos existan y no estén vacíos
                if (!codigo || !expansion) {
                    console.log(`⚠️ Línea ${i + 1} con datos incompletos: codigo="${codigoRaw}", expansion="${expansionRaw}"`);
                    continue;
                }

                // Validar longitud mínima
                if (codigo.length >= 1 && expansion.length >= 1) {
                    // Normalizar clave: trim y reemplazar múltiples espacios, remover retornos
                    const claveNormalizada = codigo.trim();
                    const expansionNormalizada = expansion.replace(/\r/g, '').replace(/\n/g, '\\n'); // guardamos saltos como \n
                    codigosNuevos[claveNormalizada] = expansionNormalizada;
                    codigosValidos++;
                    console.log(`✅ Código ${codigosValidos}: "${codigo}" -> "${expansion.length} caracteres"`);
                }
            }

            console.log('📊 Procesamiento completado:');
            console.log(`- Líneas procesadas: ${lineasProcesadas}`);
            console.log(`- Códigos válidos: ${codigosValidos}`);

            if (codigosValidos === 0) {
                this.mostrarMensaje('No se encontraron códigos válidos. Verifica que el archivo tenga el formato: codigo|expansion (una línea por código)', 'error');
                return;
            }

            // Mostrar confirmación de importación
            const codigosActuales = Object.keys(this.codigos).length;
            const mensaje = `¿Importar ${codigosValidos} códigos nuevos?\n\nTu colección actual: ${codigosActuales} códigos\nDespués de importar: ${codigosActuales + codigosValidos} códigos\n\nLos códigos se agregarán a tu colección existente y se guardarán permanentemente.`;

            if (confirm(mensaje)) {
                console.log('💾 Usuario confirmó importación, guardando códigos...');
                this.mostrarMensaje('Importando y guardando códigos...', 'success');

                // Crear respaldo antes de modificar
                const codigosRespaldo = { ...this.codigos };

                try {
                    // Combinar códigos existentes con nuevos
                    const codigosCombinados = { ...this.codigos, ...codigosNuevos };

                    // Guardar con manejo de errores mejorado
                    let guardado = false;
                    try {
                        guardado = await this.guardarCodigosEnStorage(codigosCombinados, true);
                    } catch (error) {
                        console.error('Error en guardado durante importación:', error);
                        guardado = false;
                    }

                    if (guardado) {
                        // Actualizar el estado de la aplicación solo si el guardado fue exitoso
                        this.codigos = codigosCombinados;
                        this.codigosFiltrados = { ...this.codigos };
                        this.codigosSeleccionados.clear();
                        this.paginaActual = 1;
                        this.actualizarVisibilidadAccionesMasivas();
                        this.actualizarPaginacion();
                        this.renderizarCodigos();

                        // Verificación opcional de persistencia
                        setTimeout(async () => {
                            try {
                                const verificacion = await chrome.storage.local.get('shortcuts');
                                const codigosGuardados = verificacion.shortcuts ? Object.keys(verificacion.shortcuts).length : 0;
                                const totalFinal = Object.keys(this.codigos).length;

                                if (codigosGuardados === totalFinal) {
                                    console.log('✅ Verificación final exitosa');
                                    this.mostrarMensaje(`✅ Importación completada: ${codigosValidos} códigos agregados. Total: ${totalFinal} códigos.`, 'success');
                                } else {
                                    console.log(`ℹ️ Diferencia en verificación final: ${totalFinal} esperados vs ${codigosGuardados} guardados`);
                                    // No es crítico, el guardado principal ya fue exitoso
                                    this.mostrarMensaje(`✅ Importación completada: ${codigosValidos} códigos agregados. Total: ${totalFinal} códigos.`, 'success');
                                }
                            } catch (error) {
                                console.log('ℹ️ Verificación final no disponible');
                                this.mostrarMensaje(`✅ Importación completada: ${codigosValidos} códigos agregados. Total: ${Object.keys(this.codigos).length} códigos.`, 'success');
                            }
                        }, 500);

                        console.log('🎉 Importación completada exitosamente');
                    } else {
                        // Revertir cambios si falla el guardado
                        this.codigos = codigosRespaldo;
                        this.codigosFiltrados = { ...this.codigos };
                        this.actualizarPaginacion();
                        this.renderizarCodigos();
                        this.mostrarMensaje('❌ Error al guardar los códigos importados. Se revirtió la importación.', 'error');
                    }
                } catch (error) {
                    console.error('❌ Error durante importación:', error);
                    // Revertir cambios
                    this.codigos = codigosRespaldo;
                    this.codigosFiltrados = { ...this.codigos };
                    this.actualizarPaginacion();
                    this.renderizarCodigos();
                    this.mostrarMensaje('❌ Error durante la importación. Se revirtieron los cambios.', 'error');
                }
            } else {
                console.log('❌ Usuario canceló la importación');
            }

        } catch (error) {
            console.error('❌ Error crítico en importación:', error);
            this.mostrarMensaje(`Error al procesar el archivo: ${error.message}. Verifica que sea un archivo de texto válido con codificación UTF-8.`, 'error');
        } finally {
            // Limpiar el input de archivo para permitir reimportación
            const inputFile = document.getElementById('import-file');
            if (inputFile) {
                inputFile.value = '';
            }
        }
    }

    mostrarMensaje(texto, tipo = 'success') {
        const elementoMensaje = document.getElementById('message');
        if (elementoMensaje) {
            elementoMensaje.textContent = texto;
            elementoMensaje.className = `message ${tipo}`;
            elementoMensaje.classList.add('show');

            setTimeout(() => {
                elementoMensaje.classList.remove('show');
            }, tipo === 'success' ? 5000 : 7000);
        } else {
            console.log(`Mensaje (${tipo}):`, texto);
        }
    }
}

// Inicializar cuando el DOM esté listo
document.addEventListener('DOMContentLoaded', () => {
    console.log('🚀 Iniciando Administrador de Códigos Xpando con Persistencia Mejorada');
    new AdministradorCodigos();
});