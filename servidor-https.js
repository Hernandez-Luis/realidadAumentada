// Servidor HTTPS para MR con certificado local (PEM) o mkcert
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const PORT = 5000;
const DIR = __dirname;
const keyPath = path.join(DIR, 'key.pem');
const certPath = path.join(DIR, 'cert.pem');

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

function obtenerIPsLocales() {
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

function mkcertDisponible() {
    const result = spawnSync('where', ['mkcert'], {
        cwd: DIR,
        stdio: 'pipe',
        encoding: 'utf8'
    });

    return result.status === 0;
}

// Crear certificado local si no existe
function crearCertificadoLocal(hosts) {
    if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
        return;
    }

    if (mkcertDisponible()) {
        console.log('🔐 Generando certificado confiable con mkcert...');
        const installResult = spawnSync('mkcert', ['-install'], {
            cwd: DIR,
            stdio: 'pipe',
            encoding: 'utf8'
        });

        if (installResult.status !== 0) {
            console.warn('⚠️ mkcert -install devolvió un error, continuaré intentándolo.');
        }

        const args = ['-key-file', keyPath, '-cert-file', certPath, ...hosts];
        const generateResult = spawnSync('mkcert', args, {
            cwd: DIR,
            stdio: 'pipe',
            encoding: 'utf8'
        });

        if (generateResult.status !== 0) {
            throw new Error((generateResult.stderr || generateResult.stdout || 'No se pudo generar el certificado con mkcert').trim());
        }

        console.log('✓ Certificado mkcert creado exitosamente');
        return;
    }

    throw new Error(
        'No existen key.pem/cert.pem y mkcert no está instalado. ' +
        'Instala mkcert para quitar el aviso HTTPS: https://github.com/FiloSottile/mkcert'
    );
}

const localIPs = obtenerIPsLocales();
const ipQuest = localIPs[0] || '192.168.x.x';

// Crear certificado
crearCertificadoLocal(['localhost', '127.0.0.1', ipQuest]);

// Crear servidor HTTPS
const options = {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath)
};

const server = https.createServer(options, (req, res) => {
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
                res.end('Archivo no encontrado');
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
});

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

server.listen(PORT, '0.0.0.0', () => {
    const localIPs = getLocalIPs();
    const ipQuest = localIPs[0] || '192.168.x.x';
    
    console.log(`
╔════════════════════════════════════════════════════════════╗
║          🚀 SERVIDOR HTTPS MR EJECUTANDO                  ║
║              PASSTHROUGH READY                             ║
╠════════════════════════════════════════════════════════════╣
║                                                            ║
║  🔒 HTTPS HABILITADO (requerido para WebXR)              ║
║                                                            ║
║  En DESKTOP (navegador):                                  ║
║  https://localhost:${PORT}                                 ║
║                                                            ║
║  En META QUEST 3S (navegador):                            ║
║  https://${ipQuest}:${PORT}                                 ║
║                                                            ║
║  ⚠️  Si el navegador sigue marcando inseguro, usa mkcert   ║
║  mkcert instala una CA local confiable para tu navegador   ║
║                                                            ║
║  🌍 PASSTHROUGH:                                          ║
║  Deberías ver el mundo real a través del visor            ║
║  (retícula verde + vista de tu entorno)                   ║
║                                                            ║
║  🎮 PRUEBA:                                               ║
║  Haz click/trigger para capturar objeto                   ║
║  La respuesta aparecerá en etiqueta 3D verde             ║
║                                                            ║
║  Presiona Ctrl+C para detener                            ║
║                                                            ║
╚════════════════════════════════════════════════════════════╝
    `);
});

server.on('error', (err) => {
    console.error('❌ Error del servidor:', err.message);
});
