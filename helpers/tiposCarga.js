import { open } from 'node:fs/promises';
import { fileTypeFromFile } from 'file-type';

// Lista positiva: nunca habilitar código o ejecutables por un MIME enviado por el cliente.
export const tiposAdicionales = {
    dwg: ['image/vnd.dwg'], dxf: ['image/vnd.dxf'],
    mp4: ['video/mp4'], mov: ['video/quicktime'], m4v: ['video/x-m4v', 'video/mp4'],
    webm: ['video/webm'], mkv: ['video/x-matroska'], avi: ['video/vnd.avi', 'video/x-msvideo'],
    mpeg: ['video/mpeg'], mpg: ['video/mpeg'],
    mp3: ['audio/mpeg'], wav: ['audio/wav', 'audio/x-wav'], flac: ['audio/flac'],
    ogg: ['audio/ogg'], opus: ['audio/ogg'], m4a: ['audio/x-m4a', 'audio/mp4'],
    gif: ['image/gif'], webp: ['image/webp'], avif: ['image/avif'],
    tif: ['image/tiff'], tiff: ['image/tiff'], bmp: ['image/bmp'],
    heic: ['image/heic'], heif: ['image/heif'],
    pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    odt: ['application/vnd.oasis.opendocument.text'],
    ods: ['application/vnd.oasis.opendocument.spreadsheet'],
    odp: ['application/vnd.oasis.opendocument.presentation'],
    epub: ['application/epub+zip'], rtf: ['application/rtf'],
};

export const extensionBloqueada = (extension) => /^(html?|xhtml|css|[cm]?jsx?|tsx?|vue|svelte|php\d*|phtml|py[co]?|rb|pl|sh|bash|ps1|bat|cmd|exe|dll|com|msi|scr|jar|class|c|cpp|h|cs|java|go|rs|sql|svg|xml|wasm|vbs|hta|lnk)$/i.test(extension);

export async function detectarTipoCarga(path, extension) {
    if (extension === 'dwg' || extension === 'dxf') {
        const handle = await open(path, 'r');
        try {
            const buffer = Buffer.alloc(4096);
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
            const header = buffer.subarray(0, bytesRead).toString('latin1');
            if (extension === 'dwg' && /^AC10\d{2}/.test(header)) return { mime: 'image/vnd.dwg' };
            if (extension === 'dxf' && (header.startsWith('AutoCAD Binary DXF\r\n\x1a\0') || /^\s*0\s*\r?\nSECTION\s*\r?\n\s*2\s*\r?\n(?:HEADER|ENTITIES|TABLES|BLOCKS|CLASSES)\s*\r?\n/.test(header))) return { mime: 'image/vnd.dxf' };
            return undefined;
        } finally { await handle.close(); }
    }
    return fileTypeFromFile(path);
}
