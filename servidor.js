// Servidor para Aplicación MR con soporte HTTP
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 5000;
const DIR = __dirname;

// Tipos MIME
const mimeTypes = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.json': 'application/json',
    '.css': 'text/css',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml'
};

// Manejador de requests
const requestHandler = (req, res) => {
    if (req.method === 'OPTIONS' && req.url === '/api/log') {
        res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'content-type'
        });
        res.end();
        return;
    }

    if (req.method === 'POST' && req.url === '/api/log') {
        let body = '';

        console.log('[CLIENT LOG] POST /api/log recibido');

        req.on('data', (chunk) => {
            body += chunk.toString('utf8');
        });

        req.on('end', () => {
            try {
                const payload = JSON.parse(body || '{}');
                const event = payload.event || 'unknown';
                const timestamp = payload.timestamp || new Date().toISOString();
                console.log(`[CLIENT LOG ${timestamp}] ${event}`, payload.data || {});
            } catch (error) {
                console.log('[CLIENT LOG] No se pudo parsear el mensaje:', body);
            }

            res.writeHead(204, {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'POST, OPTIONS',
                'Access-Control-Allow-Headers': 'content-type'
            });
            res.end();
        });

        return;
    }

    let filePath = path.join(DIR, req.url === '/' ? '/index.html' : req.url);
    
    if (!filePath.startsWith(DIR)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Acceso denegado');
        return;
    }
    
    fs.readFile(filePath, (err, data) => {
        if (err) {
            if (err.code === 'ENOENT') {
                res.writeHead(404, { 'Content-Type': 'text/plain' });
                res.end('Archivo no encontrado: ' + filePath);
            } else {
                res.writeHead(500, { 'Content-Type': 'text/plain' });
                res.end('Error del servidor');
            }
            return;
        }
        
        const ext = path.extname(filePath);
        const contentType = mimeTypes[ext] || 'application/octet-stream';
        
        res.writeHead(200, { 
            'Content-Type': contentType,
            'Access-Control-Allow-Origin': '*'
        });
        res.end(data);
    });
};

// Obtener IPs locales
function getLocalIPs() {
    const interfaces = os.networkInterfaces();
    const ips = [];
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                ips.push(iface.address);
            }
        }
    }
    return ips;
}

// Crear servidor HTTP
const server = http.createServer(requestHandler);

server.listen(PORT, '0.0.0.0', () => {
    const localIPs = getLocalIPs();
    const ipQuest = localIPs[0] || '192.168.x.x';
    
    console.log(`
╔════════════════════════════════════════════════════════════╗
║          🚀 SERVIDOR MR EJECUTANDO                        ║
║              PASSTHROUGH READY                             ║
╠════════════════════════════════════════════════════════════╣
║                                                            ║
║  En DESKTOP (navegador):                                  ║
║  http://localhost:${PORT}                                  ║
║                                                            ║
║  En META QUEST 3S (desde tu red WiFi):                   ║
║  http://${ipQuest}:${PORT}                                 ║
║                                                            ║
║  ⚠️ NOTA IMPORTANTE:                                      ║
║  WebXR en Quest puede requirir HTTPS en algunas          ║
║  versiones. Si ves pantalla negra o errores:            ║
║                                                            ║
║  Soluciones:                                              ║
║  1. Trata en https://${ipQuest}:${PORT}                    ║
║  2. O despliega en Vercel/Netlify (con HTTPS)            ║
║  3. O configura HTTPS local con certificado válido       ║
║                                                            ║
║  🌍 PASSTHROUGH:                                          ║
║  Deberías ver el mundo real + retícula verde             ║
║                                                            ║
║  🎮 CONTROLES:                                            ║
║  - Desktop: Click o ESPACIO                               ║
║  - Quest 3S: Trigger del control                          ║
║                                                            ║
║  📋 Abre la consola (F12) para ver logs                   ║
║                                                            ║
║  Presiona Ctrl+C para detener                            ║
║                                                            ║
╚════════════════════════════════════════════════════════════╝
    `);
});

server.on('error', (err) => {
    console.error('❌ Error del servidor:', err.message);
});
