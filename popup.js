// popup.js

class ManejadorPopup {
    constructor() {
        this.codigos = {};
        this.codigosRecientes = [];
        this.init();
    }

    async init() {
        // La clave es esperar a que esta función ASÍNCRONA termine antes de continuar.
        await this.cargarCodigos();
        await this.cargarCodigosRecientes();

        // (Verificación de versión eliminada)

        // Forzar verificación de autenticación al abrir el popup y esperar respuesta
        await new Promise((resolve) => {
            chrome.runtime.sendMessage({ action: 'checkAuth' }, (response) => {
                resolve();
            });
        });

        // Mostrar estado de autenticación y versión
        await this.mostrarEstadoAutenticacionYVersion();

        this.configurarEventos();
        this.renderizarCodigosRecientes();
        this.escucharCambiosRecientes();

        // Track popup open
        try {
            chrome.runtime.sendMessage({
                action: 'trackEvent',
                eventName: 'page_view',
                params: { page_title: 'popup' }
            });
        } catch (e) {
            console.log('Analytics not ready');
        }
    }

    // ... (mostrarEstadoAutenticacionYVersion remains unchanged)

    // Escuchar cambios en storage (recientes y versión)
    escucharCambiosRecientes() {
        if (chrome.storage && chrome.storage.onChanged) {
            chrome.storage.onChanged.addListener(async (changes, namespace) => {
                // Si hay cambios en los códigos principales, necesitamos recargar los recientes para filtrar los eliminados.
                if (changes.shortcuts) {
                    await this.cargarCodigos();
                    await this.cargarCodigosRecientes();
                    this.renderizarCodigosRecientes();
                }

                // Escuchamos específicamente los cambios en 'recentCodes' en el área 'local'
                if (changes.recentCodes && namespace === 'local') {
                    await this.cargarCodigosRecientes();
                    this.renderizarCodigosRecientes();
                }

                // Escuchar cambios de autenticación para actualizar la UI en tiempo real
                if (changes.wpAuthenticated) {
                    await this.mostrarEstadoAutenticacionYVersion();
                }
            });
        }
    }

    async mostrarEstadoAutenticacionYVersion() {
        const estadoDiv = document.getElementById('estado-empretics');
        const mainContent = document.getElementById('main-content');
        const loginContent = document.getElementById('login-content');

        if (!estadoDiv) return;
        const storage = await chrome.storage.local.get(['wpAuthenticated']);

        const isAuthenticated = storage.wpAuthenticated === true;

        // Toggle visibility based on authentication
        if (isAuthenticated) {
            if (mainContent) mainContent.style.display = 'block';
            if (loginContent) loginContent.style.display = 'none';
        } else {
            if (mainContent) mainContent.style.display = 'none';
            if (loginContent) loginContent.style.display = 'block';
        }

        // Limpiar cualquier mensaje de estado anterior
        estadoDiv.innerHTML = '';
    }

    // FUNCIÓN ESCUCHAR CAMBIOS STORAGE ELIMINADA.



    async cargarCodigos() {
        let resultado;
        // Intentar primero con sync, si falla o no hay datos, intentar con local
        try {
            resultado = await chrome.storage.sync.get('shortcuts');
            if (!resultado.shortcuts) {
                resultado = await chrome.storage.local.get('shortcuts');
            }
        } catch (error) {
            // Si chrome.storage.sync falla por límite excedido, ir a local
            resultado = await chrome.storage.local.get('shortcuts');
        }

        // Aseguramos que this.codigos siempre tenga la información más reciente
        this.codigos = resultado.shortcuts || {};
    }

    async cargarCodigosRecientes() {
        try {
            const data = await chrome.storage.local.get('recentCodes');
            this.codigosRecientes = data.recentCodes || [];
            // Filtramos los recientes para que solo muestren códigos que aún existen
            this.codigosRecientes = this.codigosRecientes.filter(code => this.codigos.hasOwnProperty(code));
        } catch (error) {
            console.error('Error cargando códigos recientes:', error);
            this.codigosRecientes = [];
        }
    }

    // FUNCIÓN ACTUALIZAR CONTADOR ELIMINADA.

    renderizarCodigosRecientes() {
        const listaRecientes = document.getElementById('recent-list');
        listaRecientes.innerHTML = '';

        if (this.codigosRecientes.length === 0) {
            listaRecientes.innerHTML = '<p class="empty-state">Aún no has usado códigos. ¡Pruébalo!</p>';
            return;
        }

        this.codigosRecientes.forEach(codigo => {
            const expansionAlmacenada = this.codigos[codigo] || 'Expansión no encontrada';

            const expansionSinSaltos = expansionAlmacenada
                .replace(/\\n/g, ' ')
                .replace(/\\\|/g, '|');

            const expansionSnippet = expansionSinSaltos.substring(0, 50).trim() + (expansionSinSaltos.length > 50 ? '...' : '');

            const item = document.createElement('div');
            item.className = 'recent-item';

            const container = document.createElement('div');
            container.className = 'recent-text-container';

            const codeSpan = document.createElement('span');
            codeSpan.className = 'recent-code';
            codeSpan.title = `Código: ${codigo}`;
            codeSpan.textContent = codigo;

            const expansionSpan = document.createElement('span');
            expansionSpan.className = 'recent-expansion-snippet';
            expansionSpan.title = expansionSinSaltos;
            expansionSpan.textContent = expansionSnippet;

            container.appendChild(codeSpan);
            container.appendChild(expansionSpan);

            const btn = document.createElement('button');
            btn.className = 'recent-use-btn';
            btn.dataset.code = codigo;
            btn.title = 'Editar código';
            btn.textContent = '+';

            item.appendChild(container);
            item.appendChild(btn);

            listaRecientes.appendChild(item);
        });
    }

    rellenarFormularioDesdeRecientes(codigo) {
        const inputCodigo = document.getElementById('shortcut');
        const inputExpansion = document.getElementById('expansion');

        if (this.codigos[codigo]) {
            const expansionText = this.codigos[codigo]
                .replace(/\\\|/g, '|')
                .replace(/\\n/g, '\n');

            inputCodigo.value = codigo;
            inputExpansion.value = expansionText;

            inputExpansion.focus();

            this.mostrarMensaje(`Código "${codigo}" cargado para edición/reutilización.`, 'success');
        } else {
            this.mostrarMensaje(`Error: No se encontró la expansión para ${codigo}.`, 'error');
        }
    }


    configurarEventos() {
        document.getElementById('save-btn').addEventListener('click', () => this.guardarCodigo());
        document.getElementById('clear-btn').addEventListener('click', () => this.limpiarFormulario());
        document.getElementById('manage-btn').addEventListener('click', () => this.abrirOpciones());

        const empreticsLink = document.getElementById('empretics-link');
        if (empreticsLink) {
            empreticsLink.addEventListener('click', (e) => {
                e.preventDefault();
                chrome.tabs.create({ url: 'https://empretics.com' });
            });
        }

        const loginBtn = document.getElementById('login-btn');
        if (loginBtn) {
            loginBtn.addEventListener('click', () => {
                chrome.runtime.sendMessage({
                    action: 'openAuthWindow',
                    url: 'https://empretics.com/login/'
                });
            });
        }

        const registerBtn = document.getElementById('register-btn');
        if (registerBtn) {
            registerBtn.addEventListener('click', () => {
                chrome.runtime.sendMessage({
                    action: 'openAuthWindow',
                    url: 'https://empretics.com/login/?action=register'
                });
            });
        }

        document.getElementById('recent-list').addEventListener('click', (e) => {
            if (e.target.classList.contains('recent-use-btn')) {
                const codigo = e.target.dataset.code;
                this.rellenarFormularioDesdeRecientes(codigo);
            }
        });
    }

    // verificarPrefijos ELIMINADO para permitir .1 y .12 coexistir gracias al debounce

    async guardarCodigo() {
        const inputCodigo = document.getElementById('shortcut');
        const inputExpansion = document.getElementById('expansion');
        const codigo = inputCodigo.value.trim();
        let expansion = inputExpansion.value;

        if (!codigo || !expansion) {
            this.mostrarMensaje('El código corto y el texto de expansión son obligatorios.', 'error');
            inputCodigo.classList.toggle('invalid', !codigo);
            return;
        }

        // Validar longitud mínima de 2 caracteres
        if (codigo.length < 2) {
            this.mostrarMensaje('El código debe tener al menos 2 caracteres', 'error');
            inputCodigo.classList.add('invalid');
            return;
        }

        const expansionEscapada = expansion
            .replace(/\|/g, '\\|')
            .replace(/\n/g, '\\n');

        const codigoNormalizado = codigo.replace(/^\uFEFF/, '').trim();
        this.codigos[codigoNormalizado] = expansionEscapada;

        try {
            await chrome.storage.sync.set({ shortcuts: this.codigos });
        } catch (error) {
            // Si sync falla (e.g., por límite excedido), guardar en local
            console.warn('⚠️ Fallo al guardar en chrome.storage.sync. Guardando en local...', error);
            await chrome.storage.local.set({ shortcuts: this.codigos });
        }

        this.mostrarMensaje('Código guardado exitosamente', 'success');
        this.limpiarFormulario();
        // this.actualizarContador(); <-- ELIMINADO

        await this.cargarCodigosRecientes();
        this.renderizarCodigosRecientes();
    }

    limpiarFormulario() {
        const inputCodigo = document.getElementById('shortcut');
        const inputExpansion = document.getElementById('expansion');
        inputCodigo.value = '';
        inputExpansion.value = '';
        inputCodigo.classList.remove('invalid');
        inputCodigo.focus();
    }

    abrirOpciones() {
        chrome.runtime.openOptionsPage();
    }

    mostrarMensaje(texto, tipo) {
        const elementoMensaje = document.getElementById('message');
        elementoMensaje.textContent = texto;
        elementoMensaje.className = 'message ' + tipo;
        elementoMensaje.classList.add('show');

        setTimeout(() => {
            elementoMensaje.classList.remove('show');
        }, 3000);
    }
}

// Inicialización limpia
document.addEventListener('DOMContentLoaded', () => {
    new ManejadorPopup();
});