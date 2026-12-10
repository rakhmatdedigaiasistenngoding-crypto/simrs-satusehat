/**
 * TestPortalCrypto — Enkripsi & Dekripsi WebCrypto Browser-Side (PBKDF2-SHA256 + AES-256-GCM)
 * Kompatibel penuh dengan amplop `SimrsUatCrypto` (PHP) untuk `master_vault.enc`,
 * `media_vault.enc`, `rpt_*.enc`, dan paket Share Terbatas ber-PIN 6 digit.
 */
(function (global) {
    'use strict';

    function bytesToB64(u8) {
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < u8.length; i += chunk) {
            bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
        }
        return btoa(bin);
    }

    function b64ToBytes(b64) {
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
            out[i] = bin.charCodeAt(i);
        }
        return out;
    }

    function gzipString(str) {
        const u8 = new TextEncoder().encode(str);
        if (typeof global.CompressionStream === 'function') {
            const cs = new global.CompressionStream('gzip');
            const stream = new Blob([u8]).stream().pipeThrough(cs);
            return new Response(stream).arrayBuffer().then((buf) => ({
                bytes: new Uint8Array(buf),
                enc: 'gzip'
            }));
        }
        return Promise.resolve({ bytes: u8, enc: 'plain' });
    }

    function gunzipOrPlain(u8, encMode) {
        if (encMode === 'plain') {
            return Promise.resolve(new TextDecoder('utf-8').decode(u8));
        }
        if (typeof global.DecompressionStream === 'function') {
            const ds = new global.DecompressionStream('gzip');
            const stream = new Blob([u8]).stream().pipeThrough(ds);
            return new Response(stream).arrayBuffer().then((buf) => new TextDecoder('utf-8').decode(buf));
        }
        return Promise.reject(new Error('Browser tidak mendukung DecompressionStream GZIP.'));
    }

    function deriveAesKey(pin, saltBytes, iterations, usages) {
        const normPin = String(pin || '').trim().toUpperCase();
        const enc = new TextEncoder();
        return global.crypto.subtle.importKey('raw', enc.encode(normPin), { name: 'PBKDF2' }, false, ['deriveKey'])
            .then((baseKey) => global.crypto.subtle.deriveKey(
                { name: 'PBKDF2', salt: saltBytes, iterations: iterations, hash: 'SHA-256' },
                baseKey,
                { name: 'AES-GCM', length: 256 },
                false,
                usages
            ));
    }

    function decryptEnvelopeObj(env, pin) {
        if (!global.crypto || !global.crypto.subtle) {
            return Promise.reject(new Error('Web Crypto API tidak tersedia (wajib HTTPS atau http://localhost).'));
        }
        if (!env || !env.salt || !env.iv || !env.ct) {
            return Promise.reject(new Error('Format amplop terenkripsi tidak valid.'));
        }
        const saltBytes = b64ToBytes(env.salt);
        const ivBytes = b64ToBytes(env.iv);
        const ctBytes = b64ToBytes(env.ct);
        const iterations = Number(env.iter || 150000);
        const encMode = env.enc || 'gzip';

        return deriveAesKey(pin, saltBytes, iterations, ['decrypt'])
            .then((aesKey) => global.crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivBytes }, aesKey, ctBytes))
            .then((buf) => gunzipOrPlain(new Uint8Array(buf), encMode))
            .then((jsonStr) => JSON.parse(jsonStr));
    }

    function decryptEncFile(relPath, pin) {
        const sep = relPath.indexOf('?') === -1 ? '?v=' : '&v=';
        return fetch(relPath + sep + Date.now(), { cache: 'no-store' })
            .then((r) => {
                if (!r.ok) throw new Error('Gagal mengunduh berkas terenkripsi (HTTP ' + r.status + ').');
                return r.json();
            })
            .then((env) => decryptEnvelopeObj(env, pin));
    }

    function encryptJsonToEnvelope(payloadObj, pin, metaHint, iterations) {
        if (!global.crypto || !global.crypto.subtle) {
            return Promise.reject(new Error('Web Crypto API tidak tersedia (wajib HTTPS atau http://localhost).'));
        }
        const iter = Number(iterations || 150000);
        const jsonStr = JSON.stringify(payloadObj);
        const saltBytes = global.crypto.getRandomValues(new Uint8Array(16));
        const ivBytes = global.crypto.getRandomValues(new Uint8Array(12));

        return Promise.all([
            gzipString(jsonStr),
            deriveAesKey(pin, saltBytes, iter, ['encrypt'])
        ]).then(([packed, aesKey]) => {
            return global.crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivBytes }, aesKey, packed.bytes)
                .then((cipherBuf) => ({
                    v: 1,
                    kdf: 'PBKDF2-SHA256',
                    iter: iter,
                    alg: 'AES-256-GCM',
                    enc: packed.enc,
                    salt: bytesToB64(saltBytes),
                    iv: bytesToB64(ivBytes),
                    ct: bytesToB64(new Uint8Array(cipherBuf)),
                    meta_hint: metaHint || {}
                }));
        });
    }

    global.TestPortalCrypto = {
        decryptEnvelopeObj: decryptEnvelopeObj,
        decryptEncFile: decryptEncFile,
        encryptJsonToEnvelope: encryptJsonToEnvelope
    };
})(window);
