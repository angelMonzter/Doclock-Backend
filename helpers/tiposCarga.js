import { open } from 'node:fs/promises';
import { fileTypeFromFile } from 'file-type';

// Catálogo descriptivo para filtros y compatibilidad; no autoriza cargas.
export const tiposAdicionales = {
    dwg: ['image/vnd.dwg'],
    dxf: ['image/vnd.dxf'],
    mp4: ['video/mp4'],
    mov: ['video/quicktime'],
    m4v: ['video/x-m4v', 'video/mp4'],
    webm: ['video/webm'],
    mkv: ['video/x-matroska'],
    avi: ['video/vnd.avi', 'video/x-msvideo'],
    mpeg: ['video/mpeg'],
    mpg: ['video/mpeg'],
    mp3: ['audio/mpeg'],
    wav: ['audio/wav', 'audio/x-wav'],
    flac: ['audio/flac'],
    ogg: ['audio/ogg'],
    opus: ['audio/ogg'],
    m4a: ['audio/x-m4a', 'audio/mp4'],
    gif: ['image/gif'],
    webp: ['image/webp'],
    avif: ['image/avif'],
    tif: ['image/tiff'],
    tiff: ['image/tiff'],
    bmp: ['image/bmp'],
    heic: ['image/heic'],
    heif: ['image/heif'],
    pptx: [
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ],
    odt: ['application/vnd.oasis.opendocument.text'],
    ods: ['application/vnd.oasis.opendocument.spreadsheet'],
    odp: ['application/vnd.oasis.opendocument.presentation'],
    epub: ['application/epub+zip'],
    rtf: ['application/rtf'],
};

// Política única publicada por la API. Los comprimidos se guardan sin extraer.
export const extensionesBloqueadas = Object.freeze(
    'html htm xhtml j js mjs cjs jsx ts tsx css scss sass less vue svelte php php3 php4 php5 php7 php8 phtml phar py pyc pyo pyw rb pl pm sh bash zsh fish ps1 psm1 psd1 bat cmd exe dll com msi msp scr jar class c cc cpp cxx h hpp cs java go rs sql wasm vbs vbe wsf wsh hta lnk asp aspx jsp jspx swift kt kts dart lua r rmd ipynb vb fs fsh fsharp scala groovy perl cgi app apk aab deb rpm dmg iso reg inf so dylib bin'.split(
        ' ',
    ),
);
export const extensionBloqueada = (extension) =>
    extensionesBloqueadas.includes(extension.toLowerCase());

export function extensionCarga(nombre) {
    const normalized = nombre
        .normalize('NFKC')
        .trim()
        .replace(/[. ]+$/, '');
    if (
        /[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069:]/u.test(normalized)
    ) {
        throw new Error('Nombre de archivo inválido');
    }
    const parts = normalized.toLowerCase().split('.');
    if (parts.slice(1).some(extensionBloqueada)) {
        throw new Error(
            'No se permiten archivos de código, scripts o ejecutables',
        );
    }
    const extension = parts.length > 1 ? parts.at(-1) : 'dat';
    if (!/^[a-z0-9]{1,10}$/.test(extension)) {
        throw new Error(
            'La extensión debe contener de 1 a 10 letras o números',
        );
    }
    return extension;
}

export async function tipoCargaPermitido(path, nombre) {
    const extension = extensionCarga(nombre);
    const handle = await open(path, 'r');
    try {
        const buffer = Buffer.alloc(8192);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        const header = buffer.subarray(0, bytesRead);
        const text = header
            .toString('utf8')
            .replace(/^\uFEFF/, '')
            .trimStart();
        if (
            header.subarray(0, 2).toString('ascii') === 'MZ' ||
            header
                .subarray(0, 4)
                .equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) ||
            /^#!|^<\?php\b|^<!(?:doctype\s+html)\b|^<html\b|^<script\b/i.test(
                text,
            )
        ) {
            throw new Error(
                'El contenido corresponde a código o un ejecutable no permitido',
            );
        }
    } finally {
        await handle.close();
    }
    const detected = await detectarTipoCarga(path, extension);
    if (extension === 'pdf' && detected?.mime !== 'application/pdf') {
        throw new Error('El contenido no corresponde a un archivo PDF');
    }
    if (
        detected &&
        (extensionBloqueada(detected.ext || '') ||
            [
                'application/x-msdownload',
                'application/x-executable',
                'application/x-elf',
                'application/vnd.microsoft.portable-executable',
                'application/x-mach-binary',
            ].includes(detected.mime))
    ) {
        throw new Error(
            'El contenido corresponde a un ejecutable no permitido',
        );
    }
    return { extension, mime: detected?.mime || 'application/octet-stream' };
}

export async function detectarTipoCarga(path, extension) {
    if (extension === 'dwg' || extension === 'dxf') {
        const handle = await open(path, 'r');
        try {
            const buffer = Buffer.alloc(4096);
            const { bytesRead } = await handle.read(
                buffer,
                0,
                buffer.length,
                0,
            );
            const header = buffer.subarray(0, bytesRead).toString('latin1');
            if (extension === 'dwg' && /^AC10\d{2}/.test(header))
                return { mime: 'image/vnd.dwg' };
            if (
                extension === 'dxf' &&
                (header.startsWith('AutoCAD Binary DXF\r\n\x1a\0') ||
                    /^\s*0\s*\r?\nSECTION\s*\r?\n\s*2\s*\r?\n(?:HEADER|ENTITIES|TABLES|BLOCKS|CLASSES)\s*\r?\n/.test(
                        header,
                    ))
            )
                return { mime: 'image/vnd.dxf' };
            return undefined;
        } finally {
            await handle.close();
        }
    }
    return fileTypeFromFile(path);
}
