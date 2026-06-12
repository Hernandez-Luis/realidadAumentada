/**
 * ============================================================================
 * APLICACIÓN MR CON A-FRAME Y GOOGLE GEMINI 1.5 FLASH
 * 
 * Descripción: Prototipo de Realidad Mixta para Meta Quest 3S que captura
 * frames de la escena y los envía a Google Gemini para identificar objetos.
 * 
 * Flujo de funcionamiento:
 * 1. Usuario hace click o presiona trigger en el control
 * 2. Se captura el frame actual del canvas
 * 3. Se envía a Gemini 1.5 Flash API
 * 4. Se recibe respuesta (nombre del objeto + dato curioso)
 * 5. Se crea una etiqueta 3D flotante con la respuesta
 * ============================================================================
 */

// ============================================================================
// CONFIGURACIÓN - Modifica estos valores según tus necesidades
// ============================================================================

// ⚠️ IMPORTANTE: Reemplaza esto con tu API Key de Google Gemini
// Obtén tu API Key en: https://ai.google.dev/

require("dotenv").config();
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

// Modelo por defecto. Se puede cambiar una sola vez desde la consola y queda guardado.
const GEMINI_DEFAULT_MODEL = "gemini-2.5-flash";
const GEMINI_FALLBACK_MODELS = ["gemini-2.5-flash-lite"];
const GEMINI_STORAGE_KEYS = {
    apiKey: "mrGeminiApiKey",
    model: "mrGeminiModel"
};

function obtenerConfiguracionGemini() {
    const storage = window.localStorage;
    const modeloGuardado = storage && storage.getItem(GEMINI_STORAGE_KEYS.model);
    const modeloNormalizado = typeof modeloGuardado === "string" ? modeloGuardado.trim() : "";
    const modeloValido = modeloNormalizado && !/^gemini-(1\.5|2\.0)-flash/i.test(modeloNormalizado)
        ? modeloNormalizado
        : GEMINI_DEFAULT_MODEL;

    if (storage && modeloValido !== modeloNormalizado) {
        storage.setItem(GEMINI_STORAGE_KEYS.model, modeloValido);
    }

    return {
        apiKey: (storage && storage.getItem(GEMINI_STORAGE_KEYS.apiKey)) || GEMINI_API_KEY,
        model: modeloValido
    };
}

function guardarConfiguracionGemini(configuracion = {}) {
    const storage = window.localStorage;
    if (!storage) {
        return obtenerConfiguracionGemini();
    }

    if (typeof configuracion.apiKey === "string" && configuracion.apiKey.trim()) {
        storage.setItem(GEMINI_STORAGE_KEYS.apiKey, configuracion.apiKey.trim());
    }

    if (typeof configuracion.model === "string" && configuracion.model.trim()) {
        storage.setItem(GEMINI_STORAGE_KEYS.model, configuracion.model.trim());
    }

    return obtenerConfiguracionGemini();
}

window.configurarGemini = guardarConfiguracionGemini;
window.obtenerConfiguracionGemini = obtenerConfiguracionGemini;

// Sistema prompt - Instrucciones para Gemini
// Puedes modificar esto para cambiar cómo Gemini responde
const SYSTEM_PROMPT = `Eres un experto identificador de objetos en realidad mixta. 
Cuando recibas una imagen, identifica el objeto principal que está en el centro de la pantalla 
(donde apunta la retícula verde). 
Responde SIEMPRE en este formato JSON exacto (sin comentarios adicionales):
{
  "objeto": "nombre del objeto identificado",
  "dato_curioso": "un dato interesante o curiosidad sobre este objeto"
}
Si no puedes identificar el objeto, usa "Objeto desconocido" como nombre.`;

// Distancia a la que aparecerá la etiqueta 3D frente al usuario (en metros)
// Para esquina: 0.5 metros frente al usuario
const LABEL_DISTANCE = 0.5;

// Tamaño del texto en la etiqueta 3D (para esquina pequeña, similar al puntero)
const LABEL_TEXT_SIZE = 0.04;

// Duración en milisegundos que la etiqueta permanece visible
// Luego desaparece automáticamente
const LABEL_DURATION = 8000; // 8 segundos

// Posición de la etiqueta en esquina (relativa a la cámara)
// Esquina superior derecha, cerca de la vista
const LABEL_CORNER_X = 0.2;
const LABEL_CORNER_Y = 0.28;
const LABEL_CORNER_Z = -0.4;

// Variable global para guardar la entidad de etiqueta actual (mientras se analiza)
let etiquetaActualEntity = null;

// Porcentaje del frame que se recorta alrededor del centro antes de enviarlo a la IA.
// Aumentado para capturar más área y evitar problemas de imagen muy pequeña
const CENTRAL_CROP_RATIO = 0.6;

// ============================================================================
// VARIABLES GLOBALES
// ============================================================================

// Referencia a la escena de A-Frame
const scene = document.querySelector("a-scene");

// Referencia a la cámara
const camera = document.querySelector("[camera]");

// Contenedor donde se añadirán las etiquetas dinámicamente
const labelsContainer = document.getElementById("labels-container");

// Variable para evitar múltiples solicitudes simultáneas
let procesandoSolicitud = false;

// Canvas de A-Frame (para capturar frames)
let aframeCanvas = null;

const EXCLUDED_ENTITY_IDS = new Set([
    "reticle",
    "labels-container",
    "camera-rig",
    "info-panel",
    "secure-warning",
    "main-scene"
]);

let reticleEntity = null;
let reticleUpdateHandle = null;
let lastReticleUpdate = 0;
let statusLabelElement = null;
let analysisStatusElement = null;
let analysisBannerElement = null;
let analysisBannerTextElement = null;
let rightControllerEntity = null;
let leftControllerEntity = null;
let terminalLogReady = false;
let debugFeedElement = null;
let gamepadWatchHandle = null;
let lastGamepadButtonStates = new Map();

// ============================================================================
// FUNCIÓN: Esperar a que A-Frame esté completamente cargado
// ============================================================================
document.addEventListener("DOMContentLoaded", () => {
    if (!window.isSecureContext) {
        mostrarAdvertenciaContextoInseguro();
        return;
    }

    // Esperar a que A-Frame inicialice
    if (scene.hasLoaded) {
        inicializarAplicacion();
    } else {
        scene.addEventListener("loaded", inicializarAplicacion);
    }
});

window.addEventListener("error", (event) => {
    console.error("✗ Error global detectado:", event.message, event.error || "");
    reportarTerminal("js_error", {
        message: event.message,
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
        stack: event.error && event.error.stack ? event.error.stack : null
    });
    actualizarPanelDepuracion(`Error JS: ${event.message}`);
});

window.addEventListener("unhandledrejection", (event) => {
    const message = event.reason && event.reason.message ? event.reason.message : String(event.reason);
    console.error("✗ Promesa rechazada sin manejar:", event.reason);
    reportarTerminal("promise_rejection", {
        message,
        stack: event.reason && event.reason.stack ? event.reason.stack : null
    });
    actualizarPanelDepuracion(`Promise rechazada: ${message}`);
});

/**
 * Inicializa la aplicación cuando A-Frame está listo
 */
function inicializarAplicacion() {
    console.log("=== INICIALIZANDO APLICACIÓN ===");
    console.log("✓ A-Frame versión:", AFRAME.version);
    
    // Obtener referencia al canvas
    aframeCanvas = scene.canvas;
    
    if (!aframeCanvas) {
        console.error("✗ CRÍTICO: No se encontró el canvas de A-Frame");
        return;
    }
    
    console.log("✓ Canvas detectado:", aframeCanvas.width + "x" + aframeCanvas.height);
    
    // Obtener información del renderer
    const renderer = scene.renderer;
    if (renderer) {
        console.log("✓ Renderer WebGL activo");
        console.log("  Resolución:", renderer.getPixelRatio());
        const rendererSize = new THREE.Vector2();
        renderer.getSize(rendererSize);
        console.log("  Tamaño:", rendererSize.x + "x" + rendererSize.y);
        if (renderer.setClearColor) {
            renderer.setClearColor(0x000000, 0);
        }
    }
    
    // Verificar iluminación
    const lights = scene.querySelectorAll("[light]");
    console.log("✓ Luces en escena:", lights.length);
    
    // Verificar cielo
    const sky = scene.querySelector("[sky]");
    if (sky) {
        console.log("✓ Cielo configurado:", sky.getAttribute("color"));
    }
    
    // Verificar retícula
    reticleEntity = scene.querySelector("#reticle");
    if (reticleEntity) {
        console.log("✓ Retícula encontrada");
        console.log("  Escala:", reticleEntity.getAttribute("scale"));
        iniciarSeguimientoReticula();
    } else {
        console.warn("⚠️ Retícula NO encontrada");
    }

    statusLabelElement = document.querySelector('#info-panel .status-label:nth-of-type(2) .status-inactive');
    analysisStatusElement = document.querySelector('#info-panel .status-label:nth-of-type(4) .status-inactive');
    analysisBannerElement = document.getElementById('analysis-banner');
    analysisBannerTextElement = document.getElementById('analysis-banner-text');
    debugFeedElement = document.getElementById('debug-feed');
    rightControllerEntity = document.getElementById('right-controller');
    leftControllerEntity = document.getElementById('left-controller');
    configurarControladoresQuest();
    configurarMonitoreoVR();
    reportarTerminal("app_init", {
        message: "Aplicación inicializada",
        secureContext: window.isSecureContext,
        hasCanvas: !!aframeCanvas,
        hasReticle: !!reticleEntity
    });
    
    // Verificar si hay objetos de prueba
    const spheres = scene.querySelectorAll("a-sphere");
    const boxes = scene.querySelectorAll("a-box");
    console.log("✓ Objetos en escena:", spheres.length + " esferas, " + boxes.length + " cajas");
    
    // Detectar modo VR
    if (scene.is("ar-mode")) {
        console.log("✓✓✓ MODO AR ACTIVO ✓✓✓");
        console.log("   La escena debería componerse sobre el mundo real");
    }

    if (scene.is("vr-mode")) {
        console.log("✓✓✓ MODO VR ACTIVO ✓✓✓");
        console.log("   Deberías ver la escena en tu visor");
    } else {
        console.log("ℹ️  Modo Desktop - usa Meta Quest para la vista inmersiva real");
    }
    
    console.log("=== LISTA PARA USAR ===");
    console.log("Presiona click, ESPACIO o el botón A para capturar");
    
    // Configurar listeners
    configurarContratos();
}

function mostrarAdvertenciaContextoInseguro() {
    const warning = document.getElementById("secure-warning");
    if (warning) {
        warning.style.display = "flex";
    }

    console.error("✗ Contexto inseguro detectado: WebXR requiere HTTPS para sensores y VR.");
    console.error("  Ejecuta: node servidor-https.js");
    console.error("  Luego abre: https://IP-DE-TU-PC:5000");
}

// ============================================================================
// FUNCIÓN: Configurar controles (clicks y triggers del control)
// ============================================================================
function configurarContratos() {
    /**
     * Detecta clicks del mouse (para pruebas en desktop)
     */
    const dispararDesdeEntrada = (evento) => {
        const origen = evento && evento.type ? evento.type : "entrada";
        console.log(`👆 ${origen} detectado - iniciando captura...`);
        capturarYAnalizar();
    };

    document.addEventListener("pointerdown", dispararDesdeEntrada, true);
    document.addEventListener("mousedown", dispararDesdeEntrada, true);
    document.addEventListener("click", dispararDesdeEntrada, true);

    if (scene) {
        scene.addEventListener("selectstart", () => {
            console.log("🎮 Trigger del visor detectado - iniciando captura...");
            capturarYAnalizar();
        });

        scene.addEventListener("buttondown", (event) => {
            console.log("🎮 Botón genérico detectado:", event.detail || {});
            const detalle = event && event.detail ? String(event.detail.id || event.detail.name || "").toLowerCase() : "";
            if (!detalle || detalle.includes("a") || detalle.includes("trigger") || detalle.includes("thumb") || detalle.includes("right")) {
                capturarYAnalizar();
            }
        });

        scene.addEventListener("squeezestart", () => {
            console.log("🎮 Grip/trigger alterno detectado - iniciando captura...");
            capturarYAnalizar();
        });
    }
    
    /**
     * Detectar cuando el usuario presiona una tecla
     */
    document.addEventListener("keydown", (event) => {
        if (event.code === "Space") {
            event.preventDefault();
            console.log("⌨️  ESPACIO presionado - iniciando captura...");
            capturarYAnalizar();
        }
    });
    
    console.log("✓ Controles configurados:");
    console.log("  - Click izquierdo");
    console.log("  - Barra ESPACIO");
    console.log("  - Botón A del control derecho");
    console.log("  - Trigger de Meta Quest (si aplica)");
}

function configurarControladoresQuest() {
    const controlDerecho = rightControllerEntity;
    const controlIzquierdo = leftControllerEntity;

    if (controlDerecho) {
        controlDerecho.addEventListener("abuttondown", dispararCapturaControl);
        controlDerecho.addEventListener("triggerdown", dispararCapturaControl);
        controlDerecho.addEventListener("gripdown", dispararCapturaControl);
        controlDerecho.addEventListener("thumbstickdown", dispararCapturaControl);
        controlDerecho.addEventListener("buttondown", (event) => {
            console.log("🎮 buttondown derecho:", event.detail || {});
            dispararCapturaControl(event);
        });
    }

    if (controlIzquierdo) {
        controlIzquierdo.addEventListener("xbuttondown", dispararCapturaControl);
        controlIzquierdo.addEventListener("triggerdown", dispararCapturaControl);
        controlIzquierdo.addEventListener("gripdown", dispararCapturaControl);
        controlIzquierdo.addEventListener("buttondown", (event) => {
            console.log("🎮 buttondown izquierdo:", event.detail || {});
            dispararCapturaControl(event);
        });
    }

    if (scene) {
        scene.addEventListener("controllerconnected", (event) => {
            console.log("🎮 Control conectado:", event.detail && event.detail.name ? event.detail.name : event.target.id || "desconocido");
        });
    }

    console.log("✓ Controladores Quest inicializados");
}

function dispararCapturaControl(event) {
    const origen = event && event.type ? event.type : "control";
    console.log(`🎮 ${origen} detectado - iniciando captura...`);
    actualizarPanelDepuracion(`Entrada detectada: ${origen}`);
    capturarYAnalizar();
}

function configurarMonitoreoVR() {
    if (!scene) {
        return;
    }

    scene.addEventListener("enter-vr", iniciarMonitoreoGamepads);
    scene.addEventListener("exit-vr", detenerMonitoreoGamepads);

    if (scene.is && scene.is("vr-mode")) {
        iniciarMonitoreoGamepads();
    }
}

function iniciarMonitoreoGamepads() {
    if (gamepadWatchHandle) {
        return;
    }

    const revisar = () => {
        gamepadWatchHandle = window.setTimeout(revisar, 120);

        const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
        for (const gamepad of gamepads) {
            if (!gamepad || !gamepad.connected) {
                continue;
            }

            const id = String(gamepad.id || "").toLowerCase();
            const isRightHand = id.includes("right") || id.includes("oculus touch (right)") || id.includes("openxr right");
            if (!isRightHand) {
                continue;
            }

            const states = Array.from(gamepad.buttons || []).map((button, index) => ({
                index,
                pressed: !!button.pressed,
                touched: !!button.touched,
                value: Number(button.value || 0)
            }));

            const previousStates = lastGamepadButtonStates.get(gamepad.index) || [];
            for (const state of states) {
                const previous = previousStates[state.index] || {};
                if (state.pressed && !previous.pressed) {
                    console.log("🎮 Gamepad detectó botón presionado:", gamepad.id, state);
                    actualizarPanelDepuracion(`Botón control derecho: ${state.index}`);
                    capturarYAnalizar();
                    break;
                }
            }

            lastGamepadButtonStates.set(gamepad.index, states);
        }
    };

    revisar();
    actualizarPanelDepuracion("Monitoreo VR activo");
    reportarTerminal("vr_watch_started", { message: "Monitoreo de gamepads activo" });
}

function detenerMonitoreoGamepads() {
    if (gamepadWatchHandle) {
        window.clearTimeout(gamepadWatchHandle);
        gamepadWatchHandle = null;
    }

    lastGamepadButtonStates.clear();
    actualizarPanelDepuracion("Monitoreo VR detenido");
}

function iniciarSeguimientoReticula() {
    if (reticleUpdateHandle) {
        return;
    }

    const actualizar = (time) => {
        reticleUpdateHandle = window.requestAnimationFrame(actualizar);

        if (!reticleEntity || !scene || !camera || !scene.camera) {
            return;
        }

        if (time - lastReticleUpdate < 75) {
            return;
        }

        lastReticleUpdate = time;

        const objetivoCentral = obtenerObjetivoCentral();
        if (objetivoCentral && objetivoCentral.point && camera.object3D) {
            const puntoLocal = camera.object3D.worldToLocal(objetivoCentral.point.clone());
            reticleEntity.object3D.position.copy(puntoLocal);
            reticleEntity.object3D.visible = true;
            return;
        }

        reticleEntity.object3D.position.set(0, 0, -1.6);
        reticleEntity.object3D.visible = true;
    };

    reticleUpdateHandle = window.requestAnimationFrame(actualizar);
}

// ============================================================================
// FUNCIÓN: Capturar frame y enviar a Gemini
// ============================================================================
async function capturarYAnalizar() {
    // Evitar múltiples solicitudes simultáneas
    if (procesandoSolicitud) {
        console.log("⏳ Solicitud anterior aún en proceso...");
        return;
    }
    
    procesandoSolicitud = true;
    setEstadoAnalisis(true, "Analizando la imagen...");
    actualizarPanelDepuracion("Analizando la imagen...");
    
    // Mostrar etiqueta "Analizando" mientras procesa
    mostrarMensajeAnalizado("⏳ Analizando...", "Procesando imagen con IA...");
    
    await reportarTerminal("analysis_start", {
        message: "Inicio de captura y análisis",
        mode: scene && scene.is("vr-mode") ? "vr" : "desktop"
    });
    console.log("\n🎬 ===== CAPTURA INICIADA =====");
    console.log("📸 Capturando frame de la escena...");

    const objetivoCentral = obtenerObjetivoCentral();
    if (objetivoCentral && objetivoCentral.entity) {
        console.log("✓ Objetivo central detectado:", objetivoCentral.entity.getAttribute("id") || objetivoCentral.entity.tagName);
    } else {
        console.log("ℹ️ No se detectó una entidad bajo la retícula central; se usará posición de respaldo");
    }
    
    try {
        // Paso 1: Capturar frame
        const imageBase64 = capturarRegionCentralEnBase64();
        
        if (!imageBase64) {
            console.error("✗ Error al capturar el frame");
            await reportarTerminal("analysis_error", {
                stage: "capture",
                message: "No se pudo capturar el frame"
            });
            mostrarMensajeError("Error: No se pudo capturar frame");
            procesandoSolicitud = false;
            setEstadoAnalisis(false, "Error al capturar");
            actualizarPanelDepuracion("Error al capturar frame");
            return;
        }
        
        console.log("✓ Región central capturada:", imageBase64.length, "bytes");
        
        // Paso 2: Validar API Key
        if (!GEMINI_API_KEY || GEMINI_API_KEY === "TU_API_KEY_AQUI") {
            console.error("✗ API Key no configurada");
            await reportarTerminal("analysis_error", {
                stage: "config",
                message: "API Key no configurada"
            });
            mostrarMensajeError("Configura API Key en app.js línea 24");
            procesandoSolicitud = false;
            setEstadoAnalisis(false, "API no configurada");
            actualizarPanelDepuracion("API Key no configurada");
            return;
        }
        
        console.log("✓ API Key válida");
        
        // Paso 3: Enviar a Gemini
        const configuracionGemini = obtenerConfiguracionGemini();
        console.log(`🚀 Enviando a Gemini ${configuracionGemini.model}...`);
        const respuesta = await enviarAGemini(imageBase64);
        
        // Paso 4: Procesar respuesta
        if (respuesta) {
            console.log("✓ Respuesta recibida:");
            console.log("  Objeto:", respuesta.objeto);
            console.log("  Dato:", respuesta.dato_curioso);
            console.log("  Respuesta completa:", respuesta);
            await reportarTerminal("analysis_result", {
                ok: true,
                respuesta
            });
            crearEtiqueta3D(respuesta, objetivoCentral);
            actualizarPanelDepuracion(`Resultado: ${respuesta.objeto}`);
        }
        
        console.log("===== CAPTURA COMPLETADA =====\n");
        setEstadoAnalisis(false, "Análisis completado");
        
    } catch (error) {
        console.error("✗ Error en el proceso:", error.message);
        console.error("  Stack:", error.stack);
        await reportarTerminal("analysis_error", {
            stage: "process",
            message: error.message,
            stack: error.stack
        });
        mostrarMensajeError("Error: " + error.message);
        setEstadoAnalisis(false, "Error en el análisis");
        actualizarPanelDepuracion(`Error IA: ${error.message}`);
    } finally {
        procesandoSolicitud = false;
    }
}

function obtenerObjetivoCentral() {
    try {
        if (!scene || !camera || !scene.object3D) {
            return null;
        }

        const camaraObject3D = camera.object3D || scene.camera;
        if (!camaraObject3D) {
            return null;
        }

        const origen = new THREE.Vector3();
        const direccion = new THREE.Vector3();
        camaraObject3D.getWorldPosition(origen);
        camaraObject3D.getWorldDirection(direccion);

        const raycaster = new THREE.Raycaster(origen, direccion);
        const candidatos = [];

        scene.object3D.traverseVisible((objeto3D) => {
            if (!objeto3D.isMesh) {
                return;
            }

            const entidad = encontrarEntidadAFrente(objeto3D);
            if (!entidad || entidad === camera) {
                return;
            }

            if (esEntidadExcluida(entidad)) {
                return;
            }

            candidatos.push(objeto3D);
        });

        if (!candidatos.length) {
            return null;
        }

        const impactos = raycaster.intersectObjects(candidatos, true);
        if (!impactos.length) {
            return null;
        }

        const impacto = impactos[0];
        const entidad = encontrarEntidadAFrente(impacto.object);
        if (!entidad) {
            return null;
        }

        const caja = new THREE.Box3().setFromObject(entidad.object3D);
        const centro = new THREE.Vector3();
        const tamano = new THREE.Vector3();
        caja.getCenter(centro);
        caja.getSize(tamano);

        return {
            entity: entidad,
            point: impacto.point.clone(),
            center: centro,
            size: tamano,
            distance: impacto.distance
        };
    } catch (error) {
        console.warn("⚠️ No se pudo calcular el objetivo central:", error.message);
        return null;
    }
}

function encontrarEntidadAFrente(objecto3D) {
    let actual = objecto3D;

    while (actual) {
        if (actual.el) {
            return actual.el;
        }
        actual = actual.parent;
    }

    return null;
}

function esEntidadExcluida(entidad) {
    if (!entidad) {
        return true;
    }

    if (EXCLUDED_ENTITY_IDS.has(entidad.id)) {
        return true;
    }

    const tagName = entidad.tagName ? entidad.tagName.toLowerCase() : "";
    if (tagName === "a-scene" || tagName === "a-camera" || tagName === "a-light") {
        return true;
    }

    return false;
}

// ============================================================================
// FUNCIÓN: Capturar frame del canvas en Base64
// ============================================================================
function capturarFrameEnBase64() {
    /**
     * Convierte el canvas de A-Frame a una imagen Base64
     */
    
    try {
        if (!aframeCanvas) {
            throw new Error("Canvas de A-Frame no disponible");
        }
        
        // Convertir canvas a imagen JPEG
        const imageData = aframeCanvas.toDataURL("image/jpeg", 0.8);
        
        if (!imageData) {
            throw new Error("No se pudo convertir canvas a Base64");
        }
        
        // Extraer solo la parte Base64 (sin el prefijo)
        const base64String = imageData.split(",")[1];
        
        if (!base64String) {
            throw new Error("Base64 string está vacío");
        }
        
        console.log("  Tamaño del frame:", (base64String.length / 1024).toFixed(2), "KB");
        return base64String;
        
    } catch (error) {
        console.error("✗ Error al capturar frame:", error.message);
        throw error;
    }
}

// ============================================================================
// FUNCIÓN: Capturar la región central del canvas en Base64
// ============================================================================
function capturarRegionCentralEnBase64() {
    try {
        if (!aframeCanvas) {
            throw new Error("Canvas de A-Frame no disponible");
        }

        // Hacer invisible el reticle temporalmente para que no aparezca en la captura
        if (reticleEntity) {
            reticleEntity.object3D.visible = false;
        }

        try {
            const sourceWidth = aframeCanvas.width;
            const sourceHeight = aframeCanvas.height;
            const cropSize = Math.floor(Math.min(sourceWidth, sourceHeight) * CENTRAL_CROP_RATIO);
            const cropX = Math.floor((sourceWidth - cropSize) / 2);
            const cropY = Math.floor((sourceHeight - cropSize) / 2);

            const offscreenCanvas = document.createElement("canvas");
            offscreenCanvas.width = cropSize;
            offscreenCanvas.height = cropSize;

            const context = offscreenCanvas.getContext("2d");
            if (!context) {
                throw new Error("No se pudo crear el contexto 2D para la captura central");
            }

            context.drawImage(
                aframeCanvas,
                cropX,
                cropY,
                cropSize,
                cropSize,
                0,
                0,
                cropSize,
                cropSize
            );

            const imageData = offscreenCanvas.toDataURL("image/jpeg", 0.85);

            if (!imageData) {
                throw new Error("No se pudo convertir la captura central a Base64");
            }

            const base64String = imageData.split(",")[1];

            if (!base64String) {
                throw new Error("Base64 de la captura central está vacío");
            }

            console.log("  Tamaño del recorte central:", cropSize + "x" + cropSize);
            console.log("  Tamaño del frame recortado:", (base64String.length / 1024).toFixed(2), "KB");
            return base64String;
        } finally {
            // Hacer visible el reticle nuevamente
            if (reticleEntity) {
                reticleEntity.object3D.visible = true;
            }
        }
    } catch (error) {
        console.error("✗ Error al capturar la región central:", error.message);
        throw error;
    }
}

// ============================================================================
// FUNCIÓN: Enviar imagen a Google Gemini 1.5 Flash
// ============================================================================
async function enviarAGemini(imageBase64) {
    /**
     * Esta función realiza una llamada fetch a la API de Google Gemini
     * Envía la imagen en Base64 y recibe una respuesta JSON
     * 
     * Documentación de Gemini API:
     * https://ai.google.dev/api/rest/v1beta/models/generateContent
     */
    
    try {
        const configuracionGemini = obtenerConfiguracionGemini();
        const modelosAProbar = [configuracionGemini.model, ...GEMINI_FALLBACK_MODELS.filter((modelo) => modelo !== configuracionGemini.model)];
        const geminiApiBase = "https://generativelanguage.googleapis.com/v1beta/models";

        // Construir el payload (cuerpo de la solicitud)
        // Gemini acepta múltiples formatos: base64, text, url, etc.
        const payload = {
            systemInstruction: {
                parts: [
                    {
                        text: SYSTEM_PROMPT
                    }
                ]
            },
            contents: [
                {
                    role: "user",
                    parts: [
                        {
                            // Enviar la imagen en Base64
                            inline_data: {
                                mime_type: "image/jpeg",
                                data: imageBase64
                            }
                        },
                        {
                            // Prompt adicional al usuario
                            text: "Analiza la imagen y responde en JSON exactamente como se especifica."
                        }
                    ]
                }
            ],
            // Configuración del modelo
            generation_config: {
                temperature: 0.7,        // Cuán creativo es (0-2)
                top_p: 0.95,            // Diversidad de respuesta
                top_k: 40,              // Top-k sampling
                max_output_tokens: 500,  // Máximo tokens en respuesta
                responseMimeType: "application/json"
            }
        };
        
        let respuesta = null;
        let ultimoErrorHttp = null;

        for (const modelo of modelosAProbar) {
            const geminiApiUrl = `${geminiApiBase}/${modelo}:generateContent`;

            // Realizar la solicitud POST a la API de Gemini
            respuesta = await fetch(`${geminiApiUrl}?key=${configuracionGemini.apiKey}`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(payload)
            });

            console.log("🌐 Respuesta HTTP Gemini:", respuesta.status, respuesta.statusText, "modelo:", modelo);
            await reportarTerminal("gemini_http", {
                status: respuesta.status,
                statusText: respuesta.statusText,
                model: modelo
            });

            if (respuesta.ok) {
                if (modelo !== configuracionGemini.model) {
                    guardarConfiguracionGemini({ model: modelo });
                }
                break;
            }

            let errorData = {};
            try {
                errorData = await respuesta.json();
            } catch (parseHttpError) {
                errorData = { error: { message: `HTTP ${respuesta.status}` } };
            }

            ultimoErrorHttp = { respuesta, errorData, modelo };

            if (respuesta.status !== 404) {
                break;
            }
        }

        // Verificar si la solicitud fue exitosa
        if (!respuesta || !respuesta.ok) {
            const errorData = ultimoErrorHttp ? ultimoErrorHttp.errorData : { error: { message: "Sin respuesta de Gemini" } };
            const status = ultimoErrorHttp && ultimoErrorHttp.respuesta ? ultimoErrorHttp.respuesta.status : 500;
            console.error("✗ Error HTTP de Gemini:", errorData);
            await reportarTerminal("gemini_error", {
                status,
                error: errorData
            });

            if (status === 429) {
                throw new Error(
                    "Gemini devolvió 429: la cuota de este proyecto o modelo está agotada o no tiene billing activo. " +
                    "Si quieres que vuelva a funcionar mañana, necesitas una clave/proyecto con cuota real o un plan pagado; " +
                    "el cambio de modelo solo ayuda si ese otro modelo sí tiene cuota disponible. " +
                    `Detalle: ${errorData?.error?.message || "sin detalle"}`
                );
            }

            throw new Error(`Error Gemini (${status}): ${errorData?.error?.message || "sin detalle"}`);
        }
        
        // Parsear la respuesta JSON
        const datos = await respuesta.json();
        console.log("🧾 Respuesta cruda de Gemini:", datos);
        await reportarTerminal("gemini_raw", datos);
        
        // Extraer el texto de la respuesta
        const textoRespuesta = datos.candidates[0].content.parts[0].text;
        console.log("🧵 Texto de Gemini:", textoRespuesta);
        
        // Intentar parsear como JSON
        // La IA debería devolver un JSON con formato: {"objeto": "...", "dato_curioso": "..."}
        try {
            // Buscar JSON en la respuesta (a veces la IA añade texto extra)
            const jsonMatch = textoRespuesta.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                const jsonRespuesta = JSON.parse(jsonMatch[0]);
                console.log("✅ JSON parseado correctamente:", jsonRespuesta);
                return jsonRespuesta;
            }
        } catch (parseError) {
            console.warn("⚠️ No se pudo parsear JSON, usando respuesta de texto");
            await reportarTerminal("gemini_parse_warning", {
                message: parseError.message,
                rawText: textoRespuesta
            });
        }
        
        // Si no es JSON válido, crear un objeto con la respuesta de texto
        return {
            objeto: "Objeto identificado",
            dato_curioso: textoRespuesta
        };
        
    } catch (error) {
        console.error("✗ Error al comunicarse con Gemini:", error);
        await reportarTerminal("gemini_exception", {
            message: error.message,
            stack: error.stack
        });
        throw error;
    }
}

// ============================================================================
// FUNCIÓN: Crear etiqueta 3D flotante
// ============================================================================
function crearEtiqueta3D(datos, anclaje = null) {
    /**
     * Crea dinámicamente una entidad de A-Frame con texto 3D
     * que flota frente al usuario mostrando la respuesta de Gemini
     * 
     * Parámetros:
     * - objeto: nombre del objeto identificado
     * - dato_curioso: información adicional sobre el objeto
     */
    
    try {
        // Generar ID único para la etiqueta
        const labelId = "label-" + Date.now();
        
        // Crear contenedor que se mueve con la cámara (anclado a ella)
        const labelEntity = document.createElement("a-entity");
        labelEntity.setAttribute("id", labelId);
        
        // Si no hay anclaje (resultado normal), usar esquina fija a la cámara
        if (!anclaje) {
            labelEntity.setAttribute("position", `${LABEL_CORNER_X} ${LABEL_CORNER_Y} ${LABEL_CORNER_Z}`);
            labelEntity.setAttribute("rotation", "0 0 0");
            
            // Añadir directamente dentro de la cámara para que se mueva con ella
            const aCamera = document.querySelector("a-camera");
            if (aCamera) {
                aCamera.appendChild(labelEntity);
            } else if (camera && camera.appendChild) {
                camera.appendChild(labelEntity);
            } else {
                labelsContainer.appendChild(labelEntity);
            }
        } else {
            // Para objetos anclados, usar la posición calculada
            const posicionBase = obtenerPosicionEtiqueta(anclaje);
            labelEntity.setAttribute("position", `${posicionBase.x} ${posicionBase.y} ${posicionBase.z}`);
            labelEntity.setAttribute("look-at", "[camera]");
            labelsContainer.appendChild(labelEntity);
        }
        
        // === FONDO VISUAL (rectángulo pequeño, similar al puntero) ===
        const bgBox = document.createElement("a-box");
        bgBox.setAttribute("width", "0.5");
        bgBox.setAttribute("height", "0.35");
        bgBox.setAttribute("depth", "0.1");
        bgBox.setAttribute("color", "#0a1a3a");
        bgBox.setAttribute("material", {
            color: "#0a1a3a",
            opacity: 0.85,
            transparent: true,
            emissive: "#002244",
            emissiveIntensity: 0.3
        });
        labelEntity.appendChild(bgBox);
        
        // === BORDE BRILLANTE ===
        const border = document.createElement("a-box");
        border.setAttribute("width", "0.55");
        border.setAttribute("height", "0.4");
        border.setAttribute("depth", "0.05");
        border.setAttribute("color", "#00ff88");
        border.setAttribute("material", {
            color: "#00ff88",
            opacity: 0.6,
            transparent: true,
            emissive: "#00cc66",
            emissiveIntensity: 0.8
        });
        labelEntity.appendChild(border);
        
        // === TEXTO (objeto y dato curioso) ===
        const textoCompleto = `${datos.objeto}\n${datos.dato_curioso}`;
        
        const textEntity = document.createElement("a-text");
        textEntity.setAttribute("value", textoCompleto);
        textEntity.setAttribute("align", "center");
        textEntity.setAttribute("anchor", "center");
        textEntity.setAttribute("wrapCount", "10");
        textEntity.setAttribute("color", "#00ffff");
        textEntity.setAttribute("font", "roboto");
        textEntity.setAttribute("fontSize", LABEL_TEXT_SIZE);
        textEntity.setAttribute("position", "0 0 0.15");
        textEntity.setAttribute("material", {
            color: "#00ffff",
            emissive: "#0088ff",
            emissiveIntensity: 0.5
        });
        labelEntity.appendChild(textEntity);
        
        // La entidad ya fue añadida al contenedor apropiado en la sección anterior
        
        // Guardar referencia a la etiqueta actual si está anclada a la cámara
        if (!anclaje) {
            etiquetaActualEntity = labelEntity;
        }
        
        
        // === ANIMACIÓN: Aparición ===
        const animFadeIn = document.createElement("a-animation");
        animFadeIn.setAttribute("attribute", "material.opacity");
        animFadeIn.setAttribute("from", "0");
        animFadeIn.setAttribute("to", "0.85");
        animFadeIn.setAttribute("dur", "400");
        animFadeIn.setAttribute("easing", "easeOutQuad");
        bgBox.appendChild(animFadeIn);
        
        // === ANIMACIÓN: Rotación suave ===
        const animRotation = document.createElement("a-animation");
        animRotation.setAttribute("attribute", "rotation");
        animRotation.setAttribute("from", "0 -20 0");
        animRotation.setAttribute("to", "0 20 0");
        animRotation.setAttribute("dur", "3000");
        animRotation.setAttribute("direction", "alternate");
        animRotation.setAttribute("easing", "easeInOutSine");
        animRotation.setAttribute("loop", "true");
        labelEntity.appendChild(animRotation);
        
        // === ANIMACIÓN: Bobbing (flotación) ===
        const animBob = document.createElement("a-animation");
        animBob.setAttribute("attribute", "position");
        animBob.setAttribute("from", `${posicionBase.x} ${posicionBase.y} ${posicionBase.z}`);
        animBob.setAttribute("to", `${posicionBase.x} ${posicionBase.y + 0.12} ${posicionBase.z}`);
        animBob.setAttribute("dur", "2000");
        animBob.setAttribute("direction", "alternate");
        animBob.setAttribute("easing", "easeInOutSine");
        animBob.setAttribute("loop", "true");
        labelEntity.appendChild(animBob);
        
        // === ELIMINAR DESPUÉS DE DURACIÓN ===
        setTimeout(() => {
            // Animar la desaparición
            const animFadeOut = document.createElement("a-animation");
            animFadeOut.setAttribute("attribute", "material.opacity");
            animFadeOut.setAttribute("from", "0.85");
            animFadeOut.setAttribute("to", "0");
            animFadeOut.setAttribute("dur", "600");
            animFadeOut.setAttribute("easing", "easeInQuad");
            
            animFadeOut.addEventListener("animationend", () => {
                labelEntity.remove();
                console.log("✓ Etiqueta removida:", labelId);
            });
            
            bgBox.appendChild(animFadeOut);
            
        }, LABEL_DURATION);
        
    } catch (error) {
        console.error("✗ Error al crear etiqueta 3D:", error);
        // No llamar a mostrarMensajeError para evitar loop infinito
    }
}

// ============================================================================
// FUNCIÓN: Mostrar mensaje de análisis en progreso
// ============================================================================
function mostrarMensajeAnalizado(titulo, mensaje) {
    /**
     * Muestra o reemplaza el mensaje de análisis mientras Gemini procesa.
     * Reutiliza la etiqueta actual si existe, o crea una nueva.
     */
    
    // Eliminar etiqueta anterior si existe
    if (etiquetaActualEntity) {
        etiquetaActualEntity.remove();
        etiquetaActualEntity = null;
    }
    
    // Crear nueva etiqueta con el mensaje de análisis
    crearEtiqueta3D({
        objeto: titulo,
        dato_curioso: mensaje
    });
}

function obtenerPosicionEtiqueta(anclaje) {
    // Esta función ahora solo se usa para objetos anclados
    // Para etiquetas de esquina, se usa LABEL_CORNER_* en crearEtiqueta3D
    const centro = anclaje.center || anclaje.point || new THREE.Vector3();
    const tamanoY = anclaje.size ? anclaje.size.y : 0;
    const offsetY = Math.max(0.18, tamanoY * 0.5 + 0.12);

    return {
        x: centro.x,
        y: centro.y + offsetY,
        z: centro.z
    };
}

// ============================================================================
// FUNCIÓN: Mostrar mensaje de error
// ============================================================================
function mostrarMensajeError(mensaje) {
    /**
     * Crea una etiqueta 3D con el mensaje de error
     * para que el usuario pueda verlo en el headset
     */
    
    crearEtiqueta3D({
        objeto: "⚠️ ERROR",
        dato_curioso: mensaje
    });
}

// ============================================================================
// FUNCIÓN: Mostrar mensaje informativo
// ============================================================================
function mostrarMensajeInfo(mensaje) {
    /**
     * Crea una etiqueta 3D con información
     */
    
    crearEtiqueta3D({
        objeto: "ℹ️ INFO",
        dato_curioso: mensaje
    });
}

function setEstadoAnalisis(analizando, mensaje) {
    if (analysisStatusElement) {
        analysisStatusElement.textContent = mensaje;
        analysisStatusElement.className = analizando ? "status-active" : "status-inactive";
    }

    if (analysisBannerElement) {
        analysisBannerElement.classList.toggle("is-visible", analizando);
    }

    if (analysisBannerTextElement) {
        analysisBannerTextElement.textContent = mensaje;
    }
}

function actualizarPanelDepuracion(mensaje) {
    if (debugFeedElement) {
        const time = new Date().toLocaleTimeString();
        debugFeedElement.textContent = `[${time}] ${mensaje}`;
    }
}

async function reportarTerminal(evento, data = {}) {
    try {
        terminalLogReady = true;
        const payload = {
            event: evento,
            timestamp: new Date().toISOString(),
            data
        };

        console.log(`[PIPELINE ${evento}]`, data);

        const body = JSON.stringify(payload);
        const endpoint = "/api/log";

        if (navigator.sendBeacon) {
            const beaconOk = navigator.sendBeacon(endpoint, new Blob([body], { type: "application/json" }));
            if (beaconOk) {
                return;
            }
        }

        await fetch(endpoint, {
            method: "POST",
            headers: {
                "Content-Type": "text/plain;charset=UTF-8"
            },
            body,
            keepalive: true
        });
    } catch (error) {
        terminalLogReady = false;
        console.warn("⚠️ No se pudo enviar log al servidor:", error.message);
        console.warn("⚠️ La página sigue mostrando logs en consola, pero el terminal no recibió el POST /api/log");
    }
}

// ============================================================================
// FUNCIÓN: Salida de depuración en consola
// ============================================================================
    console.log(`
╔════════════════════════════════════════════════════════════╗
║     PROTOTIPO MR INMERSIVO - Meta Quest 3S + Gemini       ║
║              ✓ LISTA PARA USAR                            ║
╠════════════════════════════════════════════════════════════╣
║                                                            ║
║  ✓ A-Frame instalado automáticamente desde CDN           ║
║  ✓ Retícula brillante visible en el centro                ║
║  ✓ Escena limpia y transparente                           ║
║  ✓ Transparencia del canvas activada                      ║
║  ✓ Lista para passthrough / vista real                    ║
║                                                            ║
║  🌐 ACCESO:                                               ║
║  - Desktop: http://localhost:5000                         ║
║  - Meta Quest: http://172.25.33.194:5000                 ║
║                                                            ║
║  🎮 CONTROLES:                                            ║
║  - Desktop: Click izquierdo o ESPACIO                     ║
║  - Meta Quest: Trigger del control                        ║
║                                                            ║
║  📊 QUÉ DEBERÍAS VER:                                     ║
║  1. Retícula verde/cian pulsante en el centro             ║
║  2. Fondo transparente, sin cubos de prueba               ║
║  3. La vista real del visor si el navegador soporta passthrough ║
║  4. Si NO ves nada → abre consola (F12) para errores     ║
║                                                            ║
║  🔧 DEBUGGING:                                            ║
║  Abre Consola (F12) y verás:                             ║
║  - Versión de A-Frame                                     ║
║  - Información del canvas                                 ║
║  - Número de objetos en escena                            ║
║  - Estado de VR                                           ║
║                                                            ║
║  ⚠️ SI VES PANTALLA NEGRA:                                ║
║  1. Verifica que la consola NO tiene errores              ║
║  2. Asegúrate de estar en la misma red WiFi             ║
║  3. Intenta recargar la página (F5)                      ║
║  4. En Quest: Intenta entrar en VR mode (botón)          ║
║                                                            ║
║  Gemini: ${obtenerConfiguracionGemini().model} | API Key: ${obtenerConfiguracionGemini().apiKey ? "✓ CONFIGURADA" : "✗ NO CONFIGURADA"}                                    ║
║                                                            ║
╚════════════════════════════════════════════════════════════╝
`);
