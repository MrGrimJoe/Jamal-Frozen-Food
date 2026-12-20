import React, { useMemo, useRef, useState } from 'react';
import { History, Image as ImageIcon, Plus, Power, Snowflake, Trash2, X } from 'lucide-react';
import type { Category, Product, ProductDisplayMode } from '../shared/types.ts';
import { paisaToPkr, pkrToPaisa } from '../lib/currency.ts';
import { DEFAULT_SIZE_OPTIONS, cleanLabel, productLabel } from '../shared/productLabel.ts';
import { ModalFrame } from './ModalFrame.tsx';

interface ProductModalProps {
  product: Product | null;
  /** Full catalogue, used for brand suggestions, size chips and duplicate checks. */
  products: Product[];
  categories: Category[];
  defaultLowStockThreshold: number;
  authToken: string | null;
  isOnline: boolean;
  onClose: () => void;
  onSaveProduct: (
    data: Omit<Product, 'id' | 'version' | 'created_at' | 'updated_at'> & { id?: string }
  ) => Promise<void>;
  onCreateCategoryInline: (name: string) => Promise<Category>;
  onViewStockHistory?: (productId: string) => void;
  onRequestDelete?: (product: Product) => void;
}

const STANDARD_UNITS = ['pcs', 'packets', 'boxes', 'kg', 'g'];

const inputCls =
  'w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300/80 rounded-xl bg-canvas text-ink placeholder:text-slate-400 focus:bg-surface focus:outline-none focus:ring-3 focus:ring-brand-ink/15 focus:border-brand-ink transition-all';

function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 640;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w > h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/webp', 0.85));
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });
}

export const ProductModal: React.FC<ProductModalProps> = ({
  product,
  products,
  categories,
  defaultLowStockThreshold,
  authToken,
  isOnline,
  onClose,
  onSaveProduct,
  onCreateCategoryInline,
  onViewStockHistory,
  onRequestDelete,
}) => {
  const isEditing = Boolean(product);
  const submitMode = useRef<'close' | 'another'>('close');
  const [notice, setNotice] = useState<string | null>(null);

  const [name, setName] = useState(product?.name ?? '');
  const [sku, setSku] = useState(
    product?.sku ?? `JFF-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
  );
  const [barcode, setBarcode] = useState(product?.barcode ?? '');
  const [categoryId, setCategoryId] = useState(product?.category_id ?? '');
  const [brand, setBrand] = useState(product?.brand ?? '');
  const [sizeLabel, setSizeLabel] = useState(product?.size_label ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [displayMode, setDisplayMode] = useState<ProductDisplayMode>(
    product?.display_mode ?? 'initials'
  );
  const [iconOrInitials, setIconOrInitials] = useState(product?.icon_or_initials ?? '');
  const [imageUrl, setImageUrl] = useState(product?.image_url ?? '');

  const initialUnit = product?.unit ?? 'packets';
  const isCustomInit = !STANDARD_UNITS.includes(initialUnit);
  const [unitSelect, setUnitSelect] = useState(isCustomInit ? 'custom' : initialUnit);
  const [customUnit, setCustomUnit] = useState(isCustomInit ? initialUnit : '');

  const [purchaseCostPkr, setPurchaseCostPkr] = useState(
    product ? String(paisaToPkr(product.purchase_cost_paisa)) : ''
  );
  const [sellingPricePkr, setSellingPricePkr] = useState(
    product ? String(paisaToPkr(product.selling_price_paisa)) : ''
  );
  const [openingQty, setOpeningQty] = useState(product ? String(product.current_qty) : '0');
  const [lowStockThreshold, setLowStockThreshold] = useState(
    product ? String(product.low_stock_threshold) : String(defaultLowStockThreshold)
  );
  const [isActive, setIsActive] = useState(product ? product.is_active === 1 : true);

  const [showInlineCategory, setShowInlineCategory] = useState(false);
  const [inlineCategoryName, setInlineCategoryName] = useState('');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeCategories = categories.filter((c) => c.is_active === 1 || c.id === categoryId);

  const knownBrands = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of products) {
      const b = cleanLabel(p.brand);
      if (b && !seen.has(b.toLowerCase())) seen.set(b.toLowerCase(), b);
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const sizeChips = useMemo(() => {
    const chips: string[] = [...DEFAULT_SIZE_OPTIONS];
    for (const p of products) {
      const sz = cleanLabel(p.size_label);
      if (sz && !chips.some((c) => c.toLowerCase() === sz.toLowerCase())) chips.push(sz);
    }
    return chips;
  }, [products]);

  const [customSizeOpen, setCustomSizeOpen] = useState(
    Boolean(product?.size_label) &&
      !sizeChips.some((c) => c.toLowerCase() === cleanLabel(product?.size_label).toLowerCase())
  );
  const [showNewBrand, setShowNewBrand] = useState(false);
  const [newBrandInput, setNewBrandInput] = useState('');

  const handleImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadingImg(true);
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      if (isOnline && authToken) {
        const resp = await fetch('/api/products/image', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            dataUrl,
            productId: product?.id ?? `new-${Date.now()}`,
          }),
        });
        if (resp.ok) {
          const uploaded = (await resp.json()) as { url: string };
          setImageUrl(uploaded.url);
          setDisplayMode('image');
          return;
        }
      }
      setImageUrl(dataUrl);
      setDisplayMode('image');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image processing failed.');
    } finally {
      setUploadingImg(false);
    }
  };

  const handleInlineCategoryCreate = async () => {
    const clean = inlineCategoryName.trim();
    if (!clean) return;
    try {
      const created = await onCreateCategoryInline(clean);
      setCategoryId(created.id);
      setInlineCategoryName('');
      setShowInlineCategory(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create category.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const finalUnit = unitSelect === 'custom' ? customUnit.trim() : unitSelect;
    if (!name.trim()) {
      setError('Product name is required.');
      return;
    }
    if (!sku.trim()) {
      setError('Unique SKU is required.');
      return;
    }
    if (!finalUnit) {
      setError('Please specify a product unit.');
      return;
    }

    const costNum = Number(purchaseCostPkr || 0);
    const priceNum = Number(sellingPricePkr || 0);
    const qtyNum = Number(openingQty || 0);
    const thresholdNum = Number(lowStockThreshold || 0);

    if (!Number.isFinite(costNum) || costNum < 0) {
      setError('Purchase cost must be 0 or greater.');
      return;
    }
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      setError('Selling price must be 0 or greater.');
      return;
    }
    if (!Number.isFinite(thresholdNum) || thresholdNum < 0) {
      setError('Low-stock threshold must be 0 or greater.');
      return;
    }

    const cleanBrandInput = cleanLabel(showNewBrand ? newBrandInput : brand);
    const finalBrand = knownBrands.find((b) => b.toLowerCase() === cleanBrandInput.toLowerCase()) ?? cleanBrandInput;
    const finalSize = cleanLabel(sizeLabel);

    const others = products.filter((p) => p.id !== product?.id);
    if (others.some((p) => p.sku.trim().toLowerCase() === sku.trim().toLowerCase())) {
      setError(`SKU "${sku.trim()}" is already used by another item.`);
      return;
    }
    if (barcode.trim() && others.some((p) => (p.barcode ?? '').trim() === barcode.trim())) {
      setError('That barcode is already assigned to another item.');
      return;
    }
    if (
      (finalBrand || finalSize) &&
      others.some(
        (p) =>
          p.name.trim().toLowerCase() === name.trim().toLowerCase() &&
          cleanLabel(p.brand).toLowerCase() === finalBrand.toLowerCase() &&
          cleanLabel(p.size_label).toLowerCase() === finalSize.toLowerCase()
      )
    ) {
      setError(
        `"${productLabel({ name: name.trim(), brand: finalBrand, size_label: finalSize })}" already exists. Edit that item or choose a different size.`
      );
      return;
    }

    setBusy(true);
    try {
      const computedInitials =
        iconOrInitials.trim() ||
        name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase() ?? '')
          .join('');

      await onSaveProduct({
        id: product?.id,
        name: name.trim(),
        sku: sku.trim(),
        barcode: barcode.trim() || null,
        category_id: categoryId || null,
        brand: finalBrand,
        size_label: finalSize,
        description: description.trim(),
        image_url: imageUrl,
        display_mode: displayMode,
        icon_or_initials: computedInitials,
        unit: finalUnit,
        purchase_cost_paisa: pkrToPaisa(costNum),
        selling_price_paisa: pkrToPaisa(priceNum),
        current_qty: isEditing ? product!.current_qty : qtyNum,
        low_stock_threshold: thresholdNum,
        opening_stock_qty: isEditing ? product!.opening_stock_qty : qtyNum,
        is_active: isActive ? 1 : 0,
      });

      if (!isEditing && submitMode.current === 'another') {
        // Keep the shared details, clear what differs per size so the next size is quick to enter.
        setBrand(finalBrand);
        setShowNewBrand(false);
        setNewBrandInput('');
        setNotice(`Saved "${productLabel({ name: name.trim(), brand: finalBrand, size_label: finalSize })}". Add the next size below.`);
        setSku(`JFF-${Math.random().toString(36).slice(2, 6).toUpperCase()}`);
        setBarcode('');
        setSizeLabel('');
        setCustomSizeOpen(false);
        setPurchaseCostPkr('');
        setSellingPricePkr('');
        setOpeningQty('0');
        return;
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalFrame onClose={onClose} label="Item details" className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4">
      <div className="w-full max-w-2xl bg-surface border border-ink/[0.08] rounded-2xl shadow-[0_24px_60px_-15px_rgba(11,18,32,0.28)] overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-ink">
              {isEditing ? `Edit product — ${product?.name}` : 'Add new product'}
            </h2>
            <p className="text-xs text-ink-3 mt-0.5">
              {isEditing
                ? 'Price updates affect future sales only; historical receipts remain unchanged.'
                : 'Enter product identity, unit, pricing, and opening inventory.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-6">
          {/* Section 1: Basic Information */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-semibold text-ink-2">
              Basic information
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label htmlFor="product-product-name" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  Product name *
                </label>
                <input id="product-product-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Chicken Paratha Pack (5 pcs)"
                  className={inputCls}
                  required
                />
              </div>

              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3.5 rounded-2xl border border-ink/[0.07] bg-surface p-3.5">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="product-brand" className="block text-[13px] font-medium text-ink-2">
                      Brand
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        if (showNewBrand) {
                          setShowNewBrand(false);
                        } else {
                          setNewBrandInput('');
                          setShowNewBrand(true);
                        }
                      }}
                      className="text-xs font-semibold text-brand-ink hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      {showNewBrand ? (
                        <span>Select existing</span>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          <span>New Brand</span>
                        </>
                      )}
                    </button>
                  </div>

                  {showNewBrand ? (
                    <div className="flex gap-2">
                      <input
                        id="product-brand"
                        type="text"
                        value={newBrandInput}
                        onChange={(e) => setNewBrandInput(e.target.value)}
                        placeholder="e.g. Panchi, Sufi, K&N's"
                        maxLength={60}
                        autoFocus
                        className={inputCls}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const cleaned = cleanLabel(newBrandInput);
                          if (cleaned) {
                            const matched = knownBrands.find((b) => b.toLowerCase() === cleaned.toLowerCase()) ?? cleaned;
                            setBrand(matched);
                          }
                          setShowNewBrand(false);
                        }}
                        className="px-3 py-2 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-ink cursor-pointer shrink-0"
                      >
                        Use
                      </button>
                    </div>
                  ) : (
                    <select
                      id="product-brand"
                      value={
                        knownBrands.find((b) => b.toLowerCase() === cleanLabel(brand).toLowerCase()) ??
                        cleanLabel(brand)
                      }
                      onChange={(e) => {
                        if (e.target.value === '__new__') {
                          setNewBrandInput('');
                          setShowNewBrand(true);
                        } else {
                          setBrand(e.target.value);
                        }
                      }}
                      className={inputCls}
                    >
                      <option value="">Unbranded</option>
                      {knownBrands.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                      {cleanLabel(brand) &&
                        !knownBrands.some((b) => b.toLowerCase() === cleanLabel(brand).toLowerCase()) && (
                          <option value={cleanLabel(brand)}>{cleanLabel(brand)}</option>
                        )}
                      <option value="__new__">+ Add new brand...</option>
                    </select>
                  )}
                  <p className="mt-1 text-[11px] text-ink-3">
                    Pick an existing brand, change it, or add a new one.
                  </p>
                </div>

                <div>
                  <span className="block text-[13px] font-medium text-ink-2 mb-1.5">Size / Pack</span>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSizeLabel('');
                        setCustomSizeOpen(false);
                      }}
                      className={`min-h-[32px] px-2.5 rounded-full border text-xs font-medium cursor-pointer ${
                        !sizeLabel ? 'border-brand-ink bg-brand text-white' : 'border-ink/[0.12] bg-surface text-ink-3 hover:bg-slate-50'
                      }`}
                    >
                      None
                    </button>
                    {sizeChips.map((chip) => {
                      const selected = cleanLabel(sizeLabel).toLowerCase() === chip.toLowerCase();
                      return (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => {
                            setSizeLabel(chip);
                            setCustomSizeOpen(false);
                          }}
                          className={`min-h-[32px] px-2.5 rounded-full border text-xs font-medium cursor-pointer ${
                            selected ? 'border-brand-ink bg-brand text-white' : 'border-ink/[0.12] bg-surface text-ink-2 hover:bg-slate-50'
                          }`}
                        >
                          {chip}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setCustomSizeOpen((v) => !v)}
                      className={`min-h-[32px] px-2.5 rounded-full border border-dashed text-xs font-medium cursor-pointer flex items-center gap-1 ${
                        customSizeOpen ? 'border-brand-ink text-brand-ink bg-brand/[0.06]' : 'border-slate-400 text-ink-3 hover:bg-slate-50'
                      }`}
                    >
                      <Plus className="w-3 h-3" />
                      <span>Custom</span>
                    </button>
                  </div>
                  {customSizeOpen && (
                    <input
                      type="text"
                      value={sizeLabel}
                      onChange={(e) => setSizeLabel(e.target.value)}
                      placeholder="e.g. 1.5 kg tub, Family pack, 12 pcs"
                      maxLength={60}
                      autoFocus
                      className={`${inputCls} mt-2`}
                    />
                  )}
                </div>
                <p className="sm:col-span-2 text-[11px] text-slate-500 -mt-1">
                  Each size is its own item with its own price, stock and SKU, so billing and reports stay accurate per size.
                </p>
              </div>

              <div>
                <label htmlFor="product-sku-identifier" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  SKU / Identifier *
                </label>
                <input id="product-sku-identifier"
                  type="text"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                  required
                />
              </div>

              <div>
                <label htmlFor="product-barcode" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  Barcode (optional)
                </label>
                <input id="product-barcode"
                  type="text"
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  placeholder="Scan or enter barcode"
                  className={`${inputCls} tabular-nums`}
                />
              </div>

              <div className="sm:col-span-2">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[13px] font-medium text-ink-2">Category</label>
                  <button
                    type="button"
                    onClick={() => setShowInlineCategory((v) => !v)}
                    className="text-xs font-semibold text-brand-ink hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New category</span>
                  </button>
                </div>

                {showInlineCategory ? (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={inlineCategoryName}
                      onChange={(e) => setInlineCategoryName(e.target.value)}
                      placeholder="Category name"
                      className={inputCls}
                    />
                    <button
                      type="button"
                      onClick={handleInlineCategoryCreate}
                      className="px-3.5 py-2 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-strong cursor-pointer shrink-0"
                    >
                      Create
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowInlineCategory(false)}
                      className="px-3 py-2 rounded-xl border border-slate-200 text-xs text-ink-3 cursor-pointer shrink-0"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">Uncategorized</option>
                    {activeCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="product-description" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  Description (optional)
                </label>
                <input id="product-description"
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Pack weight or freezer aisle note"
                  className={inputCls}
                />
              </div>

              {/* Display Mode */}
              <div className="sm:col-span-2 border border-ink/[0.06] rounded-2xl p-3.5 bg-canvas space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink-2">Tile display mode</span>
                  <div className="flex items-center gap-0.5 p-0.5 bg-rail rounded-lg">
                    {(
                      [
                        { id: 'initials', label: 'Initials' },
                        { id: 'icon', label: 'Icon' },
                        { id: 'image', label: 'Photo' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setDisplayMode(m.id)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer ${
                          displayMode === m.id
                            ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(11,18,32,0.06)]'
                            : 'text-ink-3'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {displayMode === 'initials' && (
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200/70 text-brand-ink font-display font-bold text-sm flex items-center justify-center shrink-0">
                      {iconOrInitials ||
                        name
                          .split(/\s+/)
                          .slice(0, 2)
                          .map((w) => w[0]?.toUpperCase() ?? '')
                          .join('') ||
                        'JF'}
                    </div>
                    <input
                      type="text"
                      maxLength={4}
                      value={iconOrInitials}
                      onChange={(e) => setIconOrInitials(e.target.value.toUpperCase())}
                      placeholder="Custom initials (e.g. CP)"
                      className="flex-1 min-h-[38px] px-3 py-1.5 text-sm border border-slate-300/80 rounded-xl bg-surface"
                    />
                  </div>
                )}

                {displayMode === 'icon' && (
                  <div className="flex items-center gap-2.5 text-xs text-ink-3">
                    <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200/70 text-sky-800 flex items-center justify-center shrink-0">
                      <Snowflake className="w-5 h-5" />
                    </div>
                    <span>Displays a clean cold-chain product emblem on the POS grid.</span>
                  </div>
                )}

                {displayMode === 'image' && (
                  <div className="flex items-center gap-3">
                    {imageUrl ? (
                      <img
                        src={imageUrl}
                        alt={name || 'Product'}
                        className="w-12 h-12 rounded-xl object-cover border border-ink/[0.08] shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl border border-dashed border-slate-300 bg-surface flex items-center justify-center text-slate-400 shrink-0">
                        <ImageIcon className="w-5 h-5" />
                      </div>
                    )}
                    <label className="px-3.5 py-2 rounded-xl border border-ink/[0.1] bg-surface text-xs font-medium text-ink-2 hover:bg-slate-50 cursor-pointer">
                      {uploadingImg ? 'Processing…' : imageUrl ? 'Replace image' : 'Upload product photo'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleImageFile}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Section 2: Unit & Pricing */}
          <section className="space-y-3 pt-4 border-t border-slate-100">
            <h3 className="text-[13px] font-semibold text-ink-2">
              Unit &amp; Pricing (PKR)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label htmlFor="product-unit" className="block text-[13px] font-medium text-ink-2 mb-1.5">Unit *</label>
                <select id="product-unit"
                  value={unitSelect}
                  onChange={(e) => setUnitSelect(e.target.value)}
                  className={inputCls}
                >
                  <option value="pcs">Pieces (pcs)</option>
                  <option value="packets">Packets</option>
                  <option value="boxes">Boxes</option>
                  <option value="kg">Kilograms (kg)</option>
                  <option value="g">Grams (g)</option>
                  <option value="custom">Custom unit...</option>
                </select>
                <label className="mt-2 flex items-center gap-2 text-[13px] text-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={unitSelect === 'kg'}
                    onChange={(e) => setUnitSelect(e.target.checked ? 'kg' : 'packets')}
                    className="accent-[var(--c-brand)]"
                  />
                  Sold by weight (price and stock per kg)
                </label>
                {unitSelect === 'custom' && (
                  <input
                    type="text"
                    value={customUnit}
                    onChange={(e) => setCustomUnit(e.target.value)}
                    placeholder="e.g. trays, cartons"
                    className={`mt-2 ${inputCls}`}
                    required
                  />
                )}
              </div>

              <div>
                <label htmlFor="product-purchase-cost" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  Purchase cost (private)
                </label>
                <input id="product-purchase-cost"
                  type="number"
                  step="0.01"
                  min="0"
                  value={purchaseCostPkr}
                  onChange={(e) => setPurchaseCostPkr(e.target.value)}
                  placeholder="0.00"
                  className={`${inputCls} tabular-nums`}
                  required
                />
              </div>

              <div>
                <label htmlFor="product-selling-price" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  Selling price *
                </label>
                <input id="product-selling-price"
                  type="number"
                  step="0.01"
                  min="0"
                  value={sellingPricePkr}
                  onChange={(e) => setSellingPricePkr(e.target.value)}
                  placeholder="0.00"
                  className={`${inputCls} tabular-nums`}
                  required
                />
              </div>
            </div>
          </section>

          {/* Section 3: Inventory */}
          <section className="space-y-3 pt-4 border-t border-slate-100">
            <h3 className="text-[13px] font-semibold text-ink-2">
              Inventory control
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  {isEditing ? 'Current stock (adjust via stock management)' : 'Opening stock quantity'}
                </label>
                <input
                  type="number"
                  step="0.001"
                  value={openingQty}
                  disabled={isEditing}
                  onChange={(e) => setOpeningQty(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 text-sm tabular-nums border border-slate-200 rounded-xl disabled:bg-slate-100 disabled:text-ink-3"
                />
              </div>

              <div>
                <label htmlFor="product-low-stock-warning-threshold" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  Low-Stock Warning Threshold
                </label>
                <input id="product-low-stock-warning-threshold"
                  type="number"
                  step="0.001"
                  min="0"
                  value={lowStockThreshold}
                  onChange={(e) => setLowStockThreshold(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
            </div>

            {isEditing && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsActive((v) => !v)}
                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                    isActive
                      ? 'border-red-200 text-red-700 hover:bg-red-50'
                      : 'border-teal-200 text-brand-ink hover:bg-teal-50'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{isActive ? 'Archive product' : 'Restore product'}</span>
                </button>

                {onViewStockHistory && product && (
                  <button
                    type="button"
                    onClick={() => onViewStockHistory(product.id)}
                    className="min-h-[38px] px-3 rounded-xl border border-ink/[0.1] text-xs font-medium text-ink-2 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>View stock history</span>
                  </button>
                )}
              </div>
            )}
          </section>

          {error && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              {error}
            </div>
          )}

          {notice && (
            <div role="status" className="rounded-xl border border-brand-ink/20 bg-brand/[0.06] px-3 py-2 text-xs text-brand-ink">
              {notice}
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
            <div>
              {isEditing && product && onRequestDelete && (
                <button
                  type="button"
                  onClick={() => onRequestDelete(product)}
                  className="min-h-[42px] px-3.5 rounded-xl border border-red-200 bg-surface text-sm font-medium text-red-700 hover:bg-red-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete</span>
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 rounded-xl border border-ink/[0.1] bg-surface text-sm font-medium text-ink-2 hover:bg-slate-50 cursor-pointer"
              >
                {notice ? 'Done' : 'Cancel'}
              </button>
              {!isEditing && (
                <button
                  type="submit"
                  disabled={busy}
                  onClick={() => {
                    submitMode.current = 'another';
                  }}
                  className="min-h-[42px] px-4 rounded-xl border border-brand-ink bg-surface text-brand-ink text-sm font-semibold hover:bg-brand/[0.06] disabled:opacity-60 cursor-pointer"
                >
                  Save &amp; add another size
                </button>
              )}
              <button
                type="submit"
                disabled={busy}
                onClick={() => {
                  submitMode.current = 'close';
                }}
                className="min-h-[42px] px-5 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-strong disabled:opacity-60 active:scale-[0.985] transition-all shadow-xs cursor-pointer"
              >
                {busy ? 'Saving…' : isEditing ? 'Save changes' : 'Create product'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </ModalFrame>
  );
};
