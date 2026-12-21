const SESSION_KEY = "bookowlsCurrentSeries";
const PREFERENCE_KEY = "bookowlsDefaultDiscountPercent";
const LEGACY_KEY = "bookowlsSeriesTracker";
const DEFAULT_STATE = { currentSeries: null, defaultDiscountPercent: 0, currency: "BDT" };
let state = structuredClone(DEFAULT_STATE);
let currentProduct = null;
let messageTimer;

const $ = id => document.getElementById(id);

async function loadState() {
  const [session, preferences] = await Promise.all([
    chrome.storage.session.get(SESSION_KEY),
    chrome.storage.local.get(PREFERENCE_KEY)
  ]);
  state.currentSeries = session[SESSION_KEY] || null;
  state.defaultDiscountPercent = Number(preferences[PREFERENCE_KEY]) || 0;
  if (state.currentSeries) state.currentSeries.discountPercent = state.defaultDiscountPercent;
  await chrome.storage.local.remove(LEGACY_KEY);
}

async function saveState() {
  await chrome.storage.session.set({ [SESSION_KEY]: state.currentSeries });
}

function activeSeries() {
  return state.currentSeries;
}

function money(value) {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  return Number.isFinite(number)
    ? `${state.currency || "BDT"} ${number.toFixed(2)}`
    : "—";
}

function showMessage(text) {
  $("message").textContent = text;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => { $("message").textContent = ""; }, 3000);
}

async function readCurrentProduct() {
  $("product-status").textContent = "Reading this product page…";
  $("product-details").hidden = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id) throw new Error("Could not find the active browser tab.");
    if (!tab.url) throw new Error("Chrome did not provide the active page URL. Reload the extension and reopen the Side Panel.");
    const pageUrl = new URL(tab.url);
    if (pageUrl.hostname !== "bookowlsbd.com" && !pageUrl.hostname.endsWith(".bookowlsbd.com")) {
      throw new Error(`Active tab is not on BookOwlsBD: ${pageUrl.hostname}`);
    }

    const productMatch = pageUrl.pathname.match(/\/products\/([^/]+)/);
    const collectionMatch = pageUrl.pathname.match(/\/collections\/([^/]+)/);
    if (productMatch) {
      const endpoint = new URL(`/products/${productMatch[1]}.js`, pageUrl.origin).href;
      let product;
      try {
        const response = await fetch(endpoint, { credentials: "include" });
        if (!response.ok) throw new Error(`Shopify returned HTTP ${response.status}`);
        product = await response.json();
      } catch (extensionFetchError) {
        // Fallback to the same-page fetch used by the working console diagnostic.
        const injected = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: async handle => {
            const response = await fetch(`/products/${handle}.js`);
            if (!response.ok) throw new Error(`Shopify returned HTTP ${response.status}`);
            return response.json();
          },
          args: [productMatch[1]]
        });
        product = injected[0]?.result;
        if (!product) throw new Error(`Product request failed: ${extensionFetchError.message}`);
      }
      if (!product?.title || !Array.isArray(product.variants)) {
        throw new Error(`Shopify returned incomplete product data for ${endpoint}`);
      }
      const variants = product.variants.map(variant => {
        const options = [variant.option1, variant.option2, variant.option3].filter(Boolean);
        const optionText = options.join(" / ") || variant.title || "";
        const normalized = optionText.toLowerCase();
        const format = normalized.includes("paperback") ? "paperback"
          : normalized.includes("hardcover") ? "hardcover" : null;
        return {
          id: variant.id,
          options: optionText || "Default",
          format,
          price: Number(variant.price) / 100,
          available: Boolean(variant.available)
        };
      });
      currentProduct = {
        kind: "product",
        title: product.title,
        handle: product.handle || productMatch[1],
        url: pageUrl.href,
        currency: product.currency || "BDT",
        variants
      };
    } else if (collectionMatch) {
      let title = tab.title?.replace(/\s*[|–-].*$/, "").trim() || "";
      try {
        const injected = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => document.querySelector(".collection-hero__title, main h1, h1")?.innerText?.trim() || ""
        });
        title = injected[0]?.result || title;
      } catch {}
      currentProduct = {
        kind: "series",
        title: title || collectionMatch[1],
        handle: collectionMatch[1],
        url: pageUrl.href,
        currency: "BDT",
        variants: []
      };
    } else {
      throw new Error(`This URL is not a Shopify product or collection page: ${pageUrl.pathname}`);
    }
    if (!currentProduct) throw new Error("Could not read product information.");
    state.currency = currentProduct.currency || state.currency || "BDT";
    $("product-status").textContent = "Product found";
    $("product-title").textContent = currentProduct.title;
    $("variant-preview").replaceChildren();
    const recognized = currentProduct.variants.filter(v => v.format);
    if (currentProduct.kind === "series") {
      $("variant-preview").textContent = "Series page found. Open each individual book page to collect its prices.";
      $("add-book").disabled = true;
    } else if (!recognized.length) {
      $("variant-preview").textContent = "No Paperback or Hardcover variants found on this product.";
      $("add-book").disabled = true;
    } else {
      $("add-book").disabled = false;
      for (const format of ["paperback", "hardcover"]) {
        const matches = recognized.filter(v => v.format === format);
        if (!matches.length) continue;
        const line = document.createElement("div");
        line.textContent = `${format[0].toUpperCase()}${format.slice(1)}: ${matches.map(v => money(v.price)).join(", ")}`;
        $("variant-preview").append(line);
      }
    }
    $("product-details").hidden = false;
    render();
  } catch (error) {
    currentProduct = null;
    $("product-status").textContent = error?.message || String(error);
    render();
  }
}

function renderBooks(series) {
  const list = $("books-list");
  list.replaceChildren();
  const books = series?.books || [];
  $("book-count").textContent = `${books.length} book${books.length === 1 ? "" : "s"}`;
  if (!books.length) {
    const empty = document.createElement("div");
    empty.className = "muted";
    empty.textContent = "No books added. Open each individual book page and choose Add book to series.";
    list.append(empty);
    return;
  }
  for (const [index, book] of books.entries()) {
    const row = document.createElement("div");
    row.className = "book-row";
    const top = document.createElement("div");
    top.className = "book-top";
    const title = document.createElement("span");
    title.className = "book-title";
    title.textContent = book.title;
    const remove = document.createElement("button");
    remove.className = "remove-book";
    remove.type = "button";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${book.title}`);
    remove.addEventListener("click", async () => {
      series.books.splice(index, 1);
      await saveState();
      render();
    });
    top.append(title, remove);
    const prices = document.createElement("div");
    prices.className = "book-prices";
    prices.textContent = `Paperback ${money(book.paperback)} · Hardcover ${money(book.hardcover)}`;
    row.append(top, prices);
    list.append(row);
  }
}

function renderTotals(series) {
  const books = series?.books || [];
  const sum = format => books.reduce((total, book) => total + (Number(book[format]) || 0), 0);
  const percent = Math.min(100, Math.max(0, Number(series?.discountPercent) || 0));
  for (const format of ["paperback", "hardcover"]) {
    const total = sum(format);
    $(`${format}-total`).textContent = books.length ? money(total) : "—";
    $(`${format}-discounted`).textContent = books.length ? money(total * (1 - percent / 100)) : "—";
  }
  $("discount-percent").value = state.defaultDiscountPercent;
  $("clear-series").disabled = !series?.books?.length;
}

function render() {
  const series = activeSeries();
  $("series-name").textContent = series?.title || "No series selected. Use a series product page to start.";
  renderBooks(series);
  renderTotals(series);
  $("add-book").disabled = !series || !currentProduct || currentProduct.kind !== "product" || series.sourceHandle === currentProduct.handle || !currentProduct.variants.some(v => v.format);
  $("set-series").disabled = !currentProduct;
}

function slug(text) {
  return text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || crypto.randomUUID();
}

$("refresh").addEventListener("click", readCurrentProduct);
chrome.tabs.onActivated.addListener(() => readCurrentProduct());
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status !== "complete") return;
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (activeTab?.id === tabId) readCurrentProduct();
});

$("new-series").addEventListener("click", async () => {
  const title = window.prompt("Enter the series name:", currentProduct?.title || "");
  if (!title?.trim()) return;
  state.currentSeries = { id: `${slug(title)}-${Date.now()}`, title: title.trim(), sourceHandle: null, books: [], discountPercent: state.defaultDiscountPercent };
  await saveState();
  render();
  showMessage("Series created. Add each individual book from its product page.");
});

$("set-series").addEventListener("click", async () => {
  if (!currentProduct) return;
  state.currentSeries = { id: `${slug(currentProduct.title)}-${Date.now()}`, title: currentProduct.title, sourceHandle: currentProduct.kind === "product" ? currentProduct.handle : null, books: [], discountPercent: state.defaultDiscountPercent };
  await saveState();
  render();
  showMessage("Started this series. Previous working series were cleared.");
});

$("add-book").addEventListener("click", async () => {
  const series = activeSeries();
  if (!series || !currentProduct) return;
  if (currentProduct.kind !== "product" || series.sourceHandle === currentProduct.handle) {
    showMessage("This is the series product page. It was not added as a book.");
    return;
  }
  const book = { title: currentProduct.title, handle: currentProduct.handle, url: currentProduct.url, paperback: null, hardcover: null };
  for (const format of ["paperback", "hardcover"]) {
    const variant = currentProduct.variants.find(v => v.format === format);
    if (variant) book[format] = variant.price;
  }
  const existingIndex = series.books.findIndex(item => item.handle === book.handle || item.url === book.url);
  if (existingIndex >= 0) series.books[existingIndex] = book;
  else series.books.push(book);
  await saveState();
  render();
  showMessage(`${book.title} ${existingIndex >= 0 ? "updated" : "added"}.`);
});

$("discount-percent").addEventListener("change", async event => {
  const value = event.target.value === "" ? 0 : Number(event.target.value);
  state.defaultDiscountPercent = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
  await chrome.storage.local.set({ [PREFERENCE_KEY]: state.defaultDiscountPercent });
  if (state.currentSeries) {
    state.currentSeries.discountPercent = state.defaultDiscountPercent;
    await saveState();
  }
  render();
});

$("clear-series").addEventListener("click", async () => {
  const series = activeSeries();
  if (!series?.books?.length) return;
  if (!window.confirm(`Remove all ${series.books.length} books from “${series.title}”?`)) return;
  series.books = [];
  await saveState();
  render();
});

(async function initialize() {
  await loadState();
  render();
  await readCurrentProduct();
})();
