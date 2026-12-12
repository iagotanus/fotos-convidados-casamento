const FOLDER_ID = "1axKHbvB-YbZdhZV9eKSzpm0oa8jqOjJX";
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];
const GALLERY_CACHE_KEY = "gallery-photo-list-v2";
const GALLERY_CACHE_TTL_SECONDS = 300;
const GALLERY_CACHE_CHUNK_SIZE = 50;
const FACE_INDEX_FORMAT = "wedding-face-index-v1";
const FACE_INDEX_MANIFEST_FORMAT = "wedding-face-index-manifest-v2";
const FACE_INDEX_CHUNK_PREFIX = "wedding-facial-index-chunk-";
const FACE_DESCRIPTOR_LENGTH = 128;
const FACE_MATCH_THRESHOLD = 0.55;
const MAX_FACE_INDEX_CHARS = 9 * 1024 * 1024;

function doGet(e) {
  if (!e || !e.parameter || e.parameter.action !== "list") {
    return HtmlService.createHtmlOutput("Integração de fotos do casamento ativa.");
  }

  const callback = e.parameter.callback || "";
  if (!/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(callback)) {
    return ContentService.createTextOutput("Callback inválido.");
  }

  try {
    const photos = listPhotos_();
    return jsonp_(callback, { success: true, photos: photos });
  } catch (error) {
    console.error(error);
    return jsonp_(callback, {
      success: false,
      error: "Não foi possível acessar a pasta de fotos. Confira o ID e as permissões do Drive."
    });
  }
}

function doPost(e) {
  const action = e && e.parameter ? e.parameter.action : "";
  if (action === "match") {
    return matchFaces_(e);
  }
  if (action === "saveFaceIndex") {
    return saveFaceIndex_(e);
  }
  if (action === "saveFaceIndexChunk") {
    return saveFaceIndexChunk_(e);
  }
  if (action === "saveFaceIndexManifest") {
    return saveFaceIndexManifest_(e);
  }

  const requestId = e && e.parameter ? e.parameter.requestId || "" : "";
  let stage = "validating request";
  console.log("UPLOAD_STARTED " + JSON.stringify({ requestId: requestId }));
  try {
    if (!e || !e.parameter || e.parameter.action !== "upload") {
      throw new Error("Solicitação de envio inválida.");
    }
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) {
      throw new Error("Identificador de envio inválido.");
    }

    const mimeType = e.parameter.mimeType;
    const encodedData = e.parameter.data || "";
    if (ALLOWED_MIME_TYPES.indexOf(mimeType) === -1) {
      throw new Error("Formato de imagem não permitido.");
    }
    if (!encodedData || encodedData.length > Math.ceil(MAX_FILE_BYTES * 4 / 3) + 8) {
      throw new Error("A imagem está vazia ou ultrapassa o limite de 8 MB.");
    }

    const bytes = Utilities.base64Decode(encodedData);
    if (bytes.length > MAX_FILE_BYTES) {
      throw new Error("A imagem ultrapassa o limite de 8 MB.");
    }
    stage = "validating image data";
    if (!hasValidImageSignature_(bytes, mimeType)) {
      throw new Error("O conteúdo do arquivo não corresponde ao formato informado.");
    }

    const filename = sanitizeFilename_(e.parameter.name, mimeType);
    const blob = Utilities.newBlob(bytes, mimeType, filename);
    stage = "opening Drive folder";
    const folder = DriveApp.getFolderById(FOLDER_ID);
    stage = "saving file to Drive";
    const file = folder.createFile(blob);
    try {
      CacheService.getScriptCache().remove(GALLERY_CACHE_KEY);
    } catch (cacheError) {
      console.warn("Could not invalidate gallery cache: " + String(cacheError));
    }
    console.log("UPLOAD_SUCCEEDED " + JSON.stringify({ requestId: requestId, fileId: file.getId() }));
    return uploadResult_(true, "Foto enviada! Obrigado por compartilhar esse momento com a gente.", requestId);
  } catch (error) {
    console.error("UPLOAD_FAILED " + JSON.stringify({
      requestId: requestId,
      stage: stage,
      error: String(error),
      stack: error && error.stack
    }));
    return uploadResult_(false, "Falha ao enviar ("
      + stage
      + "). Confira os registros de execução do Apps Script para ver o detalhe.", requestId);
  }
}

function listPhotos_() {
  const cache = CacheService.getScriptCache();
  const cachedManifest = cache.get(GALLERY_CACHE_KEY);
  if (cachedManifest) {
    try {
      const manifest = JSON.parse(cachedManifest);
      const cachedPhotos = [];
      for (let index = 0; index < manifest.chunkCount; index += 1) {
        const cachedChunk = cache.get(GALLERY_CACHE_KEY + "-" + index);
        if (!cachedChunk) {
          cachedPhotos.length = 0;
          break;
        }
        cachedPhotos.push.apply(cachedPhotos, JSON.parse(cachedChunk));
      }
      if (cachedPhotos.length === manifest.photoCount) {
        return cachedPhotos;
      }
      cache.remove(GALLERY_CACHE_KEY);
    } catch (error) {
      console.warn("Could not read gallery cache: " + String(error));
      cache.remove(GALLERY_CACHE_KEY);
    }
  }

  const files = DriveApp.getFolderById(FOLDER_ID).getFiles();
  const photos = [];
  while (files.hasNext()) {
    const file = files.next();
    if (ALLOWED_MIME_TYPES.indexOf(file.getMimeType()) === -1) {
      continue;
    }
    photos.push({
      id: file.getId(),
      name: file.getName(),
      url: "https://lh3.googleusercontent.com/d/" + encodeURIComponent(file.getId()) + "=w1600",
      updated: file.getLastUpdated().getTime()
    });
  }
  photos.sort(function (a, b) { return b.updated - a.updated; });
  const chunks = {};
  for (let index = 0; index < photos.length; index += GALLERY_CACHE_CHUNK_SIZE) {
    chunks[GALLERY_CACHE_KEY + "-" + Math.floor(index / GALLERY_CACHE_CHUNK_SIZE)] =
      JSON.stringify(photos.slice(index, index + GALLERY_CACHE_CHUNK_SIZE));
  }
  try {
    cache.remove(GALLERY_CACHE_KEY);
    cache.putAll(chunks, GALLERY_CACHE_TTL_SECONDS);
    cache.put(GALLERY_CACHE_KEY, JSON.stringify({
      chunkCount: Math.ceil(photos.length / GALLERY_CACHE_CHUNK_SIZE),
      photoCount: photos.length
    }), GALLERY_CACHE_TTL_SECONDS);
  } catch (error) {
    cache.remove(GALLERY_CACHE_KEY);
    console.warn("Could not cache gallery photos: " + String(error));
  }
  return photos;
}

function initializeFacialIndex() {
  const properties = PropertiesService.getScriptProperties();
  let fileId = properties.getProperty("FACIAL_INDEX_FILE_ID");
  if (!fileId) {
    const file = DriveApp.createFile(
      "wedding-facial-index.json",
      JSON.stringify({
        format: FACE_INDEX_FORMAT,
        version: 1,
        generatedAt: "",
        vectorCount: 0,
        photos: [],
        vectors: ""
      }),
      MimeType.PLAIN_TEXT
    );
    file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    fileId = file.getId();
    properties.setProperty("FACIAL_INDEX_FILE_ID", fileId);
  }

  let adminToken = properties.getProperty("FACIAL_INDEX_ADMIN_TOKEN");
  if (!adminToken) {
    adminToken = Utilities.getUuid() + Utilities.getUuid();
    properties.setProperty("FACIAL_INDEX_ADMIN_TOKEN", adminToken);
  }
  console.log("Private facial-index file ID: " + fileId);
  console.log("Facial-index admin token (keep private): " + adminToken);
}

function matchFaces_(e) {
  const requestId = e && e.parameter ? e.parameter.requestId || "" : "";
  try {
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) {
      throw new Error("Identificador de busca inválido.");
    }

    const descriptorParts = (e.parameter.descriptor || "").split(",");
    if (descriptorParts.length !== FACE_DESCRIPTOR_LENGTH) {
      throw new Error("Descritor facial inválido.");
    }
    const descriptor = descriptorParts.map(function (part) { return Number(part); });
    if (descriptor.some(function (value) { return !isFinite(value); })) {
      throw new Error("Descritor facial inválido.");
    }

    const indexFileId = PropertiesService.getScriptProperties().getProperty("FACIAL_INDEX_FILE_ID");
    if (!indexFileId) {
      return faceIndexResponse_("match", false, "O índice facial ainda não foi configurado.", requestId);
    }

    const index = JSON.parse(DriveApp.getFileById(indexFileId).getBlob().getDataAsString("UTF-8"));
    let chunkReferences;
    if (index.format === FACE_INDEX_MANIFEST_FORMAT) {
      validateFaceIndexManifest_(index, false);
      chunkReferences = index.chunks;
    } else {
      chunkReferences = [null];
    }

    const thresholdSquared = FACE_MATCH_THRESHOLD * FACE_MATCH_THRESHOLD;
    const matches = [];
    const indexedIds = new Set();
    chunkReferences.forEach(function (reference) {
      const faceIndex = reference
        ? readFaceIndexChunk_(reference, false)
        : index;
      validateFaceIndex_(faceIndex, false);
      const vectorBytes = new Uint8Array(
        faceIndex.vectors ? Utilities.base64Decode(faceIndex.vectors) : []
      );
      if (vectorBytes.byteLength !== faceIndex.vectorCount * FACE_DESCRIPTOR_LENGTH * 4) {
        throw new Error("Dados do índice inconsistentes.");
      }
      const vectorView = new DataView(vectorBytes.buffer);
      faceIndex.photos.forEach(function (photo) {
        indexedIds.add(photo.id);
        let bestDistanceSquared = Infinity;
        for (let face = photo.offset; face < photo.offset + photo.count; face += 1) {
          let distanceSquared = 0;
          const vectorOffset = face * FACE_DESCRIPTOR_LENGTH * 4;
          for (let component = 0; component < FACE_DESCRIPTOR_LENGTH; component += 1) {
            const value = vectorView.getFloat32(vectorOffset + component * 4, true);
            const difference = descriptor[component] - value;
            distanceSquared += difference * difference;
          }
          bestDistanceSquared = Math.min(bestDistanceSquared, distanceSquared);
        }
        if (bestDistanceSquared < thresholdSquared) {
          matches.push({ id: photo.id, distance: Math.sqrt(bestDistanceSquared) });
        }
      });
    });
    matches.sort(function (first, second) { return first.distance - second.distance; });

    const unindexedPhotoCount = listPhotos_().reduce(function (count, photo) {
      return count + (indexedIds.has(photo.id) ? 0 : 1);
    }, 0);
    return faceIndexResponse_("match", true, "", requestId, {
      matches: matches,
      unindexedPhotoCount: unindexedPhotoCount
    });
  } catch (error) {
    console.error("FACE_MATCH_FAILED " + String(error));
    return faceIndexResponse_(
      "match",
      false,
      "Não foi possível consultar o índice facial. Confira a implantação e as permissões do Apps Script.",
      requestId
    );
  }
}

function saveFaceIndex_(e) {
  const requestId = e && e.parameter ? e.parameter.requestId || "" : "";
  try {
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) {
      throw new Error("Identificador de atualização inválido.");
    }

    const properties = PropertiesService.getScriptProperties();
    const expectedToken = properties.getProperty("FACIAL_INDEX_ADMIN_TOKEN");
    if (!expectedToken || e.parameter.adminToken !== expectedToken) {
      return faceIndexResponse_("index-save", false, "Token administrativo inválido.", requestId);
    }

    const indexJson = e.parameter.index || "";
    if (!indexJson || indexJson.length > MAX_FACE_INDEX_CHARS) {
      throw new Error("Arquivo de índice vazio ou grande demais.");
    }
    const index = JSON.parse(indexJson);
    validateFaceIndex_(index);

    const indexFileId = properties.getProperty("FACIAL_INDEX_FILE_ID");
    if (!indexFileId) {
      throw new Error("Arquivo de índice privado não configurado.");
    }
    DriveApp.getFileById(indexFileId).setContent(indexJson);
    return faceIndexResponse_("index-save", true, "Índice facial salvo no Drive privado.", requestId);
  } catch (error) {
    console.error("FACE_INDEX_SAVE_FAILED " + JSON.stringify({
      requestId: requestId,
      error: String(error),
      stack: error && error.stack
    }));
    return faceIndexResponse_(
      "index-save",
      false,
      "Não foi possível salvar o índice. Confira a configuração e tente novamente.",
      requestId
    );
  }
}

function saveFaceIndexChunk_(e) {
  const requestId = e && e.parameter ? e.parameter.requestId || "" : "";
  try {
    validateFaceIndexAdminRequest_(e, requestId);
    const chunkJson = e.parameter.indexChunk || "";
    if (!chunkJson || chunkJson.length > MAX_FACE_INDEX_CHARS) {
      throw new Error("Parte do índice vazia ou grande demais.");
    }
    const chunk = JSON.parse(chunkJson);
    validateFaceIndex_(chunk);

    const file = DriveApp.createFile(
      FACE_INDEX_CHUNK_PREFIX + requestId + ".json",
      chunkJson,
      MimeType.PLAIN_TEXT
    );
    file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    return faceIndexResponse_("index-save-chunk", true, "Parte do índice salva.", requestId, {
      fileId: file.getId()
    });
  } catch (error) {
    console.error("FACE_INDEX_CHUNK_SAVE_FAILED " + JSON.stringify({
      requestId: requestId,
      error: String(error),
      stack: error && error.stack
    }));
    return faceIndexResponse_("index-save-chunk", false, "Não foi possível salvar uma parte do índice.", requestId);
  }
}

function saveFaceIndexManifest_(e) {
  const requestId = e && e.parameter ? e.parameter.requestId || "" : "";
  try {
    validateFaceIndexAdminRequest_(e, requestId);
    const manifestJson = e.parameter.manifest || "";
    if (!manifestJson || manifestJson.length > MAX_FACE_INDEX_CHARS) {
      throw new Error("Manifesto do índice vazio ou grande demais.");
    }
    const manifest = JSON.parse(manifestJson);
    validateFaceIndexManifest_(manifest, true);

    const indexFileId = PropertiesService.getScriptProperties().getProperty("FACIAL_INDEX_FILE_ID");
    if (!indexFileId) {
      throw new Error("Arquivo de índice privado não configurado.");
    }
    const indexFile = DriveApp.getFileById(indexFileId);
    const previousManifest = JSON.parse(indexFile.getBlob().getDataAsString("UTF-8"));
    indexFile.setContent(manifestJson);
    if (previousManifest.format === FACE_INDEX_MANIFEST_FORMAT) {
      previousManifest.chunks.forEach(function (chunk) {
        try {
          DriveApp.getFileById(chunk.fileId).setTrashed(true);
        } catch (cleanupError) {
          console.warn("Could not remove previous facial-index chunk: " + String(cleanupError));
        }
      });
    }
    return faceIndexResponse_("index-save-manifest", true, "Índice facial salvo no Drive privado.", requestId);
  } catch (error) {
    console.error("FACE_INDEX_MANIFEST_SAVE_FAILED " + JSON.stringify({
      requestId: requestId,
      error: String(error),
      stack: error && error.stack
    }));
    return faceIndexResponse_(
      "index-save-manifest",
      false,
      "Não foi possível salvar o índice. Confira a configuração e tente novamente.",
      requestId
    );
  }
}

function validateFaceIndexAdminRequest_(e, requestId) {
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) {
    throw new Error("Identificador de atualização inválido.");
  }
  const expectedToken = PropertiesService.getScriptProperties().getProperty("FACIAL_INDEX_ADMIN_TOKEN");
  if (!expectedToken || e.parameter.adminToken !== expectedToken) {
    throw new Error("Token administrativo inválido.");
  }
}

function readFaceIndexChunk_(reference, validateVectors) {
  if (
    !reference
    || typeof reference.fileId !== "string"
    || !/^[A-Za-z0-9_-]+$/.test(reference.fileId)
  ) {
    throw new Error("Referência de parte do índice inválida.");
  }
  const file = DriveApp.getFileById(reference.fileId);
  if (file.isTrashed() || file.getName().indexOf(FACE_INDEX_CHUNK_PREFIX) !== 0) {
    throw new Error("Arquivo de parte do índice inválido.");
  }
  const chunk = JSON.parse(file.getBlob().getDataAsString("UTF-8"));
  validateFaceIndex_(chunk, validateVectors);
  if (
    chunk.photos.length !== reference.photoCount
    || chunk.vectorCount !== reference.vectorCount
  ) {
    throw new Error("Os dados da parte do índice não correspondem ao manifesto.");
  }
  return chunk;
}

function validateFaceIndexManifest_(manifest, validateChunks) {
  if (
    !manifest
    || manifest.format !== FACE_INDEX_MANIFEST_FORMAT
    || manifest.version !== 2
    || !Array.isArray(manifest.chunks)
    || manifest.chunks.length === 0
  ) {
    throw new Error("Manifesto de índice inválido.");
  }
  const seenFileIds = new Set();
  const seenPhotoIds = new Set();
  manifest.chunks.forEach(function (reference) {
    if (
      !reference
      || typeof reference.fileId !== "string"
      || !/^[A-Za-z0-9_-]+$/.test(reference.fileId)
      || seenFileIds.has(reference.fileId)
      || !Number.isInteger(reference.photoCount)
      || reference.photoCount < 0
      || !Number.isInteger(reference.vectorCount)
      || reference.vectorCount < 0
    ) {
      throw new Error("Lista de partes do índice inválida.");
    }
    seenFileIds.add(reference.fileId);
    if (validateChunks) {
      const chunk = readFaceIndexChunk_(reference, true);
      chunk.photos.forEach(function (photo) {
        if (seenPhotoIds.has(photo.id)) {
          throw new Error("Uma foto aparece mais de uma vez no índice.");
        }
        seenPhotoIds.add(photo.id);
      });
    }
  });
}

function validateFaceIndex_(index, validateVectors) {
  if (
    !index
    || index.format !== FACE_INDEX_FORMAT
    || index.version !== 1
    || !Array.isArray(index.photos)
    || typeof index.vectors !== "string"
    || !Number.isInteger(index.vectorCount)
    || index.vectorCount < 0
  ) {
    throw new Error("Formato de índice inválido.");
  }

  let nextOffset = 0;
  const seenIds = new Set();
  index.photos.forEach(function (photo) {
    if (
      !photo
      || typeof photo.id !== "string"
      || !/^[A-Za-z0-9_-]+$/.test(photo.id)
      || seenIds.has(photo.id)
      || photo.offset !== nextOffset
      || !Number.isInteger(photo.count)
      || photo.count < 0
    ) {
      throw new Error("Lista de fotos do índice inválida.");
    }
    seenIds.add(photo.id);
    nextOffset += photo.count;
  });
  if (nextOffset !== index.vectorCount) {
    throw new Error("Quantidade de descritores inconsistente.");
  }

  if (validateVectors !== false) {
    const vectorBytes = index.vectors ? Utilities.base64Decode(index.vectors) : [];
    if (vectorBytes.length !== index.vectorCount * FACE_DESCRIPTOR_LENGTH * 4) {
      throw new Error("Tamanho dos descritores inconsistente.");
    }
  }
}

function faceIndexResponse_(kind, success, message, requestId, data) {
  const response = {
    type: "wedding-face-" + kind,
    success: success,
    message: message,
    requestId: requestId
  };
  if (data) {
    response.data = data;
  }
  const html = "<!doctype html><html><body><script>window.top.postMessage("
    + JSON.stringify(response)
    + ", '*');</script></body></html>";
  return HtmlService.createHtmlOutput(html)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function sanitizeFilename_(name, mimeType) {
  const extensionByType = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp"
  };
  const safeName = (name || "foto")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/[\r\n]/g, "")
    .slice(0, 100);
  const extension = extensionByType[mimeType];
  return safeName.toLowerCase().endsWith(extension) ? safeName : safeName + extension;
}

function hasValidImageSignature_(bytes, mimeType) {
  if (mimeType === "image/jpeg") {
    return bytes.length >= 3
      && unsignedByte_(bytes, 0) === 0xff
      && unsignedByte_(bytes, 1) === 0xd8
      && unsignedByte_(bytes, 2) === 0xff;
  }
  if (mimeType === "image/png") {
    return bytes.length >= 8
      && unsignedByte_(bytes, 0) === 0x89
      && unsignedByte_(bytes, 1) === 0x50
      && unsignedByte_(bytes, 2) === 0x4e
      && unsignedByte_(bytes, 3) === 0x47
      && unsignedByte_(bytes, 4) === 0x0d
      && unsignedByte_(bytes, 5) === 0x0a
      && unsignedByte_(bytes, 6) === 0x1a
      && unsignedByte_(bytes, 7) === 0x0a;
  }
  if (mimeType === "image/webp") {
    return bytes.length >= 12
      && unsignedByte_(bytes, 0) === 0x52
      && unsignedByte_(bytes, 1) === 0x49
      && unsignedByte_(bytes, 2) === 0x46
      && unsignedByte_(bytes, 3) === 0x46
      && unsignedByte_(bytes, 8) === 0x57
      && unsignedByte_(bytes, 9) === 0x45
      && unsignedByte_(bytes, 10) === 0x42
      && unsignedByte_(bytes, 11) === 0x50;
  }
  return false;
}

function unsignedByte_(bytes, index) {
  return bytes[index] & 0xff;
}

function jsonp_(callback, data) {
  const output = ContentService.createTextOutput(callback + "(" + JSON.stringify(data) + ");");
  return output.setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function uploadResult_(success, message, requestId) {
  const response = JSON.stringify({
    type: "wedding-photo-upload",
    success: success,
    message: message,
    requestId: requestId
  });
  const html = "<!doctype html><html><body><script>window.top.postMessage("
    + response
    + ", '*');</script></body></html>";
  return HtmlService.createHtmlOutput(html)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
