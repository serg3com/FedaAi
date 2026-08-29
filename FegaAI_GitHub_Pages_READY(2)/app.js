(() => {
  const $ = (id) => document.getElementById(id);

  const cameraBtn = $("cameraBtn");
  const galleryBtn = $("galleryBtn");
  const cameraInput = $("cameraInput");
  const galleryInput = $("galleryInput");
  const dropZone = $("dropZone");
  const preview = $("preview");
  const emptyState = $("emptyState");
  const analyzeBtn = $("analyzeBtn");
  const analyzeLabel = $("analyzeLabel");
  const spinner = $("spinner");
  const status = $("status");
  const resultSection = $("resultSection");
  const installBtn = $("installBtn");
  const installDialog = $("installDialog");
  const installHelp = $("installHelp");

  let imageDataUrl = "";
  let deferredPrompt = null;

  const apiBase = String(window.ELECTROLENS_CONFIG?.API_BASE_URL || "").replace(/\/+$/, "");

  function isStandalone() {
    return window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;
  }

  function updateInstallButton() {
    installBtn.hidden = isStandalone();
  }

  updateInstallButton();

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
    updateInstallButton();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    installBtn.hidden = true;
  });

  installBtn.addEventListener("click", async () => {
    if (isStandalone()) {
      installBtn.hidden = true;
      return;
    }
    if (deferredPrompt) {
      deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      deferredPrompt = null;
      return;
    }
    const ua = navigator.userAgent.toLowerCase();
    if (/iphone|ipad|ipod/.test(ua)) {
      installHelp.textContent = "В Safari нажми «Поделиться» → «На экран Домой» → «Добавить». После запуска с иконки кнопка установки исчезнет.";
    } else {
      installHelp.textContent = "Открой меню браузера и выбери «Установить приложение» или «Добавить на главный экран». В Chrome значок установки также может быть справа в адресной строке.";
    }
    installDialog.showModal();
  });

  cameraBtn.addEventListener("click", () => cameraInput.click());
  galleryBtn.addEventListener("click", () => galleryInput.click());
  dropZone.addEventListener("click", () => galleryInput.click());
  dropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      galleryInput.click();
    }
  });

  ["dragenter", "dragover"].forEach(type => dropZone.addEventListener(type, (e) => {
    e.preventDefault();
  }));
  dropZone.addEventListener("drop", async (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) await loadImage(file);
  });

  cameraInput.addEventListener("change", async () => {
    const file = cameraInput.files?.[0];
    if (file) await loadImage(file);
  });
  galleryInput.addEventListener("change", async () => {
    const file = galleryInput.files?.[0];
    if (file) await loadImage(file);
  });

  async function loadImage(file) {
    status.className = "status";
    resultSection.hidden = true;
    if (!file.type.startsWith("image/")) {
      setStatus("Нужен файл изображения.", true);
      return;
    }
    try {
      setStatus("Подготавливаю фото…");
      imageDataUrl = await resizeImage(file, 1600, 0.86);
      preview.src = imageDataUrl;
      preview.hidden = false;
      emptyState.hidden = true;
      analyzeBtn.disabled = false;
      setStatus("Фото готово.");
    } catch (err) {
      console.error(err);
      setStatus("Не удалось открыть фотографию.", true);
    }
  }

  function resizeImage(file, maxSide, quality) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          let { width, height } = img;
          const scale = Math.min(1, maxSide / Math.max(width, height));
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));

          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d", { alpha: false });
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  analyzeBtn.addEventListener("click", analyze);

  async function analyze() {
    if (!imageDataUrl) return;
    if (!apiBase || apiBase.includes("PASTE_YOUR_WORKER_URL_HERE")) {
      setStatus("Сначала укажи адрес Worker в config.js. Инструкция есть в README.md.", true);
      return;
    }

    setBusy(true);
    resultSection.hidden = true;
    setStatus("ИИ распознаёт товар и ищет совпадение у FEGA & Schmitt…");

    try {
      const response = await fetch(`${apiBase}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageDataUrl,
          language: $("languageSelect").value
        })
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || `Ошибка сервера ${response.status}`);
      }

      renderIdentification(data.identification || {});
      renderFega(data.fega || {});
      resultSection.hidden = false;
      resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
      setStatus("Готово.");
    } catch (err) {
      console.error(err);
      setStatus(err.message || "Не удалось выполнить распознавание.", true);
    } finally {
      setBusy(false);
    }
  }

  function renderIdentification(item) {
    $("productName").textContent = item.name || "Не удалось точно определить";
    $("brand").textContent = item.brand || "Не определён";
    $("model").textContent = item.model || "Не определена";
    $("productType").textContent = item.product_type || "Не определён";
    $("usage").textContent = item.usage || "Нет данных";

    const confidence = Number(item.confidence ?? 0);
    const badge = $("confidenceBadge");
    badge.textContent = `Уверенность ${Math.round(confidence * 100)}%`;
    badge.className = "badge " + (confidence >= 0.78 ? "good" : confidence >= 0.5 ? "mid" : "");

    const markings = $("markings");
    markings.replaceChildren();
    const markList = Array.isArray(item.visible_markings) ? item.visible_markings : [];
    (markList.length ? markList : ["Маркировка не распознана"]).forEach(text => {
      const span = document.createElement("span");
      span.className = "chip";
      span.textContent = text;
      markings.appendChild(span);
    });

    const specs = $("characteristics");
    specs.replaceChildren();
    const specList = Array.isArray(item.characteristics) ? item.characteristics : [];
    if (!specList.length) {
      addSpec(specs, "Данные", "Недостаточно информации на фото");
    } else {
      specList.forEach(spec => addSpec(specs, spec.key || "Параметр", spec.value || "—"));
    }
  }

  function addSpec(parent, key, value) {
    const box = document.createElement("div");
    box.className = "spec";
    const k = document.createElement("div");
    k.className = "spec-key";
    k.textContent = key;
    const v = document.createElement("div");
    v.className = "spec-value";
    v.textContent = value;
    box.append(k, v);
    parent.appendChild(box);
  }

  function renderFega(fega) {
    $("fegaSummary").textContent = fega.summary || "Совпадение не найдено.";

    const sources = Array.isArray(fega.sources) ? fega.sources : [];
    const list = $("sources");
    list.replaceChildren();
    sources.slice(0, 8).forEach(source => {
      const a = document.createElement("a");
      a.className = "source-link";
      a.href = source.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = source.title || "FEGA & Schmitt";
      const small = document.createElement("small");
      small.textContent = source.url;
      a.appendChild(small);
      list.appendChild(a);
    });
    $("sourcesWrap").hidden = sources.length === 0;

    const query = fega.search_query || "";
    // Public FEGA pages may redirect to a logged-in B2B shop; keep a safe public landing page fallback.
    const link = $("fegaSearchLink");
    link.href = fega.best_url || "https://www.fega-schmitt.de/elektrohandwerk/sortiment/";
    link.textContent = query ? `Открыть FEGA: ${query}` : "Открыть FEGA & Schmitt";
  }

  function setBusy(value) {
    analyzeBtn.disabled = value || !imageDataUrl;
    spinner.hidden = !value;
    analyzeLabel.textContent = value ? "Анализирую…" : "Распознать и найти в FEGA";
  }

  function setStatus(text, isError = false) {
    status.textContent = text;
    status.className = "status" + (isError ? " error" : "");
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(console.error);
    });
  }
})();
