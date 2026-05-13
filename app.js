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
const GEMINI_API_KEY = "AIzaSyD1ZYBVk01L15lOGtX48nyLPM6E03jkjws";

// URL de la API de Google Gemini 1.5 Flash
const GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent";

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
// Valores típicos: 0.5 a 2.0 metros
const LABEL_DISTANCE = 1.0;

// Tamaño del texto en la etiqueta 3D
// Valores típicos: 0.1 a 0.5
const LABEL_TEXT_SIZE = 0.15;

// Duración en milisegundos que la etiqueta permanece visible
// Luego desaparece automáticamente
const LABEL_DURATION = 8000; // 8 segundos

// Altura offset de la etiqueta (cuán arriba/abajo aparece del centro)
// 0.3 = 30cm arriba del centro de visión
const LABEL_VERTICAL_OFFSET = 0.3;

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
        console.log("  Tamaño:", renderer.getSize().width + "x" + renderer.getSize().height);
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
    const reticle = scene.querySelector("#reticle");
    if (reticle) {
        console.log("✓ Retícula encontrada");
        console.log("  Escala:", reticle.getAttribute("scale"));
    } else {
        console.warn("⚠️ Retícula NO encontrada");
    }
    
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
    console.log("Presiona click o ESPACIO para capturar");
    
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
    document.addEventListener("click", () => {
        console.log("👆 Click detectado - iniciando captura...");
        capturarYAnalizar();
    });
    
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
    console.log("  - Trigger de Meta Quest (si aplica)");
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
        const imageBase64 = capturarFrameEnBase64();
        
        if (!imageBase64) {
            console.error("✗ Error al capturar el frame");
            mostrarMensajeError("Error: No se pudo capturar frame");
            procesandoSolicitud = false;
            return;
        }
        
        console.log("✓ Frame capturado:", imageBase64.length, "bytes");
        
        // Paso 2: Validar API Key
        if (!GEMINI_API_KEY || GEMINI_API_KEY === "TU_API_KEY_AQUI") {
            console.error("✗ API Key no configurada");
            mostrarMensajeError("Configura API Key en app.js línea 24");
            procesandoSolicitud = false;
            return;
        }
        
        console.log("✓ API Key válida");
        
        // Paso 3: Enviar a Gemini
        console.log("🚀 Enviando a Gemini 1.5 Flash...");
        const respuesta = await enviarAGemini(imageBase64);
        
        // Paso 4: Procesar respuesta
        if (respuesta) {
            console.log("✓ Respuesta recibida:");
            console.log("  Objeto:", respuesta.objeto);
            console.log("  Dato:", respuesta.dato_curioso);
            crearEtiqueta3D(respuesta, objetivoCentral);
        }
        
        console.log("===== CAPTURA COMPLETADA =====\n");
        
    } catch (error) {
        console.error("✗ Error en el proceso:", error.message);
        console.error("  Stack:", error.stack);
        mostrarMensajeError("Error: " + error.message);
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
        // Construir el payload (cuerpo de la solicitud)
        // Gemini acepta múltiples formatos: base64, text, url, etc.
        const payload = {
            contents: [
                {
                    // System instruction - define el comportamiento de la IA
                    system: SYSTEM_PROMPT,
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
                max_output_tokens: 500  // Máximo tokens en respuesta
            }
        };
        
        // Realizar la solicitud POST a la API de Gemini
        const respuesta = await fetch(`${GEMINI_API_URL}?key=${GEMINI_API_KEY}`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload)
        });
        
        // Verificar si la solicitud fue exitosa
        if (!respuesta.ok) {
            const errorData = await respuesta.json();
            throw new Error(`Error Gemini (${respuesta.status}): ${errorData.error.message}`);
        }
        
        // Parsear la respuesta JSON
        const datos = await respuesta.json();
        
        // Extraer el texto de la respuesta
        const textoRespuesta = datos.candidates[0].content.parts[0].text;
        
        // Intentar parsear como JSON
        // La IA debería devolver un JSON con formato: {"objeto": "...", "dato_curioso": "..."}
        try {
            // Buscar JSON en la respuesta (a veces la IA añade texto extra)
            const jsonMatch = textoRespuesta.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                const jsonRespuesta = JSON.parse(jsonMatch[0]);
                return jsonRespuesta;
            }
        } catch (parseError) {
            console.warn("⚠️ No se pudo parsear JSON, usando respuesta de texto");
        }
        
        // Si no es JSON válido, crear un objeto con la respuesta de texto
        return {
            objeto: "Objeto identificado",
            dato_curioso: textoRespuesta
        };
        
    } catch (error) {
        console.error("✗ Error al comunicarse con Gemini:", error);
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
        
        // Crear contenedor que mira hacia la cámara
        const labelEntity = document.createElement("a-entity");
        labelEntity.setAttribute("id", labelId);
        const posicionBase = obtenerPosicionEtiqueta(anclaje);
        labelEntity.setAttribute("position", `${posicionBase.x} ${posicionBase.y} ${posicionBase.z}`);
        labelEntity.setAttribute("look-at", "[camera]");
        
        // === FONDO VISUAL (rectángulo con borde) ===
        const bgBox = document.createElement("a-box");
        bgBox.setAttribute("width", "2.5");
        bgBox.setAttribute("height", "1.4");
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
        border.setAttribute("width", "2.6");
        border.setAttribute("height", "1.5");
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
        textEntity.setAttribute("wrapCount", "25");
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
        
        // Añadir la entidad al contenedor de etiquetas
        labelsContainer.appendChild(labelEntity);
        
        console.log("✓ Etiqueta 3D creada (inmersiva):", labelId);
        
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
        mostrarMensajeError("Error al mostrar etiqueta");
    }
}

function obtenerPosicionEtiqueta(anclaje) {
    if (!anclaje) {
        return { x: 0, y: LABEL_VERTICAL_OFFSET, z: -LABEL_DISTANCE };
    }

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
║  API Key: ${GEMINI_API_KEY ? "✓ CONFIGURADA" : "✗ NO CONFIGURADA"}                                    ║
║                                                            ║
╚════════════════════════════════════════════════════════════╝
`);
