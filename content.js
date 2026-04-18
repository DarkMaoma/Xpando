(function () {
    'use strict';

    console.log('Xpando content script iniciado - Expansión automática');

    let codigos = {};
    let processing = false;
    let observer = null;
    let expansionTimeout = null; // Para el debounce de 125ms

    // =====================================================
    // Cargar códigos desde storage (local y sync combinados)
    // =====================================================
    async function cargarCodigos() {
        try {
            const [local, sync] = await Promise.all([
                chrome.storage.local.get('shortcuts'),
                chrome.storage.sync.get('shortcuts')
            ]);

            const locales = local.shortcuts || {};
            const sincronizados = sync.shortcuts || {};

            // Combinar (local tiene prioridad)
            const combinados = { ...sincronizados, ...locales };

            // Normalizar: quitar caracteres invisibles, des-escapar \| y convertir \n
            codigos = {};
            for (const [clave, valor] of Object.entries(combinados)) {
                if (!clave || !valor) continue;

                const cleanKey = clave.trim().replace(/^\uFEFF/, '');
                let cleanValue = String(valor)
                    .replace(/\\\|/g, '|')
                    .replace(/\\n/g, '\n')
                    .replace(/^\uFEFF/, '')
                    .trim();

                codigos[cleanKey] = cleanValue;
            }

            console.log('✅ Códigos combinados cargados:', Object.keys(codigos).length);
        } catch (error) {
            console.error('❌ Error cargando códigos:', error);
            codigos = {};
        }
    }

    // =====================================================
    // Escuchar cambios en storage (sync o local)
    // =====================================================
    if (chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener(async (changes, area) => {
            if (changes.shortcuts) {
                console.log(`🔄 Cambios detectados en ${area} — recargando códigos...`);
                await cargarCodigos();
            }
        });
    }

    // =====================================================
    // Expansión de texto con debounce de 500ms
    // =====================================================
    function expandirTexto(event) {
        if (processing) return;

        const target = event.target;

        // Limitar a elementos editables comunes
        const esEditable = target.isContentEditable ||
            target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA';

        if (!esEditable) return;

        // Excluir tipos de input donde no es deseable la expansión
        if (target.tagName === 'INPUT' && (
            target.type === 'password' ||
            target.type === 'email' ||
            target.type === 'number'
        )) {
            return;
        }

        // Limpiar timeout anterior si existe
        if (expansionTimeout) {
            clearTimeout(expansionTimeout);
        }

        // Si es un espacio, expandir inmediatamente (timeout 0)
        // De lo contrario, usar la mitad del tiempo actual (125ms)
        const waitTime = (event.data === ' ') ? 0 : 125;

        expansionTimeout = setTimeout(() => {
            procesarExpansion(target);
        }, waitTime);
    }

    function procesarExpansion(target) {
        if (processing) return;

        let textoCompleto, cursorPosition, preText, postText;
        const isContentEditable = target.isContentEditable;

        if (isContentEditable) {
            const selection = window.getSelection();
            if (selection.rangeCount === 0) return;

            const range = selection.getRangeAt(0);

            // Solo trabajamos si el cursor está dentro de un nodo de texto
            if (range.startContainer.nodeType !== 3) return;

            textoCompleto = range.startContainer.textContent;
            cursorPosition = range.startOffset;

            preText = textoCompleto.substring(0, cursorPosition);
            postText = textoCompleto.substring(cursorPosition);

        } else {
            textoCompleto = target.value;
            cursorPosition = target.selectionStart;

            preText = textoCompleto.substring(0, cursorPosition);
            postText = textoCompleto.substring(cursorPosition);
        }

        if (!preText) return;

        // Determinar si hay espacios al final que deben ser parte del reemplazo
        const preTextOriginal = preText;
        const hasTrailingSpace = preText.endsWith(' ');

        let shortcutSearch = preText;
        let suffixLength = 0;

        if (hasTrailingSpace) {
            shortcutSearch = preText.trimEnd();
            suffixLength = preText.length - shortcutSearch.length;
        }

        // Obtener la última palabra o código antes del cursor
        const partes = shortcutSearch.split(/\s+/);
        const palabraFinal = partes.pop() || '';

        // VALIDACIÓN: El comando debe tener al menos 2 caracteres
        if (palabraFinal.length < 2) return;

        const shortcut = palabraFinal.trim();
        const totalShortcutLength = shortcut.length + suffixLength;
        const expansion = codigos[shortcut];

        if (expansion) {
            processing = true;

            try {
                // Detectar si es HTML (contiene tags)
                const esHTML = /<[a-z][\s\S]*>/i.test(expansion);

                if (isContentEditable) {
                    const selection = window.getSelection();
                    if (selection.rangeCount > 0) {
                        const range = selection.getRangeAt(0);
                        const textNode = range.startContainer;
                        const endOffset = range.startOffset;
                        const startOffset = endOffset - totalShortcutLength;

                        // Verificar que estamos en el nodo correcto y tenemos espacio para borrar
                        if (textNode.nodeType === 3 && startOffset >= 0) {
                            // Seleccionar el shortcut para borrarlo
                            const rangeToDelete = document.createRange();
                            rangeToDelete.setStart(textNode, startOffset);
                            rangeToDelete.setEnd(textNode, endOffset);
                            selection.removeAllRanges();
                            selection.addRange(rangeToDelete);

                            // Usar execCommand para borrar e insertar, manteniendo el historial de deshacer
                            document.execCommand('delete', false, null);

                            if (esHTML) {
                                document.execCommand('insertHTML', false, expansion);
                            } else {
                                document.execCommand('insertText', false, expansion);
                            }
                        } else {
                            // Fallback para casos complejos
                            const textoAntesDelShortcut = preText.substring(0, preText.length - totalShortcutLength);
                            // Si es HTML y caemos aquí, se verá el código HTML. Es un compromiso aceptable para casos borde.
                            const nuevoTextoCompleto = textoAntesDelShortcut + expansion + postText;
                            const nuevaPosicionCursor = textoAntesDelShortcut.length + expansion.length;

                            textNode.textContent = nuevoTextoCompleto;
                            const newRange = document.createRange();
                            newRange.setStart(textNode, nuevaPosicionCursor);
                            newRange.setEnd(textNode, nuevaPosicionCursor);
                            selection.removeAllRanges();
                            selection.addRange(newRange);
                        }
                    }
                } else {
                    // Input / Textarea
                    let plainText = expansion;
                    if (esHTML) {
                        // Convertir HTML básico a texto plano para inputs
                        plainText = expansion
                            .replace(/<br\s*\/?>/gi, '\n')
                            .replace(/<div>/gi, '\n')
                            .replace(/<\/div>/gi, '')
                            .replace(/<p>/gi, '\n')
                            .replace(/<\/p>/gi, '')
                            .replace(/&nbsp;/g, ' ')
                            .replace(/<[^>]+>/g, ''); // Strip tags

                        // Decodificar entidades HTML simples
                        const txt = document.createElement("textarea");
                        txt.innerHTML = plainText;
                        plainText = txt.value;
                    }

                    const textoAntesDelShortcut = preText.substring(0, preText.length - totalShortcutLength);
                    const nuevoTextoCompleto = textoAntesDelShortcut + plainText + postText;
                    const nuevaPosicionCursor = textoAntesDelShortcut.length + plainText.length;

                    target.value = nuevoTextoCompleto;
                    target.selectionStart = nuevaPosicionCursor;
                    target.selectionEnd = nuevaPosicionCursor;
                }

                guardarCodigoRecienteYNotificar(shortcut);
            } catch (e) {
                console.error('Error al reemplazar el texto:', e);
            } finally {
                setTimeout(() => { processing = false; }, 50);
            }
        }
    }

    // =====================================================
    // Instalación de listeners en elementos editables
    // =====================================================
    function instalarListeners(root) {
        root.addEventListener('input', expandirTexto, true);
    }

    // =====================================================
    // Observer para detectar nuevos campos editables
    // =====================================================
    try {
        observer = new MutationObserver((mutations) => {
            try {
                mutations.forEach((mutation) => {
                    if (mutation.type === 'childList') {
                        mutation.addedNodes.forEach((node) => {
                            if (node.nodeType === 1 && node.matches('input, textarea, [contenteditable="true"]')) {
                                instalarListeners(node);
                            } else if (node.nodeType === 1 && node.querySelectorAll) {
                                node.querySelectorAll('input, textarea, [contenteditable="true"]').forEach(instalarListeners);
                            }
                        });
                    }
                });
            } catch (mutationError) {
                console.error('Error en mutation observer:', mutationError);
            }
        });
    } catch (observerError) {
        console.error('Error creando observer:', observerError);
        observer = null;
    }

    // =====================================================
    // Inicialización principal
    // =====================================================
    async function init() {
        try {
            console.log('Iniciando Xpando...');
            await cargarCodigos();
            console.log('Códigos listos para expansión:', codigos);

            instalarListeners(document);

            if (observer) {
                const targetNode = document.body || document.documentElement;
                if (targetNode) {
                    observer.observe(targetNode, {
                        childList: true,
                        subtree: true
                    });
                    console.log('Observer activado');
                }
            }

            console.log('✅ Xpando inicializado correctamente');
        } catch (error) {
            console.error('❌ Error en inicialización:', error);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    window.addEventListener('load', function () {
        setTimeout(init, 500);
    });

    // =====================================================
    // Notificación de código usado
    // =====================================================
    function guardarCodigoRecienteYNotificar(codigoUsado) {
        try {
            if (!codigoUsado) return;

            // Verificar si el contexto de la extensión sigue siendo válido de forma segura
            if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) {
                return;
            }

            // Usamos el callback para manejar la respuesta y evitar errores de "Unchecked runtime.lastError"
            chrome.runtime.sendMessage({
                action: "codeUsed",
                code: codigoUsado
            }, (response) => {
                // Verificamos lastError dentro del callback para silenciar errores de conexión
                // Accedemos a lastError para marcarlo como "checked"
                const err = chrome.runtime.lastError;
                if (err) {
                    // Silenciado intencionalmente
                }
            });
        } catch (error) {
            // Silenciamos cualquier error síncrono para que no afecte la experiencia del usuario
        }
    }

})();
