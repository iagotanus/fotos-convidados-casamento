const FACE_API_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/dist/face-api.min.js";
const FACE_API_INTEGRITY = "sha384-RJMMh0fwlB53Qq1Bn1+XUmUjo4hP+w8tsH/xyQS+yZIBHzsQHQ3a9S+OHgHRDCvz";
const FACE_MODELS_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model";
const FACE_INDEX_FORMAT = "wedding-face-index-v1";
const FACE_INDEX_MANIFEST_FORMAT = "wedding-face-index-manifest-v2";
const FACE_DESCRIPTOR_LENGTH = 128;
const MAX_INDEX_CHUNK_BYTES = 4 * 1024 * 1024;
const indexButton = document.querySelector("#build-face-index");
const clearLocalButton = document.querySelector("#clear-local-face-index");
const adminTokenInput = document.querySelector("#index-admin-token");
const progressBar = document.querySelector("#face-index-progress");
const statusMessage = document.querySelector("#face-index-status");
let faceApiPromise;
let faceModelsPromise;

indexButton.addEventListener("click", buildFaceIndex);
clearLocalButton.addEventListener("click", clearLocalFaceIndex);

async function buildFaceIndex() {
  const adminToken = adminTokenInput.value.trim();
  if (!adminToken) {
    showStatus("Cole primeiro o token administrativo do Apps Script.", "error");
    return;
  }

  indexButton.disabled = true;
  clearLocalButton.disabled = true;
  progressBar.hidden = false;
  progressBar.value = 0;
  try {
    showStatus("Carregando fotos e modelos de reconhecimento…");
    const photos = await requestGalleryPhotos();
    if (photos.some((photo) => !photo.id)) {
      throw new Error("O Apps Script não fornece IDs das fotos. Publique a nova versão de Code.gs e tente novamente.");
    }
    const [faceapi, database] = await Promise.all([
      loadFaceApi().then(loadFaceModels),
      openIndexDatabase()
    ]);

    const existingRecords = await getAllRecords(database);
    const existingById = new Map(existingRecords.map((record) => [record.id, record]));
    const indexRecords = new Array(photos.length);
    let completed = 0;
    let indexedNow = 0;
    let reused = 0;
    let nextPhotoIndex = 0;
    const failures = [];

    showStatus(`Preparando ${photos.length} fotos…`);
    const processNextPhoto = async () => {
      while (nextPhotoIndex < photos.length) {
        const photoIndex = nextPhotoIndex;
        nextPhotoIndex += 1;
        const photo = photos[photoIndex];
        const existing = existingById.get(photo.id);
        if (existing && existing.updated === photo.updated) {
          indexRecords[photoIndex] = existing;
          reused += 1;
        } else {
          try {
            const imageUrl = photo.url.replace(/=w\d+$/, "=w640");
            const image = await loadImage(imageUrl);
            const faces = await detectFaces(faceapi, image);
            const record = {
              id: photo.id,
              updated: photo.updated,
              descriptors: faces.map((face) => Array.from(face.descriptor))
            };
            await storeRecord(database, record);
            indexRecords[photoIndex] = record;
            indexedNow += 1;
          } catch (error) {
            console.error(`Não foi possível indexar ${photo.name}.`, error);
            failures.push(photo.name);
          }
        }
        completed += 1;
        progressBar.value = completed / photos.length;
        showStatus(`Analisando fotos: ${completed} de ${photos.length} (${indexedNow} novas, ${reused} reaproveitadas).`);
      }
    };

    await Promise.all(Array.from({ length: Math.min(2, photos.length) }, processNextPhoto));
    const completedRecords = indexRecords.filter(Boolean);
    if (photos.length > 0 && completedRecords.length === 0) {
      throw new Error("Nenhuma foto pôde ser indexada; o índice central anterior foi preservado.");
    }
    if (failures.length > 0 && !window.confirm(
      `${failures.length} fotos não puderam ser indexadas. Salvar um índice parcial? As fotos que falharam continuarão sem resultados até uma nova atualização.`
    )) {
      throw new Error("Atualização cancelada. O índice central anterior foi preservado.");
    }
    const indexChunks = createFaceIndexChunks(completedRecords);
    const indexSizeMb = (
      indexChunks.reduce((size, chunk) => size + new Blob([chunk]).size, 0) / (1024 * 1024)
    ).toFixed(1);
    showStatus(`Enviando índice de ${indexSizeMb} MB em ${indexChunks.length} partes…`);
    const savedChunks = [];
    for (const [chunkIndex, indexChunk] of indexChunks.entries()) {
      showStatus(`Enviando parte ${chunkIndex + 1} de ${indexChunks.length}…`);
      const response = await saveFaceIndexChunk(indexChunk, adminToken);
      if (!response.success) {
        throw new Error(response.message || `Não foi possível salvar a parte ${chunkIndex + 1} do índice.`);
      }
      const chunk = JSON.parse(indexChunk);
      savedChunks.push({
        fileId: response.data.fileId,
        photoCount: chunk.photos.length,
        vectorCount: chunk.vectorCount
      });
    }

    const manifest = {
      format: FACE_INDEX_MANIFEST_FORMAT,
      version: 2,
      generatedAt: new Date().toISOString(),
      chunks: savedChunks
    };
    const response = await saveFaceIndexManifest(JSON.stringify(manifest), adminToken);
    if (!response.success) {
      throw new Error(response.message || "O Apps Script não conseguiu salvar o índice.");
    }

    const indexedCount = completedRecords.length;
    const failureMessage = failures.length
      ? ` ${failures.length} fotos falharam e permanecem sem índice; execute novamente para tentar de novo.`
      : "";
    showStatus(
      `Índice atualizado: ${indexedCount} fotos registradas; ${indexedNow} analisadas agora e ${reused} reaproveitadas.${failureMessage}`,
      failures.length ? "error" : "success"
    );
  } catch (error) {
    console.error("Falha ao atualizar o índice facial.", error);
    showStatus(error.message || "Não foi possível atualizar o índice facial.", "error");
  } finally {
    indexButton.disabled = false;
    clearLocalButton.disabled = false;
  }
}

function createFaceIndexChunks(records) {
  if (records.length === 0) {
    return [JSON.stringify(createFaceIndex(records))];
  }

  const chunks = [];
  let chunkRecords = [];
  let vectorCount = 0;
  let estimatedBytes = 256;

  const saveChunk = () => {
    if (chunkRecords.length === 0) {
      return;
    }
    const indexJson = JSON.stringify(createFaceIndex(chunkRecords));
    if (new Blob([indexJson]).size > MAX_INDEX_CHUNK_BYTES) {
      throw new Error("Uma parte do índice ultrapassou 4 MB. O índice não foi enviado.");
    }
    chunks.push(indexJson);
    chunkRecords = [];
    vectorCount = 0;
    estimatedBytes = 256;
  };

  records.forEach((record) => {
    const recordVectorCount = record.descriptors.length;
    const nextVectorCount = vectorCount + recordVectorCount;
    const photoOffset = vectorCount;
    const photoMetadataBytes = JSON.stringify({
      id: record.id,
      offset: photoOffset,
      count: recordVectorCount
    }).length + 1;
    const nextEstimatedBytes = 256
      + 4 * Math.ceil(nextVectorCount * FACE_DESCRIPTOR_LENGTH * 4 / 3)
      + estimatedBytes - 256
      + photoMetadataBytes;

    if (chunkRecords.length > 0 && nextEstimatedBytes > MAX_INDEX_CHUNK_BYTES) {
      saveChunk();
    }

    const offset = vectorCount;
    chunkRecords.push(record);
    vectorCount += recordVectorCount;
    estimatedBytes += JSON.stringify({
      id: record.id,
      offset: offset,
      count: recordVectorCount
    }).length + 1;
  });
  saveChunk();
  return chunks;
}

function createFaceIndex(records) {
  let vectorCount = 0;
  const photos = records.map((record) => {
    const photo = {
      id: record.id,
      offset: vectorCount,
      count: record.descriptors.length
    };
    vectorCount += record.descriptors.length;
    return photo;
  });
  const bytes = new Uint8Array(vectorCount * FACE_DESCRIPTOR_LENGTH * 4);
  const view = new DataView(bytes.buffer);
  let descriptorIndex = 0;
  records.forEach((record) => {
    record.descriptors.forEach((descriptor) => {
      if (descriptor.length !== FACE_DESCRIPTOR_LENGTH) {
        throw new Error("Um descritor facial tem tamanho inválido; gere o índice novamente.");
      }
      descriptor.forEach((value, component) => {
        view.setFloat32(
          (descriptorIndex * FACE_DESCRIPTOR_LENGTH + component) * 4,
          value,
          true
        );
      });
      descriptorIndex += 1;
    });
  });

  return {
    format: FACE_INDEX_FORMAT,
    version: 1,
    generatedAt: new Date().toISOString(),
    vectorCount: vectorCount,
    photos: photos,
    vectors: encodeBase64(bytes)
  };
}

function encodeBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function requestGalleryPhotos() {
  return new Promise((resolve, reject) => {
    const callbackName = `faceIndexCallback${Date.now()}`;
    const script = document.createElement("script");
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("O Apps Script demorou demais para listar as fotos."));
    }, 300000);
    const cleanup = () => {
      window.clearTimeout(timeout);
      script.remove();
      delete window[callbackName];
    };
    window[callbackName] = (result) => {
      cleanup();
      if (!result.success) {
        reject(new Error(result.error || "Não foi possível listar as fotos."));
        return;
      }
      resolve(result.photos);
    };
    script.onerror = () => {
      cleanup();
      reject(new Error("Não foi possível conectar ao Apps Script."));
    };
    script.src = `${window.WEDDING_APPS_SCRIPT_URL}?action=list&callback=${callbackName}`;
    document.head.append(script);
  });
}

function loadFaceApi() {
  if (window.faceapi) {
    return Promise.resolve(window.faceapi);
  }
  if (!faceApiPromise) {
    faceApiPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = FACE_API_URL;
      script.integrity = FACE_API_INTEGRITY;
      script.crossOrigin = "anonymous";
      script.onload = () => {
        if (window.faceapi) {
          resolve(window.faceapi);
        } else {
          reject(new Error("A biblioteca de reconhecimento facial não foi carregada."));
        }
      };
      script.onerror = () => reject(new Error("Não foi possível carregar a biblioteca de reconhecimento facial."));
      document.head.append(script);
    }).catch((error) => {
      faceApiPromise = undefined;
      throw error;
    });
  }
  return faceApiPromise;
}

function loadFaceModels(faceapi) {
  if (!faceModelsPromise) {
    faceModelsPromise = Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri(FACE_MODELS_URL),
      faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODELS_URL),
      faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODELS_URL)
    ]).catch((error) => {
      faceModelsPromise = undefined;
      throw error;
    });
  }
  return faceModelsPromise.then(() => faceapi);
}

function detectFaces(faceapi, image) {
  return faceapi
    .detectAllFaces(image, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5, maxResults: 20 }))
    .withFaceLandmarks()
    .withFaceDescriptors();
}

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Imagem inacessível ou sem permissão para análise CORS."));
    image.src = source;
  });
}

function openIndexDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("wedding-facial-index", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("photos", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Não foi possível abrir o índice local."));
  });
}

function getAllRecords(database) {
  return new Promise((resolve, reject) => {
    const request = database.transaction("photos").objectStore("photos").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Não foi possível ler o índice local."));
  });
}

function storeRecord(database, record) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("photos", "readwrite");
    transaction.objectStore("photos").put(record);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("Não foi possível salvar o índice local."));
    transaction.onabort = () => reject(transaction.error || new Error("A gravação do índice local foi cancelada."));
  });
}

function saveFaceIndexChunk(indexChunk, adminToken) {
  return sendFaceIndexRequest(
    "saveFaceIndexChunk",
    "wedding-face-index-save-chunk",
    { indexChunk: indexChunk },
    adminToken
  );
}

function saveFaceIndexManifest(manifestJson, adminToken) {
  return sendFaceIndexRequest(
    "saveFaceIndexManifest",
    "wedding-face-index-save-manifest",
    { manifest: manifestJson },
    adminToken
  );
}

function sendFaceIndexRequest(action, responseType, payload, adminToken) {
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const frame = document.querySelector("#indexer-response-frame");
    let responseTimeout;
    const cleanup = () => {
      window.clearTimeout(responseTimeout);
      window.removeEventListener("message", receiveMessage);
    };
    const receiveMessage = (messageEvent) => {
      if (messageEvent.data?.requestId !== requestId) {
        return;
      }
      cleanup();
      if (messageEvent.data.type !== responseType) {
        reject(new Error("O Apps Script respondeu com uma versão incompatível. Publique uma nova versão do Code.gs e tente novamente."));
        return;
      }
      resolve(messageEvent.data);
    };
    responseTimeout = window.setTimeout(() => {
      cleanup();
      reject(new Error(
        `O Apps Script não confirmou o salvamento (${requestId}). Confira Apps Script → Execuções; se não houver uma execução recente de doPost, publique uma nova versão e confira a URL em config.js.`
      ));
    }, 120000);
    window.addEventListener("message", receiveMessage);

    const form = document.createElement("form");
    form.method = "post";
    form.action = window.WEDDING_APPS_SCRIPT_URL;
    form.target = frame.name;
    form.hidden = true;
    const fields = {
      action: action,
      requestId: requestId,
      adminToken: adminToken,
      ...payload
    };
    for (const [name, value] of Object.entries(fields)) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    try {
      form.submit();
    } catch (error) {
      cleanup();
      reject(error);
    } finally {
      form.remove();
    }
  });
}

async function clearLocalFaceIndex() {
  if (!window.confirm("Apagar os descritores faciais guardados neste navegador? O índice privado do Drive não será alterado.")) {
    return;
  }
  try {
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase("wedding-facial-index");
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error || new Error("Não foi possível apagar a cópia local."));
      request.onblocked = () => reject(new Error("Feche outras abas do indexador antes de apagar a cópia local."));
    });
    showStatus("Cópia local apagada. O índice privado do Drive continua ativo.", "success");
  } catch (error) {
    showStatus(error.message || "Não foi possível apagar a cópia local.", "error");
  }
}

function showStatus(message, state) {
  statusMessage.textContent = message;
  statusMessage.dataset.state = state || "";
}
