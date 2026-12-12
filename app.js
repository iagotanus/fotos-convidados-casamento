const APPS_SCRIPT_URL = window.WEDDING_APPS_SCRIPT_URL;
const FACE_API_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/dist/face-api.min.js";
const FACE_API_INTEGRITY = "sha384-RJMMh0fwlB53Qq1Bn1+XUmUjo4hP+w8tsH/xyQS+yZIBHzsQHQ3a9S+OHgHRDCvz";
const FACE_MODELS_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model";
const JSZIP_URL = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
const JSZIP_INTEGRITY = "sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG";
const MAX_FILE_SIZE = 8 * 1024 * 1024;
const GALLERY_PAGE_SIZE = 60;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const galleryGrid = document.querySelector("#gallery-grid");
const galleryStatus = document.querySelector("#gallery-status");
const galleryLoadMore = document.querySelector("#gallery-load-more");
const faceSearchForm = document.querySelector("#face-search-form");
const selfieInput = document.querySelector("#selfie-file");
const selfieFileName = document.querySelector("#selfie-file-name");
const selfiePreview = document.querySelector("#selfie-preview");
const cameraStartButton = document.querySelector("#camera-start-button");
const cameraPanel = document.querySelector("#camera-panel");
const cameraVideo = document.querySelector("#selfie-camera");
const captureSelfieButton = document.querySelector("#capture-selfie-button");
const closeCameraButton = document.querySelector("#close-camera-button");
const faceSearchButton = document.querySelector("#face-search-button");
const faceSearchButtonLabel = document.querySelector("#face-search-button-label");
const faceSearchClear = document.querySelector("#face-search-clear");
const faceSearchStatus = document.querySelector("#face-search-status");
const downloadMatchesButton = document.querySelector("#download-matches-button");
const downloadZipLink = document.querySelector("#download-zip-link");
const uploadForm = document.querySelector("#upload-form");
const photoInput = document.querySelector("#photo-file");
const fileName = document.querySelector("#file-name");
const uploadButton = document.querySelector("#upload-button");
const uploadStatus = document.querySelector("#upload-status");
let galleryPhotos = [];
let galleryViewPhotos = [];
let galleryRenderedCount = 0;
let selfiePreviewUrl = "";
let faceApiPromise;
let faceModelsPromise;
let zipLibraryPromise;
let matchedPhotos = [];
let preparedZipUrl = "";
let galleryLoading = true;
let cameraStream;

photoInput.addEventListener("change", () => {
  const files = Array.from(photoInput.files);
  fileName.textContent = files.length === 0
    ? "JPG, PNG ou WebP, até 8 MB"
    : files.length === 1
      ? files[0].name
      : `${files.length} fotos selecionadas`;
});

selfieInput.addEventListener("change", () => {
  stopCamera();
  resetMatchDownload();
  const [file] = selfieInput.files;
  if (!file) {
    clearSelfiePreview();
    return;
  }
  if (!ALLOWED_TYPES.has(file.type) || file.size > MAX_FILE_SIZE) {
    selfieInput.value = "";
    clearSelfiePreview();
    selfieFileName.textContent = "Escolher uma selfie";
    updateFaceSearchButton();
    faceSearchClear.hidden = true;
    resetGallerySearch();
    showFaceSearchStatus("Escolha uma imagem JPEG, PNG ou WebP de até 8 MB.", "error");
    return;
  }

  clearSelfiePreview();
  selfiePreviewUrl = URL.createObjectURL(file);
  selfiePreview.src = selfiePreviewUrl;
  selfiePreview.hidden = false;
  selfieFileName.textContent = file.name;
  updateFaceSearchButton();
  faceSearchClear.hidden = false;
  showFaceSearchStatus("Selfie selecionada. Ao buscar, ela será processada somente neste navegador.", "");
  resetGallerySearch();
});

faceSearchClear.addEventListener("click", () => {
  selfieInput.value = "";
  stopCamera();
  clearSelfiePreview();
  resetMatchDownload();
  selfieFileName.textContent = "Tirar ou escolher uma selfie";
  updateFaceSearchButton();
  faceSearchClear.hidden = true;
  showFaceSearchStatus("A selfie será usada somente para esta busca.", "");
  resetGallerySearch();
});

cameraStartButton.addEventListener("click", async () => {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showFaceSearchStatus(getCameraErrorMessage(), "error");
    return;
  }

  cameraStartButton.disabled = true;
  showFaceSearchStatus("Aguardando permissão para acessar a câmera…", "");
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "user" },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      }
    });
    cameraVideo.srcObject = cameraStream;
    cameraPanel.hidden = false;
    cameraStartButton.hidden = true;
    await cameraVideo.play();
    showFaceSearchStatus("Posicione o rosto e toque em “Capturar selfie”.", "");
  } catch (error) {
    console.error("Não foi possível iniciar a câmera.", error);
    stopCamera();
    showFaceSearchStatus(getCameraErrorMessage(error), "error");
  } finally {
    cameraStartButton.disabled = false;
  }
});

captureSelfieButton.addEventListener("click", async () => {
  if (!cameraStream || !cameraVideo.videoWidth) {
    showFaceSearchStatus("A câmera ainda não está pronta. Aguarde um instante e tente novamente.", "error");
    return;
  }

  captureSelfieButton.disabled = true;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = cameraVideo.videoWidth;
    canvas.height = cameraVideo.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Não foi possível preparar a captura da câmera.");
    }
    context.drawImage(cameraVideo, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) {
          resolve(result);
        } else {
          reject(new Error("Não foi possível criar a selfie. Tente novamente."));
        }
      }, "image/jpeg", 0.9);
    });
    if (blob.size > MAX_FILE_SIZE) {
      throw new Error("A selfie capturada ultrapassou o limite de 8 MB. Tente novamente com outra câmera.");
    }

    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], `selfie-${Date.now()}.jpg`, { type: "image/jpeg" }));
    selfieInput.files = transfer.files;
    stopCamera();
    selfieInput.dispatchEvent(new Event("change", { bubbles: true }));
  } catch (error) {
    console.error("Não foi possível capturar a selfie.", error);
    showFaceSearchStatus(error.message || "Não foi possível capturar a selfie. Tente novamente.", "error");
  } finally {
    captureSelfieButton.disabled = false;
  }
});

closeCameraButton.addEventListener("click", () => {
  stopCamera();
  showFaceSearchStatus("Captura cancelada. Você ainda pode escolher uma imagem.", "");
});

window.addEventListener("pagehide", stopCamera);

galleryLoadMore.addEventListener("click", renderNextGalleryPage);

faceSearchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  resetMatchDownload();
  const [selfie] = selfieInput.files;
  if (!selfie || galleryPhotos.length === 0) {
    showFaceSearchStatus(
      selfie ? "Ainda não há fotos carregadas para pesquisar." : "Tire ou escolha uma selfie para começar.",
      "error"
    );
    return;
  }

  setFaceSearchBusy(true);
  try {
    showFaceSearchStatus("Preparando a busca no navegador…", "");
    const faceapi = await loadFaceApi();
    await loadFaceModels(faceapi);

    const selfieImage = await loadImage(selfiePreviewUrl);
    const selfieFaces = await detectFaces(faceapi, selfieImage);
    if (selfieFaces.length === 0) {
      showFaceSearchStatus("Não encontramos um rosto na selfie. Tente outra foto, com o rosto visível e de frente.", "error");
      return;
    }
    if (selfieFaces.length > 1) {
      showFaceSearchStatus("A selfie precisa mostrar apenas uma pessoa. Escolha outra foto e tente novamente.", "error");
      return;
    }

    showFaceSearchStatus("Comparando com o índice facial…", "");
    const response = await requestFaceMatches(selfieFaces[0].descriptor);
    if (!response.success) {
      throw new Error(response.message || "Não foi possível consultar o índice facial.");
    }

    const photosById = new Map(galleryPhotos.map((entry) => [entry.id, entry]));
    const matches = response.data.matches
      .map((match) => ({ entry: photosById.get(match.id), distance: match.distance }))
      .filter((match) => match.entry);
    galleryViewPhotos = matches.map(({ entry }) => entry);
    renderGalleryPhotos();

    const matchCount = matches.length;
    matchedPhotos = matches.map(({ entry }) => entry);
    if (matchCount > 0) {
      downloadMatchesButton.textContent = `Preparar download (${matchCount} ${matchCount === 1 ? "foto" : "fotos"})`;
      downloadMatchesButton.disabled = false;
      downloadMatchesButton.hidden = false;
    }
    galleryStatus.textContent = matchCount
      ? `${matchCount} ${matchCount === 1 ? "foto encontrada" : "fotos encontradas"} para esta selfie.`
      : "Não encontramos fotos correspondentes. Tente outra selfie ou veja a galeria completa.";
    if (response.data.unindexedPhotoCount > 0) {
      showFaceSearchStatus(
        `${response.data.unindexedPhotoCount} ${response.data.unindexedPhotoCount === 1 ? "foto ainda não foi indexada" : "fotos ainda não foram indexadas"}. Os resultados podem estar incompletos; peça aos responsáveis para atualizar o índice.`,
        matchCount ? "" : "error"
      );
    } else {
      showFaceSearchStatus("Busca concluída. A selfie não foi enviada nem salva.", "success");
    }
  } catch (error) {
    console.error("Falha na busca por selfie.", error);
    showFaceSearchStatus(error.message || "Não foi possível concluir a busca. Verifique sua conexão e tente novamente.", "error");
  } finally {
    setFaceSearchBusy(false);
  }
});

downloadMatchesButton.addEventListener("click", async () => {
  const photosToDownload = matchedPhotos.slice();
  if (photosToDownload.length === 0) {
    return;
  }

  downloadMatchesButton.disabled = true;
  selfieInput.disabled = true;
  faceSearchButton.disabled = true;
  faceSearchClear.disabled = true;

  try {
    showFaceSearchStatus("Preparando as fotos para download…", "");
    const JSZip = await loadZipLibrary();
    const archive = new JSZip();
    const usedNames = new Set();
    const failedDownloads = [];
    let completedDownloads = 0;
    let nextPhotoIndex = 0;

    const downloadNextPhoto = async () => {
      while (nextPhotoIndex < photosToDownload.length) {
        const entry = photosToDownload[nextPhotoIndex];
        nextPhotoIndex += 1;
        try {
          const response = await fetch(entry.url, { mode: "cors" });
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          const blob = await response.blob();
          archive.file(getUniqueZipFilename(entry.name, usedNames), blob);
        } catch (error) {
          failedDownloads.push(`${entry.name}: ${error.message}`);
        } finally {
          completedDownloads += 1;
          showFaceSearchStatus(
            `Preparando fotos: ${completedDownloads} de ${photosToDownload.length}…`,
            ""
          );
        }
      }
    };

    await Promise.all(
      Array.from(
        { length: Math.min(2, photosToDownload.length) },
        () => downloadNextPhoto()
      )
    );

    if (failedDownloads.length > 0) {
      throw new Error(
        `Não foi possível baixar ${failedDownloads.length} ${failedDownloads.length === 1 ? "foto" : "fotos"}: ${failedDownloads.slice(0, 3).join(" | ")}`
      );
    }

    showFaceSearchStatus("Compactando as fotos encontradas…", "");
    const zipBlob = await archive.generateAsync(
      { type: "blob", compression: "STORE" },
      (progress) => showFaceSearchStatus(`Montando o ZIP: ${Math.round(progress.percent)}%…`, "")
    );
    preparedZipUrl = URL.createObjectURL(zipBlob);
    downloadZipLink.href = preparedZipUrl;
    downloadZipLink.download = `fotos-encontradas-${new Date().toISOString().slice(0, 10)}.zip`;
    downloadZipLink.textContent = `Salvar ZIP (${photosToDownload.length} ${photosToDownload.length === 1 ? "foto" : "fotos"})`;
    downloadZipLink.hidden = false;
    downloadMatchesButton.hidden = true;
    showFaceSearchStatus("Arquivo pronto. Toque em “Salvar ZIP” para baixar no dispositivo.", "success");
  } catch (error) {
    console.error("Falha ao preparar o download das fotos encontradas.", error);
    showFaceSearchStatus(error.message || "Não foi possível preparar o download. Tente novamente.", "error");
  } finally {
    downloadMatchesButton.disabled = false;
    selfieInput.disabled = false;
    faceSearchButton.disabled = !selfieInput.files.length;
    faceSearchClear.disabled = false;
  }
});

function showUploadStatus(message, state) {
  uploadStatus.textContent = message;
  uploadStatus.dataset.state = state;
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = undefined;
  }
  cameraVideo.srcObject = null;
  cameraPanel.hidden = true;
  cameraStartButton.hidden = false;
}

function getCameraErrorMessage(error) {
  if (!window.isSecureContext) {
    return "A câmera precisa de uma conexão segura (HTTPS). Abra o site publicado ou use localhost.";
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return "Este navegador não oferece suporte à captura pela câmera. Atualize-o ou escolha uma imagem.";
  }
  if (error && error.name === "NotAllowedError") {
    return "Acesso à câmera negado. Permita o uso da câmera nas configurações do navegador e tente novamente.";
  }
  if (error && error.name === "NotFoundError") {
    return "Nenhuma câmera foi encontrada neste dispositivo.";
  }
  if (error && error.name === "NotReadableError") {
    return "A câmera está sendo usada por outro aplicativo. Feche-o e tente novamente.";
  }
  return "Não foi possível iniciar a câmera. Confira as permissões do navegador e tente novamente.";
}

function resetMatchDownload() {
  matchedPhotos = [];
  downloadMatchesButton.hidden = true;
  downloadMatchesButton.disabled = true;
  downloadMatchesButton.textContent = "Preparar download das fotos";
  downloadZipLink.hidden = true;
  downloadZipLink.removeAttribute("href");
  downloadZipLink.removeAttribute("download");
  if (preparedZipUrl) {
    URL.revokeObjectURL(preparedZipUrl);
    preparedZipUrl = "";
  }
}

function loadZipLibrary() {
  if (window.JSZip) {
    return Promise.resolve(window.JSZip);
  }
  if (!zipLibraryPromise) {
    zipLibraryPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = JSZIP_URL;
      script.integrity = JSZIP_INTEGRITY;
      script.crossOrigin = "anonymous";
      script.onload = () => {
        if (window.JSZip) {
          resolve(window.JSZip);
        } else {
          reject(new Error("A biblioteca de download não foi carregada."));
        }
      };
      script.onerror = () => reject(new Error("Não foi possível carregar a biblioteca de download."));
      document.head.append(script);
    }).catch((error) => {
      zipLibraryPromise = undefined;
      throw error;
    });
  }
  return zipLibraryPromise;
}

function getUniqueZipFilename(filename, usedNames) {
  const safeName = filename.replace(/[\\/:*?"<>|]/g, "_").trim() || "foto";
  const extensionIndex = safeName.lastIndexOf(".");
  const basename = extensionIndex > 0 ? safeName.slice(0, extensionIndex) : safeName;
  const extension = extensionIndex > 0 ? safeName.slice(extensionIndex) : "";
  let uniqueName = safeName;
  let suffix = 2;
  while (usedNames.has(uniqueName.toLowerCase())) {
    uniqueName = `${basename} (${suffix})${extension}`;
    suffix += 1;
  }
  usedNames.add(uniqueName.toLowerCase());
  return uniqueName;
}

function showFaceSearchStatus(message, state) {
  faceSearchStatus.textContent = message;
  faceSearchStatus.dataset.state = state;
}

function clearSelfiePreview() {
  if (selfiePreviewUrl) {
    URL.revokeObjectURL(selfiePreviewUrl);
    selfiePreviewUrl = "";
  }
  selfiePreview.removeAttribute("src");
  selfiePreview.hidden = true;
}

function updateFaceSearchButton(isSearching = false) {
  const isLoading = galleryLoading || isSearching;
  faceSearchButton.disabled = isLoading || !selfieInput.files.length || galleryPhotos.length === 0;
  faceSearchButton.dataset.loading = String(isLoading);
  faceSearchButton.setAttribute("aria-busy", String(isLoading));
  faceSearchButtonLabel.textContent = galleryLoading
    ? "Carregando fotos…"
    : isSearching
      ? "Buscando…"
      : galleryPhotos.length > 0
        ? "Buscar minhas fotos"
        : "Fotos indisponíveis";
}

function setFaceSearchBusy(isBusy) {
  updateFaceSearchButton(isBusy);
  selfieInput.disabled = isBusy;
  faceSearchClear.disabled = isBusy;
}

function resetGallerySearch() {
  galleryViewPhotos = galleryPhotos;
  renderGalleryPhotos();
  galleryStatus.textContent = galleryPhotos.length
    ? `${galleryPhotos.length} ${galleryPhotos.length === 1 ? "foto" : "fotos"} na galeria`
    : "Ainda não há fotos na galeria. Envie a primeira!";
}

function renderGalleryPhotos() {
  galleryGrid.replaceChildren();
  galleryRenderedCount = 0;
  renderNextGalleryPage();
}

function renderNextGalleryPage() {
  const endIndex = Math.min(galleryRenderedCount + GALLERY_PAGE_SIZE, galleryViewPhotos.length);
  for (; galleryRenderedCount < endIndex; galleryRenderedCount += 1) {
    const entry = galleryViewPhotos[galleryRenderedCount];
    if (!entry.card) {
      const card = document.createElement("figure");
      const image = document.createElement("img");
      image.crossOrigin = "anonymous";
      image.src = entry.thumbnailUrl;
      image.alt = "Foto do casamento";
      image.loading = "lazy";
      card.className = "photo-card";
      card.append(image);
      entry.card = card;
    }
    galleryGrid.append(entry.card);
  }
  const remainingPhotos = galleryViewPhotos.length - galleryRenderedCount;
  galleryLoadMore.hidden = remainingPhotos === 0;
  galleryLoadMore.textContent = `Carregar mais fotos (${remainingPhotos})`;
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
      faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODELS_URL),
    ]).catch((error) => {
      faceModelsPromise = undefined;
      throw error;
    });
  }
  return faceModelsPromise;
}

function detectFaces(faceapi, image) {
  return faceapi
    .detectAllFaces(image, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5, maxResults: 20 }))
    .withFaceLandmarks()
    .withFaceDescriptors();
}

function loadImage(source, useCors = false) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Não foi possível abrir a imagem ou o navegador não permite analisá-la."));
    if (useCors) {
      image.crossOrigin = "anonymous";
    }
    image.src = source;
  });
}

function loadGallery() {
  galleryLoading = true;
  updateFaceSearchButton();
  if (!APPS_SCRIPT_URL) {
    galleryLoading = false;
    updateFaceSearchButton();
    galleryStatus.textContent = "A galeria aparecerá aqui depois que a integração com o Google Drive for configurada.";
    return;
  }

  const callbackName = `galleryCallback${Date.now()}`;
  const script = document.createElement("script");
  const timeout = window.setTimeout(() => {
    cleanup();
    galleryLoading = false;
    updateFaceSearchButton();
    galleryStatus.textContent = "O carregamento da lista de fotos demorou mais que o esperado. Confira o Apps Script e tente novamente.";
  }, 300000);

  function cleanup() {
    window.clearTimeout(timeout);
    script.remove();
    delete window[callbackName];
  }

  window[callbackName] = (result) => {
    cleanup();
    if (!result.success) {
      galleryLoading = false;
      updateFaceSearchButton();
      galleryStatus.textContent = result.error || "Não foi possível carregar as fotos.";
      return;
    }

    galleryGrid.replaceChildren();
    galleryPhotos = [];
    result.photos.forEach((photo) => {
      const imageUrl = getDriveImageUrl(photo.url);
      galleryPhotos.push({
        id: photo.id,
        name: photo.name,
        url: imageUrl,
        thumbnailUrl: getDriveImageUrlForWidth(imageUrl, 480),
        analysisUrl: getDriveImageUrlForWidth(imageUrl, 640)
      });
    });
    galleryViewPhotos = galleryPhotos;
    renderGalleryPhotos();
    galleryLoading = false;
    updateFaceSearchButton();
    galleryStatus.textContent = result.photos.length
      ? `${result.photos.length} ${result.photos.length === 1 ? "foto" : "fotos"} compartilhada${result.photos.length === 1 ? "" : "s"}`
      : "Ainda não há fotos na galeria. Envie a primeira!";
  };

  script.onerror = () => {
    cleanup();
    galleryLoading = false;
    updateFaceSearchButton();
    galleryStatus.textContent = "Não foi possível conectar ao Google Drive. Confira a URL do Apps Script.";
  };
  script.src = `${APPS_SCRIPT_URL}?action=list&callback=${callbackName}`;
  document.head.append(script);
}

function getDriveImageUrl(imageUrl) {
  const url = new URL(imageUrl);
  if (url.hostname !== "drive.google.com" || url.pathname !== "/thumbnail") {
    return imageUrl;
  }
  const fileId = url.searchParams.get("id");
  return fileId
    ? `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}=w1600`
    : imageUrl;
}

function getDriveImageUrlForWidth(imageUrl, width) {
  return imageUrl.replace(/=w\d+$/, `=w${width}`);
}

function requestFaceMatches(descriptor) {
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const frame = document.querySelector("#face-match-frame");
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
      if (messageEvent.data.type !== "wedding-face-match") {
        reject(new Error("O Apps Script respondeu com uma versão incompatível. Publique a nova versão de Code.gs."));
        return;
      }
      resolve(messageEvent.data);
    };

    responseTimeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("A consulta do índice demorou mais que o esperado. Tente novamente."));
    }, 300000);
    window.addEventListener("message", receiveMessage);

    const form = document.createElement("form");
    form.method = "post";
    form.action = APPS_SCRIPT_URL;
    form.target = frame.name;
    form.hidden = true;
    const fields = {
      action: "match",
      requestId,
      descriptor: Array.from(descriptor).join(",")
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

uploadForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const files = Array.from(photoInput.files);
  if (files.length === 0) {
    showUploadStatus("Escolha pelo menos uma foto antes de enviar.", "error");
    return;
  }

  const invalidFiles = files.filter((file) => !ALLOWED_TYPES.has(file.type) || file.size > MAX_FILE_SIZE);
  if (invalidFiles.length > 0) {
    const invalidNames = invalidFiles.map((file) => file.name).join(", ");
    showUploadStatus(`Confira estas fotos: ${invalidNames}. Use imagens JPEG, PNG ou WebP de até 8 MB cada.`, "error");
    return;
  }
  if (!APPS_SCRIPT_URL) {
    showUploadStatus("O envio ainda não está configurado. Confira a URL do Apps Script em config.js.", "error");
    return;
  }

  uploadButton.disabled = true;
  photoInput.disabled = true;
  const failures = [];

  for (const [index, file] of files.entries()) {
    uploadButton.textContent = `Enviando ${index + 1} de ${files.length}…`;
    showUploadStatus(`Enviando ${file.name} (${index + 1} de ${files.length})…`, "");
    try {
      const result = await uploadFile(file);
      if (!result.success) {
        failures.push(`${file.name}: ${result.message}`);
      }
    } catch (error) {
      failures.push(`${file.name}: ${error.message}`);
    }
  }

  uploadButton.disabled = false;
  photoInput.disabled = false;
  uploadButton.innerHTML = 'Enviar fotos <span aria-hidden="true">↗</span>';
  uploadForm.reset();
  fileName.textContent = "JPG, PNG ou WebP, até 8 MB";

  const successCount = files.length - failures.length;
  if (failures.length > 0) {
    showUploadStatus(
      `${successCount} de ${files.length} fotos enviadas. Falhas: ${failures.join(" | ")}`,
      successCount > 0 ? "" : "error"
    );
  } else {
    showUploadStatus(`${successCount} ${successCount === 1 ? "foto enviada" : "fotos enviadas"} com sucesso!`, "success");
  }
  if (successCount > 0) {
    window.setTimeout(loadGallery, 2500);
  }
});

function uploadFile(file) {
  return readFileAsDataUrl(file).then((dataUrl) => new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const uploadFrame = document.querySelector("#upload-frame");
    let responseTimeout;

    const cleanup = () => {
      window.clearTimeout(responseTimeout);
      window.removeEventListener("message", receiveMessage);
    };

    const receiveMessage = (messageEvent) => {
      if (messageEvent.data?.type !== "wedding-photo-upload" || messageEvent.data.requestId !== requestId) {
        return;
      }
      cleanup();
      resolve(messageEvent.data);
    };

    responseTimeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("Não foi possível confirmar o envio. Confira a implantação do Apps Script."));
    }, 300000);
    window.addEventListener("message", receiveMessage);

    const form = document.createElement("form");
    form.method = "post";
    form.action = APPS_SCRIPT_URL;
    form.target = uploadFrame.name;
    form.hidden = true;
    const fields = {
      action: "upload",
      requestId,
      name: file.name,
      mimeType: file.type,
      data: dataUrl.split(",")[1],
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
  }));
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(new Error("falha ao ler o arquivo.")));
    reader.readAsDataURL(file);
  });
}

loadGallery();
