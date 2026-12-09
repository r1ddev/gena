"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, PackageCheck, Pencil, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import { asRecord, findRows, getId, localToday, requestJson, stringValue, type JsonRecord } from "./api";
import { ResourcePage } from "./resource-page";
import { ProductArticle } from "./product-hover-card";
import { ProductSelect, productSelectOptions } from "./product-select";
import { cycleTableSort, filterAndSortRows, paginateRows, TableEmptyRow, TableHead, TablePagination, TABLE_PAGE_SIZE, type TableColumn, type TableSort } from "./table-controls";
import { ConfirmationModal } from "./confirmation-modal";

function formatPurchaseQuantity(value: unknown): string {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 }).format(number) : "0";
}

function formatPurchaseAmount(value: unknown): string {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(number) : "0,00";
}

function formatPurchaseDate(value: unknown): string {
  if (typeof value !== "string") return "Дата не указана";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : value;
}

function normalizePurchaseSearch(value: string): string {
  return value.trim().toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
}

function purchaseSearchText(purchase: JsonRecord): string {
  const date = typeof purchase.purchasedAt === "string" ? purchase.purchasedAt : "";
  const localizedValues = [
    formatPurchaseDate(date),
    formatPurchaseQuantity(purchase.orderedQuantity),
    formatPurchaseQuantity(purchase.receivedQuantity),
    formatPurchaseQuantity(purchase.expectedQuantity),
    formatPurchaseAmount(purchase.amountPaid),
    formatPurchaseAmount(purchase.allocatedAdditionalCost),
  ].join(" ");
  return normalizePurchaseSearch(`${JSON.stringify(purchase)} ${localizedValues}`);
}

function purchaseSummary(purchase: JsonRecord): string {
  const article = typeof purchase.sku === "string" && purchase.sku ? purchase.sku : "Артикул не указан";
  return `${article} · ${formatPurchaseDate(purchase.purchasedAt)} · ожидается ${formatPurchaseQuantity(purchase.expectedQuantity)} шт.`;
}

function PurchasePicker({
  purchases,
  selectedId,
  onSelect,
}: {
  purchases: JsonRecord[];
  selectedId: string;
  onSelect: (purchase: JsonRecord | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const selected = purchases.find((purchase) => getId(purchase) === selectedId);
  const normalizedQuery = normalizePurchaseSearch(query);
  const matches = purchases.filter((purchase) => !normalizedQuery || purchaseSearchText(purchase).includes(normalizedQuery));
  const activePurchase = activeIndex >= 0 ? matches[activeIndex] : undefined;

  function choose(purchase: JsonRecord) {
    onSelect(purchase);
    setQuery("");
    setOpen(false);
    setActiveIndex(-1);
  }

  return <div className="field wide purchase-picker-field">
    <label htmlFor="purchase-id">Закупка *</label>
    <div className="purchase-picker">
      <div className="purchase-picker-input-wrap">
        <Search size={15} aria-hidden="true" />
        <input
          id="purchase-id"
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls="purchase-options"
          aria-activedescendant={activePurchase && getId(activePurchase) ? `purchase-option-${getId(activePurchase)}` : undefined}
          autoComplete="off"
          value={open ? query : selected ? purchaseSummary(selected) : query}
          placeholder="Артикул, комментарий, количество, сумма или дата"
          onFocus={() => { setOpen(true); setQuery(""); setActiveIndex(-1); }}
          onBlur={() => { setOpen(false); setQuery(""); setActiveIndex(-1); }}
          onChange={(event) => { onSelect(null); setQuery(event.target.value); setOpen(true); setActiveIndex(0); }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && matches.length > 0) {
              event.preventDefault();
              setOpen(true);
              setActiveIndex((current) => Math.min(current + 1, matches.length - 1));
            } else if (event.key === "ArrowUp" && matches.length > 0) {
              event.preventDefault();
              setActiveIndex((current) => current <= 0 ? matches.length - 1 : current - 1);
            } else if (event.key === "Enter" && open && matches.length > 0) {
              event.preventDefault();
              choose(matches[activeIndex >= 0 ? activeIndex : 0]);
            } else if (event.key === "Escape") {
              setOpen(false); setQuery(""); setActiveIndex(-1);
            }
          }}
        />
      </div>
      {open && <div id="purchase-options" className="purchase-picker-options" role="listbox" aria-label="Найденные закупки">
        {matches.length === 0 ? <div className="purchase-picker-empty">Закупки не найдены</div> : matches.map((purchase, index) => {
          const id = getId(purchase);
          if (!id) return null;
          const article = typeof purchase.sku === "string" && purchase.sku ? purchase.sku : "Артикул не указан";
          const note = typeof purchase.note === "string" ? purchase.note.trim() : "";
          return <div
            id={`purchase-option-${id}`}
            key={id}
            className={`purchase-picker-option ${index === activeIndex ? "active" : ""} ${id === selectedId ? "selected" : ""}`}
            role="option"
            aria-selected={id === selectedId}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(purchase)}
          >
            <span className="purchase-picker-option-title">Артикул <ProductArticle identifier={article} productId={typeof purchase.productId === "string" ? purchase.productId : null} fallback={purchase} stopClickPropagation /></span>
            <span className="purchase-picker-option-details">
              {formatPurchaseDate(purchase.purchasedAt)} · заказано {formatPurchaseQuantity(purchase.orderedQuantity)} · принято {formatPurchaseQuantity(purchase.receivedQuantity)} · ожидается {formatPurchaseQuantity(purchase.expectedQuantity)} шт. · товар {formatPurchaseAmount(purchase.amountPaid)} ₽ · доп. расходы {formatPurchaseAmount(purchase.allocatedAdditionalCost)} ₽
            </span>
            {note && <span className="purchase-picker-option-comment">{note}</span>}
          </div>;
        })}
      </div>}
    </div>
  </div>;
}

export function PurchasesWorkspace() {
  const [refreshKey, setRefreshKey] = useState(0);
  const [purchases, setPurchases] = useState<JsonRecord[]>([]);
  const [products, setProducts] = useState<JsonRecord[]>([]);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [receiptError, setReceiptError] = useState("");
  const [receiptSuccess, setReceiptSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const [purchaseFormOpen, setPurchaseFormOpen] = useState(false);
  const [purchaseDate, setPurchaseDate] = useState(localToday());
  const [purchaseDraftLines, setPurchaseDraftLines] = useState<{ id?: string; productId: string; quantity: string; amountPaid: string; note?: string }[]>([{ productId: "", quantity: "", amountPaid: "" }]);
  const [additionalCost, setAdditionalCost] = useState("0");
  const [purchaseNote, setPurchaseNote] = useState("");
  const [purchaseFormError, setPurchaseFormError] = useState("");
  const [editingPurchaseId, setEditingPurchaseId] = useState("");
  const [purchaseNotesDiffer, setPurchaseNotesDiffer] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [receivedAt, setReceivedAt] = useState(localToday());
  const [lines, setLines] = useState<{ productId: string; quantity: string }[]>([]);
  const [note, setNote] = useState("");
  const [editingReceiptId, setEditingReceiptId] = useState("");
  const [receiptDeleteId, setReceiptDeleteId] = useState("");
  const [historyPurchaseId, setHistoryPurchaseId] = useState("");
  const [historyFilters, setHistoryFilters] = useState<Record<string, string>>({});
  const [historySort, setHistorySort] = useState<TableSort>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const catalog = products.filter((product) => typeof product.id === "string");
  const catalogOptions = productSelectOptions(catalog);

  const refreshPurchases = useCallback(async () => {
    const [purchaseResult, productResult] = await Promise.allSettled([requestJson("/api/purchases"), requestJson("/api/product-options")]);
    if (purchaseResult.status === "fulfilled") setPurchases(findRows(purchaseResult.value));
    else setPurchases([]);
    if (productResult.status === "fulfilled") setProducts(findRows(productResult.value));
    else setProducts([]);
  }, []);
  useEffect(() => { void refreshPurchases(); }, [refreshPurchases, refreshKey]);

  const selectedPurchase = purchases.find((purchase) => getId(purchase) === selectedId) ?? null;
  const receiptRows: JsonRecord[] = purchases.flatMap<JsonRecord>((purchase) => {
    if (!Array.isArray(purchase.receipts)) return [];
    return purchase.receipts.flatMap<JsonRecord>((value) => {
      const receipt = asRecord(value);
      const receiptId = receipt ? getId(receipt) : null;
      if (!receipt || !receiptId) return [];
      const receiptLines = Array.isArray(receipt.lines) ? receipt.lines.map(asRecord).filter((line): line is JsonRecord => line !== null) : [];
      const totalQuantity = receiptLines.reduce((sum, line) => sum + Number(line.quantity ?? 0), 0);
      return [{
        ...receipt,
        id: receiptId,
        purchaseId: getId(purchase) ?? "",
        purchaseSku: typeof purchase.sku === "string" ? purchase.sku : "",
        purchaseProductId: typeof purchase.productId === "string" ? purchase.productId : null,
        purchaseDate: purchase.purchasedAt,
        actualLines: receiptLines,
        actualArticles: receiptLines.map((line) => stringValue(line.sku) ?? "").join(" "),
        totalQuantity,
      }];
    });
  });
  const historyColumns: TableColumn<JsonRecord>[] = [
    { key: "receivedAt", label: "Дата", kind: "date", filterable: false },
    { key: "purchaseSku", label: "Закупка", kind: "identifier" },
    { key: "actualArticles", label: "Что приехало", kind: "text", value: (row) => row.actualArticles },
    { key: "totalQuantity", label: "Количество", kind: "quantity" },
    { key: "note", label: "Комментарий", kind: "text" },
  ];
  const historyPurchase = purchases.find((purchase) => getId(purchase) === historyPurchaseId) ?? null;
  const receiptRowsForHistory = historyPurchaseId ? receiptRows.filter((receipt) => receipt.purchaseId === historyPurchaseId) : receiptRows;
  const visibleReceiptRows = filterAndSortRows(receiptRowsForHistory, historyColumns, historyFilters, historySort);
  const receiptPagination = paginateRows(visibleReceiptRows, historyPage);
  const purchaseGoodsTotal = purchaseDraftLines.reduce((total, line) => {
    const value = Number(line.amountPaid);
    return total + (Number.isFinite(value) ? value : 0);
  }, 0);
  const purchaseGrandTotal = purchaseGoodsTotal + (Number.isFinite(Number(additionalCost)) ? Number(additionalCost) : 0);

  function updateHistoryFilter(key: string, value: string) {
    setHistoryFilters((current) => ({ ...current, [key]: value }));
    setHistoryPage(1);
  }

  function updateHistorySort(key: string) {
    setHistorySort((current) => cycleTableSort(current, key));
    setHistoryPage(1);
  }

  function togglePurchaseForm() {
    const open = !purchaseFormOpen;
    setPurchaseFormOpen(open);
    setEditingPurchaseId("");
    setPurchaseNotesDiffer(false);
    setPurchaseFormError("");
    if (open) {
      setPurchaseDate(localToday());
      setPurchaseDraftLines([{ productId: "", quantity: "", amountPaid: "" }]);
      setAdditionalCost("0");
      setPurchaseNote("");
    }
  }

  function editPurchaseBatch(purchase: JsonRecord) {
    const id = getId(purchase);
    if (!id) return;
    const batchId = typeof purchase.batchId === "string" ? purchase.batchId : "";
    const batchLines = batchId ? purchases.filter((line) => line.batchId === batchId) : [purchase];
    const batchNotes = batchLines.map((line) => typeof line.note === "string" ? line.note : "");
    const notesDiffer = new Set(batchNotes).size > 1;
    setEditingPurchaseId(id);
    setPurchaseDate(typeof purchase.purchasedAt === "string" ? purchase.purchasedAt.slice(0, 10) : localToday());
    setAdditionalCost(String(purchase.batchAdditionalCost ?? "0"));
    setPurchaseNote(notesDiffer ? "" : batchNotes[0] ?? "");
    setPurchaseNotesDiffer(notesDiffer);
    setPurchaseDraftLines(batchLines.map((line) => ({
      id: getId(line) ?? undefined,
      productId: typeof line.productId === "string" ? line.productId : "",
      quantity: String(line.orderedQuantity ?? ""),
      amountPaid: String(line.amountPaid ?? ""),
      note: typeof line.note === "string" ? line.note : "",
    })));
    setPurchaseFormError("");
    setPurchaseFormOpen(true);
    requestAnimationFrame(() => document.getElementById("purchase-batch-form")?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  function showPurchaseReceipts(purchase: JsonRecord) {
    const id = getId(purchase);
    if (!id) return;
    setHistoryPurchaseId(id);
    setHistoryFilters({});
    setHistoryPage(1);
    setEditingReceiptId("");
    setSelectedId(id);
    const expectedQuantity = Number(purchase.expectedQuantity);
    setLines([{
      productId: typeof purchase.productId === "string" ? purchase.productId : "",
      quantity: Number.isFinite(expectedQuantity) && expectedQuantity > 0 ? String(expectedQuantity) : "",
    }]);
    setReceivedAt(localToday());
    setNote("");
    setError("");
    setSuccess("");
    setReceiptError("");
    setReceiptSuccess("");
    document.getElementById("receipt-form")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function resetReceiptForm() {
    setEditingReceiptId(""); setSelectedId(""); setLines([]); setNote(""); setReceivedAt(localToday());
    setReceiptError(""); setReceiptSuccess("");
  }

  async function submitReceipt(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !selectedPurchase) {
      setReceiptError("Выберите закупку из списка.");
      setReceiptSuccess("");
      return;
    }
    if (lines.length === 0 || lines.some((line) => !line.productId || !line.quantity || !Number.isInteger(Number(line.quantity)) || Number(line.quantity) <= 0)) {
      setReceiptError("Укажите, какие товары приехали и сколько штук.");
      setReceiptSuccess("");
      return;
    }
    setBusy(true); setError(""); setSuccess(""); setReceiptError(""); setReceiptSuccess("");
    try {
      const body = { ...(editingReceiptId ? {} : { purchaseId: selectedId }), receivedAt, lines: lines.map((line) => ({ productId: line.productId, quantity: Number(line.quantity) })), note };
      await requestJson(editingReceiptId ? `/api/purchases/receipts?id=${encodeURIComponent(editingReceiptId)}` : "/api/purchases/receipts", { method: editingReceiptId ? "PATCH" : "POST", body: JSON.stringify(body) });
      const message = editingReceiptId ? "Приёмка изменена." : "Приёмка записана.";
      resetReceiptForm(); setReceiptSuccess(message); setRefreshKey((value) => value + 1);
    } catch (reason) {
      setReceiptError(reason instanceof Error ? reason.message : "Не удалось записать приёмку.");
    }
    finally { setBusy(false); }
  }

  function editReceipt(receipt: JsonRecord) {
    const receiptId = getId(receipt);
    if (!receiptId) return;
    setReceiptError(""); setReceiptSuccess("");
    setEditingReceiptId(receiptId);
    setSelectedId(typeof receipt.purchaseId === "string" ? receipt.purchaseId : "");
    setReceivedAt(typeof receipt.receivedAt === "string" ? receipt.receivedAt.slice(0, 10) : localToday());
    setNote(typeof receipt.note === "string" ? receipt.note : "");
    const receiptLines = Array.isArray(receipt.actualLines) ? receipt.actualLines.map(asRecord).filter((line): line is JsonRecord => line !== null) : [];
    setLines(receiptLines.map((line) => ({ productId: typeof line.productId === "string" ? line.productId : "", quantity: String(line.quantity ?? "") })));
    setError(""); setSuccess("");
    document.getElementById("receipt-form")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function deleteReceipt(receipt: JsonRecord) {
    const id = getId(receipt);
    if (!id) return;
    setReceiptDeleteId(id);
  }

  async function confirmDeleteReceipt() {
    const id = receiptDeleteId;
    if (!id) return;
    setReceiptDeleteId("");
    setBusy(true); setError(""); setSuccess("");
    try {
      await requestJson(`/api/purchases/receipts?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (editingReceiptId === id) resetReceiptForm();
      setSuccess("Приёмка удалена."); setRefreshKey((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось удалить приёмку"); }
    finally { setBusy(false); }
  }

  async function togglePurchaseStatus(purchase: JsonRecord) {
    const id = getId(purchase);
    if (!id) return;
    const nextStatus = purchase.status === "completed" ? "open" : "completed";
    setBusy(true); setError(""); setSuccess("");
    try {
      await requestJson(`/api/purchases?id=${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status: nextStatus }) });
      setSuccess(nextStatus === "completed" ? "Закупка завершена. Себестоимость пересчитана по фактическим приёмкам." : "Закупка возобновлена. Её приёмки исключены из средней себестоимости.");
      setRefreshKey((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось изменить статус закупки"); }
    finally { setBusy(false); }
  }

  async function submitPurchaseBatch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPurchaseFormError(""); setError(""); setSuccess("");
    const validLines = purchaseDraftLines.every((line) => line.productId && Number.isInteger(Number(line.quantity)) && Number(line.quantity) > 0 && line.amountPaid !== "" && Number.isFinite(Number(line.amountPaid)) && Number(line.amountPaid) >= 0);
    if (!purchaseDate || !validLines || !Number.isFinite(Number(additionalCost)) || Number(additionalCost) < 0) {
      setPurchaseFormError("Заполните дату, товар, количество и стоимость для каждой позиции.");
      return;
    }
    const merchandiseTotal = purchaseDraftLines.reduce((total, line) => total + Number(line.amountPaid), 0);
    if (Number(additionalCost) > 0 && merchandiseTotal <= 0) {
      setPurchaseFormError("Добавьте стоимость хотя бы одного товара, чтобы распределить доставку и таможню пропорционально.");
      return;
    }
    setBusy(true);
    try {
      await requestJson(editingPurchaseId ? `/api/purchases?id=${encodeURIComponent(editingPurchaseId)}` : "/api/purchases", {
        method: editingPurchaseId ? "PATCH" : "POST",
        body: JSON.stringify({
          purchasedAt: purchaseDate,
          additionalCost,
          note: purchaseNote,
          lines: purchaseDraftLines.map((line) => ({ ...(line.id ? { id: line.id } : {}), ...(line.note === undefined ? {} : { note: line.note }), productId: line.productId, orderedQuantity: Number(line.quantity), amountPaid: line.amountPaid })),
        }),
      });
      setPurchaseFormOpen(false);
      setEditingPurchaseId("");
      setPurchaseNotesDiffer(false);
      setPurchaseDate(localToday());
      setPurchaseDraftLines([{ productId: "", quantity: "", amountPaid: "" }]);
      setAdditionalCost("0"); setPurchaseNote("");
      setSuccess(editingPurchaseId ? "Закупка изменена. Дополнительные расходы распределены между товарами." : "Закупка с позициями записана. Дополнительные расходы распределены между товарами.");
      setRefreshKey((value) => value + 1);
    } catch (reason) {
      setPurchaseFormError(reason instanceof Error ? reason.message : "Не удалось записать закупку.");
    } finally { setBusy(false); }
  }

  return <>
    {error && <div className="error-banner" role="alert"><AlertCircle size={15} />{error}</div>}
    {success && <div className="success-banner" role="status"><CheckCircle2 size={15} />{success}</div>}
    <ResourcePage refreshKey={refreshKey} onMutation={() => setRefreshKey((value) => value + 1)} actions={<button type="button" className="button" onClick={togglePurchaseForm}>{purchaseFormOpen ? <X size={15} /> : <Plus size={15} />}{purchaseFormOpen ? "Закрыть форму" : "Новая закупка"}</button>} beforeTable={purchaseFormOpen ? <section className="panel form-panel" id="purchase-batch-form" aria-label={editingPurchaseId ? "Редактирование закупки с несколькими товарами" : "Новая закупка с несколькими товарами"}>
      <div className="panel-head"><h2>{editingPurchaseId ? "Редактирование закупки" : "Новая закупка"}</h2><span className="small-note">Поля со звёздочкой обязательны</span></div>
      <form className="panel-body" onSubmit={submitPurchaseBatch}>
        <div className="form-grid">
          <div className="field"><label htmlFor="purchase-batch-date">Дата закупки *</label><input id="purchase-batch-date" type="date" required value={purchaseDate} onChange={(event) => setPurchaseDate(event.target.value)} /></div>
          <div className="field"><label htmlFor="purchase-additional-cost">Доставка, таможня и другие расходы, ₽</label><input id="purchase-additional-cost" type="number" min="0" step="0.01" value={additionalCost} onChange={(event) => setAdditionalCost(event.target.value)} /></div>
          <div className="field wide"><label htmlFor="purchase-batch-note">Комментарий к закупке</label><textarea id="purchase-batch-note" rows={3} value={purchaseNote} onChange={(event) => { const value = event.target.value; setPurchaseNote(value); setPurchaseNotesDiffer(false); if (editingPurchaseId) setPurchaseDraftLines((current) => current.map((line) => ({ ...line, note: value }))); }} />{purchaseNotesDiffer && <span className="form-help">Комментарии в строках различаются. Оставьте поле пустым, чтобы сохранить их отдельно; введите текст, чтобы заменить комментарии во всех строках.</span>}</div>
        </div>
        <div className="receipt-lines-editor purchase-batch-lines">
          <div className="receipt-lines-title"><strong>Товары в закупке</strong><button type="button" className="button secondary small" onClick={() => setPurchaseDraftLines((current) => [...current, { productId: "", quantity: "", amountPaid: "" }])}><Plus size={14} /> Добавить товар</button></div>
          {purchaseDraftLines.map((line, index) => <div className="purchase-line-editor" key={line.id ?? `purchase-line-${index}`}>
            <div className="field"><label htmlFor={`purchase-product-${index}`}>Товар *</label><ProductSelect id={`purchase-product-${index}`} required value={line.productId} products={catalogOptions} onChange={(productId) => setPurchaseDraftLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, productId } : item))} /></div>
            <div className="field"><label htmlFor={`purchase-quantity-${index}`}>Количество, шт. *</label><input id={`purchase-quantity-${index}`} type="number" min="1" step="1" required value={line.quantity} onChange={(event) => setPurchaseDraftLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, quantity: event.target.value } : item))} /></div>
            <div className="field"><label htmlFor={`purchase-line-amount-${index}`}>Стоимость позиции, ₽ *</label><input id={`purchase-line-amount-${index}`} type="number" min="0" step="0.01" required value={line.amountPaid} onChange={(event) => setPurchaseDraftLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, amountPaid: event.target.value } : item))} /></div>
            <button type="button" className="icon-button receipt-line-remove" aria-label="Убрать товар из закупки" disabled={purchaseDraftLines.length <= 1} onClick={() => setPurchaseDraftLines((current) => current.filter((_, itemIndex) => itemIndex !== index))}><X size={15} /></button>
          </div>)}
          <p className="form-help">Стоимость позиции — сумма за всё указанное количество. Доставка, таможня и другие общие расходы распределяются между товарами пропорционально стоимости позиций.</p>
          <div className="purchase-batch-total"><span>Итого товары</span><strong>{formatPurchaseAmount(purchaseGoodsTotal)} ₽</strong><span>Общие расходы</span><strong>{formatPurchaseAmount(additionalCost)} ₽</strong><span>Всего</span><strong>{formatPurchaseAmount(purchaseGrandTotal)} ₽</strong></div>
        </div>
        {purchaseFormError && <div className="error-banner" role="alert"><AlertCircle size={15} />{purchaseFormError}</div>}
        {catalog.length === 0 && <p className="form-help">Сначала добавьте товары в каталог.</p>}
        <div className="form-actions"><button type="button" className="button secondary" onClick={togglePurchaseForm}>Отмена</button><button className="button" disabled={busy || catalog.length === 0}>{busy ? "Сохраняем…" : editingPurchaseId ? "Сохранить изменения" : "Записать закупку"}</button></div>
      </form>
    </section> : null} config={{
      title: "Закупки", eyebrow: "Товары и себестоимость",
      description: "В одной закупке можно указать несколько товаров и их стоимость отдельно. Доставка, таможня и другие общие расходы распределяются пропорционально стоимости позиций.",
      collectionUrl: "/api/purchases", createUrl: "/api/purchases", createLabel: "Новая закупка",
      hideCreate: true,
      fields: [
        { name: "productId", label: "Товар *", type: "select", optionsFrom: "/api/product-options", required: true },
        { name: "purchasedAt", label: "Дата закупки *", type: "date", required: true },
        { name: "orderedQuantity", label: "Заказано, шт. *", type: "number", step: "1", min: "1", required: true },
        { name: "amountPaid", label: "Стоимость позиции, ₽ *", type: "number", step: "0.01", required: true },
        { name: "note", label: "Комментарий", type: "textarea", wide: true },
      ],
      columns: [
        { key: "purchasedAt", label: "Дата", kind: "date" }, { key: "title", label: "Товар", primary: true },
        {
          key: "quantities",
          label: "Количество",
          kind: "text",
          sortable: true,
          value: (row) => `${row.orderedQuantity ?? 0} ${row.receivedQuantity ?? 0} ${row.expectedQuantity ?? 0}`,
          render: (row) => <div className="purchase-quantity-summary">
            <strong>Заказано {formatPurchaseQuantity(row.orderedQuantity)} шт.</strong>
            <span>Принято {formatPurchaseQuantity(row.receivedQuantity)} · осталось {formatPurchaseQuantity(row.expectedQuantity)}</span>
          </div>,
        },
        { key: "amountPaid", label: "Стоимость позиции", kind: "money" },
        { key: "allocatedAdditionalCost", label: "Доставка / таможня", kind: "money", value: (row) => row.allocatedAdditionalCost, render: (row) => Number(row.batchAdditionalCost ?? 0) > 0 ? <div className="purchase-extra-cost"><strong>{formatPurchaseAmount(row.allocatedAdditionalCost)} ₽</strong><span>доля из {formatPurchaseAmount(row.batchAdditionalCost)} ₽</span></div> : "—" },
        { key: "receiptStatus", label: "Приёмка", kind: "status" }, { key: "note", label: "Комментарий" },
      ],
      deleteUrl: (row) => typeof row.id === "string" ? `/api/purchases?id=${encodeURIComponent(row.id)}` : null,
      emptyTitle: "Закупок пока нет", emptyDescription: "Создайте закупку. Приёмка сразу добавит товар на склад, а средняя себестоимость начнёт учитывать её после завершения закупки.",
    }} rowActions={(row) => {
      const completed = row.status === "completed";
      const receiptCount = Array.isArray(row.receipts) ? row.receipts.length : 0;
      return <>
        <button type="button" className="icon-button" aria-label={`Редактировать закупку ${String(row.sku ?? "")}`} title="Редактировать закупку" disabled={busy} onClick={() => editPurchaseBatch(row)}><Pencil size={14} /></button>
        <button type="button" className="button secondary small" aria-label={`Показать приёмки закупки ${String(row.sku ?? "")}`} onClick={() => showPurchaseReceipts(row)}>Приёмки ({receiptCount})</button>
        <button type="button" className="button secondary small" disabled={busy} aria-label={`${completed ? "Возобновить" : "Завершить"} закупку`} onClick={() => void togglePurchaseStatus(row)}>{completed ? <><RotateCcw size={14} /> Возобновить</> : <><CheckCircle2 size={14} /> Завершить закупку</>}</button>
      </>;
    }} />

    <section className="panel" id="receipt-form" style={{ marginTop: 16 }}>
      <div className="panel-head"><h2>{editingReceiptId ? "Изменить приёмку" : "Приёмка закупки"}</h2><PackageCheck size={17} color="#178b63" /></div>
      <form className="panel-body" onSubmit={submitReceipt}>
        <div className="form-grid">
          {editingReceiptId ? <div className="field wide"><label>Закупка</label><div className="receipt-purchase-readonly">{selectedPurchase ? <><ProductArticle identifier={String(selectedPurchase.sku ?? "Артикул не указан")} productId={String(selectedPurchase.productId ?? "")} fallback={selectedPurchase} /> · {formatPurchaseDate(selectedPurchase.purchasedAt)} · товар с долей расходов {formatPurchaseAmount(selectedPurchase.amountIncludingAdditionalCost)} ₽</> : "Закупка"}</div></div> : <PurchasePicker purchases={purchases} selectedId={selectedId} onSelect={(purchase) => {
            setReceiptError(""); setReceiptSuccess("");
            if (!purchase) { setSelectedId(""); setLines([]); return; }
            const id = getId(purchase);
            const expectedQuantity = Number(purchase.expectedQuantity);
            setSelectedId(id ?? "");
            setLines([{ productId: String(purchase.productId ?? ""), quantity: Number.isFinite(expectedQuantity) && expectedQuantity > 0 ? String(expectedQuantity) : "" }]);
          }} />}
          <div className="field"><label htmlFor="receipt-date">Дата приёмки *</label><input id="receipt-date" type="date" required value={receivedAt} onChange={(event) => setReceivedAt(event.target.value)} /></div>
          <div className="field wide"><label htmlFor="receipt-note">Комментарий</label><input id="receipt-note" value={note} onChange={(event) => setNote(event.target.value)} /></div>
        </div>
        <div className="receipt-lines-editor">
          <div className="receipt-lines-title"><strong>Фактически приехало</strong><button type="button" className="button secondary small" onClick={() => setLines((current) => [...current, { productId: "", quantity: "" }])}><Plus size={14} /> Добавить товар</button></div>
          {lines.map((line, index) => <div className="receipt-line-editor" key={`${editingReceiptId || selectedId}-${index}`}>
            <div className="field"><label htmlFor={`receipt-product-${index}`}>Товар *</label><ProductSelect id={`receipt-product-${index}`} required value={line.productId} products={productSelectOptions(catalog)} onChange={(productId) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, productId } : item))} /></div>
            <div className="field"><label htmlFor={`receipt-quantity-${index}`}>Количество, шт. *</label><input id={`receipt-quantity-${index}`} type="number" min="1" step="1" required value={line.quantity} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, quantity: event.target.value } : item))} /></div>
            <button type="button" className="icon-button receipt-line-remove" aria-label="Убрать товар из приёмки" disabled={lines.length <= 1} onClick={() => setLines((current) => current.filter((_, itemIndex) => itemIndex !== index))}><X size={15} /></button>
          </div>)}
          <p className="form-help">Приёмка сразу меняет остаток. Средняя себестоимость начнёт учитывать закупку только после завершения и рассчитается по всему фактически принятому количеству.</p>
        </div>
        {receiptError && <div className="error-banner" role="alert"><AlertCircle size={15} />{receiptError}</div>}
        {receiptSuccess && <div className="success-banner" role="status"><CheckCircle2 size={15} />{receiptSuccess}</div>}
        <div className="form-actions">
          {editingReceiptId && <button type="button" className="button secondary" disabled={busy} onClick={resetReceiptForm}>Отмена</button>}
          <button className="button" disabled={busy || purchases.length === 0 || catalog.length === 0}>{busy ? "Сохраняем…" : editingReceiptId ? "Сохранить приёмку" : "Записать приёмку"}</button>
        </div>
        {purchases.length === 0 && <p className="form-help">Сначала добавьте закупку.</p>}
        {catalog.length === 0 && <p className="form-help">Сначала добавьте товары в каталог.</p>}
      </form>
    </section>

    <section className="panel" id="receipt-history" style={{ marginTop: 16 }}>
      <div className="panel-head"><div><h2>{historyPurchaseId ? `Приёмки закупки ${String(historyPurchase?.sku ?? "")}` : "История приёмок"}</h2><span className="small-note">{receiptRowsForHistory.length} записей</span></div>{historyPurchaseId && <button type="button" className="button secondary small" onClick={() => { setHistoryPurchaseId(""); setHistoryPage(1); }}>Все приёмки</button>}</div>
      <div className="table-wrap"><table>
        <TableHead columns={historyColumns} rows={receiptRowsForHistory} filters={historyFilters} onFilter={updateHistoryFilter} sort={historySort} onSort={updateHistorySort} trailingHeaders={["Действия"]} />
        <tbody>{visibleReceiptRows.length === 0 ? <TableEmptyRow colSpan={6} message={receiptRowsForHistory.length === 0 ? historyPurchaseId ? "У этой закупки пока нет приёмок." : "Приёмок пока нет." : "По фильтрам ничего не найдено."} onClear={Object.values(historyFilters).some(Boolean) ? () => { setHistoryFilters({}); setHistoryPage(1); } : undefined} /> : receiptPagination.rows.map((receipt) => <tr key={String(receipt.id)}>
          <td className="number">{formatPurchaseDate(receipt.receivedAt)}</td>
          <td><ProductArticle identifier={String(receipt.purchaseSku || "Артикул не указан")} productId={typeof receipt.purchaseProductId === "string" ? receipt.purchaseProductId : null} fallback={receipt} /></td>
          <td><div className="supply-article-list">{(Array.isArray(receipt.actualLines) ? receipt.actualLines : []).map((value, index) => { const line = asRecord(value); if (!line) return null; return <span className="supply-article-chip" key={String(line.id ?? index)}><ProductArticle identifier={String(line.sku || "Артикул не указан")} productId={typeof line.productId === "string" ? line.productId : null} fallback={line} /><strong>× {formatPurchaseQuantity(line.quantity)}</strong></span>; })}</div></td>
          <td className="number">{formatPurchaseQuantity(receipt.totalQuantity)}</td>
          <td>{String(receipt.note ?? "") || "—"}</td>
          <td><div className="row-actions"><button type="button" className="icon-button" aria-label="Изменить приёмку" onClick={() => editReceipt(receipt)}><Pencil size={14} /></button><button type="button" className="icon-button danger" aria-label="Удалить приёмку" disabled={busy} onClick={() => void deleteReceipt(receipt)}><Trash2 size={14} /></button></div></td>
        </tr>)}</tbody>
      </table></div>
      <TablePagination page={receiptPagination.page} pageSize={TABLE_PAGE_SIZE} total={visibleReceiptRows.length} label="История приёмок" onPageChange={setHistoryPage} />
    </section>
    <ConfirmationModal
      open={Boolean(receiptDeleteId)}
      title="Удалить приёмку?"
      description="Остаток и себестоимость пересчитаются без неё."
      confirmLabel="Удалить"
      busy={busy}
      onCancel={() => setReceiptDeleteId("")}
      onConfirm={() => void confirmDeleteReceipt()}
    />
  </>;
}
