import React, { useState } from 'react';
import { Check, Edit2, Plus, Power, X } from 'lucide-react';
import type { Category, Product } from '../shared/types.ts';
import { ModalFrame } from './ModalFrame.tsx';

interface CategoryModalProps {
  categories: Category[];
  products: Product[];
  onClose: () => void;
  onSaveCategory: (input: { id?: string; name: string; is_active?: number }) => Promise<void>;
}

export const CategoryModal: React.FC<CategoryModalProps> = ({
  categories,
  products,
  onClose,
  onSaveCategory,
}) => {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const countActiveInCategory = (catId: string) =>
    products.filter((p) => p.category_id === catId && p.is_active === 1).length;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setError(null);
    setBusy(true);
    try {
      await onSaveCategory({ name: newName.trim(), is_active: 1 });
      setNewName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create category.');
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (cat: Category) => {
    if (!editingName.trim()) return;
    setError(null);
    setBusy(true);
    try {
      await onSaveCategory({ id: cat.id, name: editingName.trim(), is_active: cat.is_active });
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename category.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (cat: Category) => {
    setError(null);
    if (cat.is_active === 1 && countActiveInCategory(cat.id) > 0) {
      setError(`"${cat.name}" still has active products. Reassign or deactivate them first.`);
      return;
    }
    setBusy(true);
    try {
      await onSaveCategory({
        id: cat.id,
        name: cat.name,
        is_active: cat.is_active === 1 ? 0 : 1,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update category status.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalFrame onClose={onClose} label="Manage categories" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-lg bg-white border border-slate-900/[0.08] rounded-2xl shadow-[0_24px_60px_-15px_rgba(11,18,32,0.28)] overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-[#0B1220]">Manage Categories</h2>
            <p className="text-xs text-[#526075] mt-0.5">
              Create, rename, or deactivate unused product categories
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

        <div className="p-5 overflow-y-auto space-y-4">
          <form onSubmit={handleCreate} className="flex gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New category name (e.g. Chicken Nuggets)"
              className="flex-1 min-h-[40px] px-3 py-2 text-sm border border-slate-300/80 rounded-xl bg-[#F5F7FA] text-[#0B1220] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#0D6E6E]/15 focus:border-[#0D6E6E]"
            />
            <button
              type="submit"
              disabled={busy || !newName.trim()}
              className="min-h-[40px] px-4 rounded-xl bg-[#0D6E6E] text-white text-sm font-semibold hover:bg-[#0A5A5A] disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add</span>
            </button>
          </form>

          {error && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              {error}
            </div>
          )}

          {categories.length === 0 ? (
            <p className="text-sm text-[#526075] text-center py-6">
              No categories yet. Add your first frozen food category above.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-900/[0.07] rounded-xl overflow-hidden">
              {categories.map((cat) => {
                const activeCount = countActiveInCategory(cat.id);
                const isEditing = editingId === cat.id;
                return (
                  <div key={cat.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white">
                    {isEditing ? (
                      <div className="flex items-center gap-2 flex-1">
                        <input
                          type="text"
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          className="flex-1 px-2.5 py-1.5 text-sm border border-[#0D6E6E] rounded-lg focus:outline-none"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => handleRename(cat)}
                          className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg bg-[#0D6E6E] text-white cursor-pointer"
                          aria-label="Save category name"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg border border-slate-200 text-[#526075] cursor-pointer"
                          aria-label="Cancel rename"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="min-w-0">
                          <div
                            className={`text-sm font-medium truncate ${
                              cat.is_active ? 'text-[#0B1220]' : 'text-slate-400 line-through'
                            }`}
                          >
                            {cat.name}
                          </div>
                          <div className="text-xs text-[#526075]">
                            {activeCount} active item{activeCount === 1 ? '' : 's'} ·{' '}
                            {cat.is_active ? 'Active' : 'Inactive'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(cat.id);
                              setEditingName(cat.name);
                            }}
                            title="Rename category"
                            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-[#0B1220] cursor-pointer"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(cat)}
                            title={cat.is_active ? 'Deactivate category' : 'Reactivate category'}
                            className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg cursor-pointer ${
                              cat.is_active
                                ? 'text-slate-500 hover:bg-red-50 hover:text-red-700'
                                : 'text-[#0D6E6E] hover:bg-teal-50'
                            }`}
                          >
                            <Power className="w-4 h-4" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </ModalFrame>
  );
};
