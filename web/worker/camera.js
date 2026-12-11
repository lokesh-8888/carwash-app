/**
 * File: web/worker/camera.js
 * Purpose: On-device canvas photo compression (<=1024px, JPEG 0.6->0.4, <=100 KB target, <=300 KB hard cap)
 * Owning phase: Phase 3 (v0.0.4)
 * Rule: Release canvas/bitmap memory immediately; convert Blob to base64 only at send time.
 */

(function (global) {
  'use strict';

  var MAX_SIDE = 1024;
  var TARGET_BYTES = 100 * 1024;
  var HARD_CAP_BYTES = 300 * 1024;
  var QUALITIES = [0.6, 0.5, 0.45, 0.4];

  function canvasToJpegBlob(canvas, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) reject(new Error('Compression failed.'));
        else resolve(blob);
      }, 'image/jpeg', quality);
    });
  }

  async function decodeImage(file) {
    if (typeof createImageBitmap === 'function') {
      if (file && file.size > 150 * 1024) {
        try {
          var resizedBmp = await createImageBitmap(file, {
            imageOrientation: 'from-image',
            resizeWidth: MAX_SIDE,
            resizeQuality: 'medium'
          });
          return { source: resizedBmp, width: resizedBmp.width, height: resizedBmp.height, isBitmap: true };
        } catch (eResize) {
          // Fallback to unresized createImageBitmap
        }
      }
      try {
        var bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
        return { source: bmp, width: bmp.width, height: bmp.height, isBitmap: true };
      } catch (e) {
        // Fallback to Image + objectURL
      }
    }
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve({ source: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height, isBitmap: false });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Could not decode image.'));
      };
      img.src = url;
    });
  }

  async function compressPhoto(file) {
    var t0 = performance.now();
    var decoded = await decodeImage(file);
    var canvas = document.createElement('canvas');

    try {
      var w = decoded.width;
      var h = decoded.height;
      if (w > MAX_SIDE || h > MAX_SIDE) {
        if (w >= h) {
          h = Math.round((h * MAX_SIDE) / w);
          w = MAX_SIDE;
        } else {
          w = Math.round((w * MAX_SIDE) / h);
          h = MAX_SIDE;
        }
      }
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(decoded.source, 0, 0, w, h);

      var bestBlob = null;
      for (var i = 0; i < QUALITIES.length; i++) {
        bestBlob = await canvasToJpegBlob(canvas, QUALITIES[i]);
        if (bestBlob.size <= TARGET_BYTES) {
          break;
        }
      }

      if (!bestBlob || bestBlob.size > HARD_CAP_BYTES) {
        var err = new Error('Photo exceeds 300 KB limit.');
        err.code = 'PHOTO_TOO_LARGE';
        throw err;
      }

      return {
        blob: bestBlob,
        compressMs: Math.round(performance.now() - t0)
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      if (decoded && decoded.isBitmap && typeof decoded.source.close === 'function') {
        decoded.source.close();
      }
    }
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        resolve(String(reader.result || ''));
      };
      reader.onerror = function () {
        reject(new Error('Could not read photo blob.'));
      };
      reader.readAsDataURL(blob);
    });
  }

  global.WorkerCamera = {
    compressPhoto: compressPhoto,
    blobToBase64: blobToBase64
  };
})(typeof window !== 'undefined' ? window : globalThis);

