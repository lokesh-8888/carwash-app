/**
 * File: apps-script/Photos.gs
 * Purpose: Private Google Drive photo upload, retrieval, and 90-day cleanup
 * Owning phase: Phase 0 spike (v0.0.1), Phase 1 auth (v0.0.2), Phase 6 cleanup (v0.0.7)
 * Rule: Keep Drive files private (never anyone-with-link); reject >300 KB (N-1, S-11); enforce role/customer scoping on getPhoto.
 */

var MAX_PHOTO_BYTES = 300 * 1024;

function handleUploadPhoto(actor, payload) {
  return uploadPrivateJpegPhoto(payload.base64, payload.fileName, payload.folderMonth);
}

function uploadPrivateJpegPhoto(base64Input, fileNameInput, folderMonthInput) {
  var rawBase64 = String(base64Input || '').trim();
  if (!rawBase64) {
    throw new AppError_('BAD_REQUEST', 'Missing base64 image data.', false);
  }

  var commaIdx = rawBase64.indexOf(',');
  if (commaIdx !== -1 && rawBase64.slice(0, commaIdx).indexOf('base64') !== -1) {
    rawBase64 = rawBase64.slice(commaIdx + 1);
  }

  var bytes = Utilities.base64Decode(rawBase64);
  if (bytes.length > MAX_PHOTO_BYTES) {
    throw new AppError_('BAD_REQUEST', 'Photo exceeds 300 KB limit.', false);
  }

  var folderMonth = String(folderMonthInput || '').trim();
  if (!/^\d{4}-\d{2}$/.test(folderMonth)) {
    throw new AppError_('BAD_REQUEST', 'folderMonth must be in YYYY-MM format.', false);
  }

  var fileName = String(fileNameInput || 'wash-photo.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!/\.jpe?g$/i.test(fileName)) {
    fileName += '.jpg';
  }

  var folder = getOrCreatePhotoFolder_(folderMonth);
  var blob = Utilities.newBlob(bytes, 'image/jpeg', fileName);
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);

  return {
    fileId: file.getId(),
    sizeBytes: bytes.length
  };
}

function trashDriveFile_(fileId) {
  if (!fileId) return;
  try {
    DriveApp.getFileById(fileId).setTrashed(true);
  } catch (e) {
    // Ignore cleanup error
  }
}

function handleGetPhoto(actor, payload) {
  var fileId = String(payload.fileId || '').trim();
  if (!fileId) {
    throw new AppError_('BAD_REQUEST', 'Missing fileId.', false);
  }

  // Verify fileId is referenced in Washes and enforce customer ownership (S-10, S-11, S-17)
  var washes = readTable('Washes', { useCache: false });
  var matchedWash = null;
  for (var i = 0; i < washes.length; i++) {
    if (String(washes[i].photo_file_id) === fileId) {
      matchedWash = washes[i];
      break;
    }
  }
  if (!matchedWash) {
    throw new AppError_('NOT_FOUND', 'Photo not found.', false);
  }
  if (actor.role === 'customer' && String(matchedWash.customer_id) !== String(actor.id)) {
    throw new AppError_('NOT_ALLOWED', 'Not allowed to access this photo.', false);
  }

  var file;
  try {
    file = DriveApp.getFileById(fileId);
  } catch (e) {
    throw new AppError_('NOT_FOUND', 'Photo file not found in Drive.', false);
  }

  var blob = null;
  var isThumbnail = false;
  if (payload.thumbnail === true) {
    blob = file.getThumbnail();
    if (blob) {
      isThumbnail = true;
    }
  }
  if (!blob) {
    blob = file.getBlob();
  }

  var mimeType = blob.getContentType() || 'image/jpeg';
  var bytes = blob.getBytes();
  return {
    fileId: fileId,
    isThumbnail: isThumbnail,
    sizeBytes: bytes.length,
    dataUrl: 'data:' + mimeType + ';base64,' + Utilities.base64Encode(bytes)
  };
}

function getOrCreatePhotoFolder_(folderMonth) {
  var rootFolder = getOrCreateChildFolder_(DriveApp.getRootFolder(), 'CarWash');
  var photosFolder = getOrCreateChildFolder_(rootFolder, 'Photos');
  return getOrCreateChildFolder_(photosFolder, folderMonth);
}

function getOrCreateChildFolder_(parentFolder, name) {
  var iter = parentFolder.getFoldersByName(name);
  if (iter.hasNext()) {
    return iter.next();
  }
  return parentFolder.createFolder(name);
}

