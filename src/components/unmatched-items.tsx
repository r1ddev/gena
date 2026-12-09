"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Link2, Plus, XCircle } from "lucide-react";
import { asRecord, findRows, getId, requestJson, type JsonRecord } from "./api";
import { OZON_SYNC_COMPLETED_EVENT } from "./ozon-sync-events";
import { cycleTableSort, filterAndSortRows, paginateRows, TableEmptyRow, TableHead, TablePagination, TABLE_PAGE_SIZE, type TableColumn, type TableSort } from "./table-controls";
import { ProductImageInput } from "./product-image-input";
import { notifyProductCatalogChanged, PRODUCT_CATALOG_CHANGED_EVENT, ProductArticle } from "./product-hover-card";
import { ProductSelect, productSelectOptions, type ProductSelectOption } from "./product-select";
import { OzonOrderLink } from "./ozon-order-link";
import { OzonAccrualLink } from "./ozon-accrual-link";
import { ozonReturnStatusLabel } from "@/ozon/return-status";

type DispositionView = "pending" | "ignored";
const sourceLabels: Record<string, string> = {
  finance: "Начисление по заказу",
  order: "Товар в заказе",
  return: "Возврат",
  writeoff: "Списание Ozon",
  buyout: "Выкуп Ozon",
  other: "Другая запись Ozon",
};
const sourceCountForms: Record<string, [string, string, string]> = {
  finance: ["денежная строка по заказу", "денежные строки по заказам", "денежных строк по заказам"],
  order: ["позиция заказа", "позиции заказов", "позиций заказов"],
  return: ["возврат", "возврата", "возвратов"],
  writeoff: ["списание Ozon", "списания Ozon", "списаний Ozon"],
  buyout: ["отчёт о выкупе", "отчёта о выкупе", "отчётов о выкупе"],
  other: ["другая запись", "другие записи", "других записей"],
};

function offerIdFor(row: JsonRecord) { return typeof row.offerId === "string" ? row.offerId : ""; }
function ozonSkuFor(row: JsonRecord) { return typeof row.ozonSku === "string" ? row.ozonSku : ""; }
function articleFor(row: JsonRecord) { return offerIdFor(row); }
function nameFor(row: JsonRecord) {
  const title = typeof row.title === "string" ? row.title.trim() : "";
  return title && title !== `Ozon SKU ${ozonSkuFor(row)}` ? title : "";
}
function sourceInfoFor(row: JsonRecord) { return asRecord(row.sourceInfo) ?? {}; }
function sourceCountLabel(kind: string, count: number) {
  const forms = sourceCountForms[kind] ?? sourceCountForms.other;
  const mod100 = count % 100;
  const mod10 = count % 10;
  const form = mod100 >= 11 && mod100 <= 14 ? forms[2] : mod10 === 1 ? forms[0] : mod10 >= 2 && mod10 <= 4 ? forms[1] : forms[2];
  return `${count} ${form}`;
}
function money(value: unknown) {
  if (value === null || value === undefined || value === "") return "";
  const amount = Number(value);
  return Number.isFinite(amount) ? `${amount < 0 ? "−" : amount > 0 ? "+" : ""}${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(Math.abs(amount))} ₽` : "";
}
function sourceDetailParts(row: JsonRecord) {
  const source = sourceInfoFor(row);
  const isFinance = source.kind === "finance";
  const accrualNumber = isFinance
    ? typeof source.accrualNumber === "string" && source.accrualNumber
      ? source.accrualNumber
      : typeof source.postingNumber === "string" ? source.postingNumber : ""
    : "";
  const orderNumbers = isFinance ? [] : [
    ...(typeof source.postingNumber === "string" && source.postingNumber ? [source.postingNumber] : []),
    ...(Array.isArray(source.orderNumbers) ? source.orderNumbers.filter((value): value is string => typeof value === "string" && value.length > 0) : []),
  ];
  const postingNumbers = [...new Set(orderNumbers)];
  const amount = money(source.amount);
  const dateValue = typeof source.accrualDate === "string" ? source.accrualDate : "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? dateValue.split("-").reverse().join(".") : dateValue;
  const quantity = source.quantity != null ? `${String(source.quantity)} шт.` : "";
  const destination = source.destination === "seller" ? "возврат тебе" : source.destination === "ozon" ? "возврат на склад Ozon" : "";
  const status = source.kind === "return" ? ozonReturnStatusLabel(source.status, row.raw) : typeof source.status === "string" && source.status ? source.status : "";
  return { accrualNumber, postingNumbers, otherDetails: [amount, quantity, destination, status, date].filter(Boolean) };
}
function sourceDetailsText(row: JsonRecord) {
  const { accrualNumber, postingNumbers, otherDetails } = sourceDetailParts(row);
  return [
    ...(accrualNumber ? [`Начисление ${accrualNumber}`] : []),
    ...postingNumbers.map((number) => `Заказ ${number}`),
    ...otherDetails,
  ].join(" · ") || "Источник указан Ozon";
}
function sourceDetails(row: JsonRecord) {
  const { accrualNumber, postingNumbers, otherDetails } = sourceDetailParts(row);
  const parts = [
    ...(accrualNumber ? [<span key="accrual">Начисление <OzonAccrualLink accrualNumber={accrualNumber} /></span>] : []),
    ...postingNumbers.map((postingNumber) => <span key={`posting-${postingNumber}`}>Заказ <OzonOrderLink postingNumber={postingNumber} /></span>),
    ...otherDetails,
  ];
  if (!parts.length) return "Источник указан Ozon";
  return <>{parts.map((part, index) => <Fragment key={index}>{index > 0 && " · "}{part}</Fragment>)}</>;
}

const unmatchedColumns: TableColumn<JsonRecord>[] = [
  { key: "article", label: "Артикул / SKU Ozon", value: (row) => [offerIdFor(row), ozonSkuFor(row)].filter(Boolean).join(" ") },
  { key: "source", label: "Источник и сумма", value: (row) => `${sourceLabels[String(sourceInfoFor(row).kind ?? "other")] ?? sourceLabels.other} ${sourceDetailsText(row)}` },
  { key: "firstSeenAt", label: "Впервые замечен", kind: "date" },
  { key: "action", label: "Действие", sortable: false, filterable: false },
];

export function UnmatchedItems() {
  const [rows, setRows] = useState<JsonRecord[]>([]);
  const [disposition, setDisposition] = useState<DispositionView>("pending");
  const [counts, setCounts] = useState<Record<DispositionView, number | null>>({ pending: null, ignored: null });
  const [sourceCounts, setSourceCounts] = useState<Record<string, unknown>>({});
  const [products, setProducts] = useState<ProductSelectOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState("");
  const [mode, setMode] = useState<Record<string, "map" | "create" | undefined>>({});
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [productDrafts, setProductDrafts] = useState<Record<string, Record<string, string>>>({});
  const [productImages, setProductImages] = useState<Record<string, File | null>>({});
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<TableSort>(null);
  const [page, setPage] = useState(1);
  const requestSequence = useRef(0);
  const visibleRows = useMemo(() => filterAndSortRows(rows, unmatchedColumns, filters, sort), [rows, filters, sort]);
  const localPagination = useMemo(() => paginateRows(visibleRows, page), [visibleRows, page]);
  const hasActiveFilters = Object.values(filters).some((value) => value.trim());

  function updateFilter(key: string, value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  function updateSort(key: string) {
    setSort((current) => cycleTableSort(current, key));
    setPage(1);
  }

  const refresh = useCallback(async (requestedDisposition: DispositionView = disposition) => {
    const sequence = ++requestSequence.current;
    setLoading(true); setError("");
    setRows([]);
    try {
      const response = await requestJson(`/api/external-items?disposition=${requestedDisposition}`);
      if (sequence !== requestSequence.current) return;
      const nextRows = findRows(response);
      setRows(nextRows);
      setCounts((current) => ({ ...current, [requestedDisposition]: nextRows.length }));
      if (requestedDisposition === "pending") setSourceCounts(asRecord(asRecord(response)?.sourceCounts) ?? {});
    }
    catch (reason) {
      if (sequence !== requestSequence.current) return;
      setRows([]);
      setCounts((current) => ({ ...current, [requestedDisposition]: 0 }));
      setError(reason instanceof Error ? reason.message : "Не удалось загрузить записи Ozon");
    }
    finally { if (sequence === requestSequence.current) setLoading(false); }
  }, [disposition]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    requestJson("/api/product-options").then((value) => setProducts(productSelectOptions(value))).catch(() => setProducts([]));
  }, []);
  useEffect(() => {
    const refreshAfterSync = () => { void refresh(); };
    window.addEventListener(OZON_SYNC_COMPLETED_EVENT, refreshAfterSync);
    window.addEventListener(PRODUCT_CATALOG_CHANGED_EVENT, refreshAfterSync);
    return () => {
      window.removeEventListener(OZON_SYNC_COMPLETED_EVENT, refreshAfterSync);
      window.removeEventListener(PRODUCT_CATALOG_CHANGED_EVENT, refreshAfterSync);
    };
  }, [refresh]);

  async function decide(row: JsonRecord, action: "map" | "ignore" | "restore") {
    const id = getId(row); if (!id) return;
    setBusy(id); setError(""); setSuccess("");
    const body = action === "map" ? { action, productId: selected[id] } : { action };
    try {
      await requestJson(`/api/external-items?id=${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) });
      setSuccess(action === "map" ? "Артикул связан с товаром каталога." : action === "ignore" ? "Выбор игнорировать сохранён для последующих синхронизаций." : "Товар возвращён в список несопоставленных.");
      setMode((current) => { const { [id]: _removed, ...rest } = current; return rest; });
      if (action === "restore") { setDisposition("pending"); setPage(1); }
      else await refresh("pending");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось сохранить выбор"); }
    finally { setBusy(""); }
  }

  async function createProduct(event: React.FormEvent<HTMLFormElement>, row: JsonRecord, id: string, defaults: { title: string; offerId: string; ozonSku: string }) {
    event.preventDefault();
    setBusy(id); setError(""); setSuccess("");
    const draft = productDrafts[id] ?? {};
    const body = {
      action: "create",
      title: draft.title ?? defaults.title,
      offerId: draft.offerId ?? defaults.offerId,
      ozonSku: draft.ozonSku ?? defaults.ozonSku,
    };
    try {
      const formData = new FormData();
      Object.entries(body).forEach(([key, value]) => formData.append(key, value));
      const image = productImages[id];
      if (image) formData.append("image", image, image.name || "product-image");
      await requestJson(`/api/external-items?id=${encodeURIComponent(id)}`, { method: "PATCH", body: formData });
      notifyProductCatalogChanged();
      setSuccess("Товар создан в каталоге и связан с записью Ozon.");
      setMode((current) => { const { [id]: _removed, ...rest } = current; return rest; });
      setProductDrafts((current) => { const { [id]: _removed, ...rest } = current; return rest; });
      setProductImages((current) => { const { [id]: _removed, ...rest } = current; return rest; });
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось создать товар"); }
    finally { setBusy(""); }
  }

  const sourceBreakdown = Object.keys(sourceLabels).flatMap((key) => {
    const count = Number(sourceCounts[key] ?? 0);
    return count > 0 ? [sourceCountLabel(key, count)] : [];
  });

  return <section id="unmatched-ozon-items" className="panel" style={{ marginTop: 16 }}>
    <div className="panel-head"><div><h2>{disposition === "ignored" ? "Игнорируемые товары" : "Товары Ozon без связи с каталогом"}</h2>{disposition === "pending" && sourceBreakdown.length > 0 && <span className="small-note" style={{ display: "block", marginTop: 4 }}>{sourceBreakdown.join(" · ")}</span>}</div><span className="badge orange">{visibleRows.length === rows.length ? rows.length : `${visibleRows.length} / ${rows.length}`}</span></div>
    <div className="toolbar" role="tablist" aria-label="Записи Ozon" style={{ padding: "12px 18px 0" }}>
      <button type="button" role="tab" aria-selected={disposition === "pending"} className={`button small${disposition === "pending" ? "" : " secondary"}`} onClick={() => { setDisposition("pending"); setPage(1); }}>Не сопоставлено{counts.pending === null ? "" : ` · ${counts.pending}`}</button>
      <button type="button" role="tab" aria-selected={disposition === "ignored"} className={`button small${disposition === "ignored" ? "" : " secondary"}`} onClick={() => { setDisposition("ignored"); setPage(1); }}>Игнорируемые{counts.ignored === null ? "" : ` · ${counts.ignored}`}</button>
    </div>
    {error && <div className="error-banner" role="alert" style={{ margin: "12px 18px 0" }}><AlertCircle size={14} />{error}</div>}{success && <div className="success-banner" role="status" style={{ margin: "12px 18px 0" }}><CheckCircle2 size={14} />{success}</div>}
    {loading && rows.length === 0 && !hasActiveFilters ? <div className="panel-body"><div className="loading-line" /></div> : rows.length === 0 && !error && !hasActiveFilters ? <div className="empty-state" style={{ minHeight: 130 }}><div><div className="empty-icon"><CheckCircle2 size={18} /></div><div className="empty-title">{disposition === "ignored" ? "Нет игнорируемых товаров" : "Нет товаров без связи с каталогом"}</div><p className="empty-description">{disposition === "ignored" ? "Товары, выбранные для игнорирования, появятся здесь." : "Товары появятся после синхронизации Ozon."}</p></div></div> : <div className="table-wrap"><table><TableHead columns={unmatchedColumns} rows={rows} filters={filters} onFilter={updateFilter} sort={sort} onSort={updateSort} /><tbody>{error ? <TableEmptyRow colSpan={unmatchedColumns.length} message={error} /> : loading && hasActiveFilters ? <TableEmptyRow colSpan={unmatchedColumns.length} message="Обновляем список…" /> : visibleRows.length === 0 ? <TableEmptyRow colSpan={unmatchedColumns.length} message="По заданным условиям совпадений нет." onClear={() => { setFilters({}); setPage(1); }} /> : localPagination.rows.map((row, index) => {
      const id = getId(row) ?? String(index); const currentMode = mode[id]; const ozonSku = ozonSkuFor(row); const article = articleFor(row); const productName = nameFor(row);
      const defaults = { title: productName, offerId: article, ozonSku };
      const draft = productDrafts[id] ?? {};
      const values = { title: draft.title ?? defaults.title, offerId: draft.offerId ?? defaults.offerId, ozonSku: draft.ozonSku ?? defaults.ozonSku };
      const setDraftValue = (field: string, value: string) => setProductDrafts((current) => ({ ...current, [id]: { ...current[id], [field]: value } }));
      const source = sourceInfoFor(row); const sourceKind = String(source.kind ?? "other");
      return <Fragment key={id}>
        <tr><td><span className="table-primary">Артикул: {article ? <ProductArticle identifier={article} identifierLabel="Артикул" fallback={row} /> : "—"}</span><span className="table-secondary">SKU Ozon: {ozonSku ? <ProductArticle identifier={ozonSku} identifierLabel="SKU Ozon" fallback={row} /> : "—"}</span></td><td><span className="table-primary">{sourceLabels[sourceKind] ?? sourceLabels.other}</span><span className="table-secondary">{sourceDetails(row)}</span></td><td>{String(row.firstSeenAt ?? "—").slice(0, 10)}</td><td>
          {disposition === "ignored" ? <button className="button secondary small" disabled={busy === id} onClick={() => void decide(row, "restore")}>Вернуть</button> : currentMode === "map" ? <div className="toolbar unmatched-product-select"><ProductSelect ariaLabel="Выберите товар каталога" id={`unmatched-product-${id}`} value={selected[id] ?? ""} products={products} onChange={(productId) => setSelected((current) => ({ ...current, [id]: productId }))} /><button className="button small" disabled={!selected[id] || busy === id} onClick={() => void decide(row, "map")}><Link2 size={12} />Связать</button><button className="icon-button" aria-label="Отмена" onClick={() => setMode((current) => ({ ...current, [id]: undefined as never }))}><XCircle size={14} /></button></div>
            : currentMode === "create" ? <span className="small-note">Форма создания ниже</span>
              : <div className="row-actions"><button className="button secondary small" disabled={products.length === 0} onClick={() => setMode((current) => ({ ...current, [id]: "map" }))}><Link2 size={12} />Сопоставить</button><button className="button secondary small" onClick={() => setMode((current) => ({ ...current, [id]: "create" }))}><Plus size={12} />Создать товар</button><button className="button secondary small" disabled={busy === id} onClick={() => void decide(row, "ignore")}><XCircle size={12} />Игнорировать</button></div>}
        </td></tr>
        {currentMode === "create" && <tr><td colSpan={4}>
          <section className="panel form-panel" aria-label="Новый товар">
            <div className="panel-head"><h2>Новый товар</h2><span className="small-note">Поля со звёздочкой обязательны</span></div>
            <form className="panel-body" onSubmit={(event) => void createProduct(event, row, id, defaults)}>
              <div className="form-grid">
                <div className="field"><label htmlFor={`new-offer-id-${id}`}>Артикул *</label><input id={`new-offer-id-${id}`} value={values.offerId} required onChange={(event) => setDraftValue("offerId", event.target.value)} /></div>
                <div className="field wide"><label htmlFor={`new-title-${id}`}>Название товара *</label><input id={`new-title-${id}`} value={values.title} required onChange={(event) => setDraftValue("title", event.target.value)} /></div>
                <div className="field"><label htmlFor={`new-ozon-sku-${id}`}>SKU Ozon *</label><input id={`new-ozon-sku-${id}`} value={values.ozonSku} required onChange={(event) => setDraftValue("ozonSku", event.target.value)} /></div>
              </div>
              <ProductImageInput id={`new-product-image-${id}`} value={productImages[id] ?? null} onChange={(file) => setProductImages((current) => ({ ...current, [id]: file }))} />
              <div className="form-actions"><button type="button" className="button secondary" onClick={() => setMode((current) => ({ ...current, [id]: undefined }))}>Отмена</button><button className="button" disabled={busy === id}>{busy === id ? "Сохраняем…" : "Сохранить"}</button></div>
            </form>
          </section>
        </td></tr>}
      </Fragment>;
    })}</tbody></table></div>}
    <TablePagination page={localPagination.page} pageSize={TABLE_PAGE_SIZE} total={visibleRows.length} label={disposition === "ignored" ? "Игнорируемые товары" : "Несопоставленные товары"} busy={loading} onPageChange={setPage} />
  </section>;
}
