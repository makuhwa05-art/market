import { useEffect, useState } from 'react';
import { FileText, Loader2, X } from 'lucide-react';
import type { LegalPageItem, LegalPageSlug } from '../types';
import { formatShortDate } from '../utils/whatsapp';

interface LegalPageModalProps {
  slug: LegalPageSlug | null;
  siteName?: string;
  onSelectSlug: (slug: LegalPageSlug) => void;
  onClose: () => void;
}

const TAB_LABELS: Record<LegalPageSlug, string> = {
  terms: 'Terms',
  privacy: 'Privacy',
  cookies: 'Cookies',
  guidelines: 'Guidelines',
};

const TAB_ORDER: LegalPageSlug[] = ['terms', 'privacy', 'cookies', 'guidelines'];

function renderSafeLegalText(content: string) {
  const blocks = content
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  return blocks.map((block, idx) => {
    if (block.startsWith('## ')) {
      return (
        <h3 key={idx} className="text-sm sm:text-base font-bold text-[#14213D] pt-2">
          {block.slice(3).trim()}
        </h3>
      );
    }
    if (block.startsWith('# ')) {
      return (
        <h2 key={idx} className="text-base sm:text-lg font-extrabold text-[#14213D] pt-2">
          {block.slice(2).trim()}
        </h2>
      );
    }
    const lines = block.split('\n');
    return (
      <p key={idx} className="text-xs sm:text-sm text-[#334155] leading-relaxed whitespace-pre-line">
        {lines.join('\n')}
      </p>
    );
  });
}

export function LegalPageModal({
  slug,
  siteName = 'BLUEYAD',
  onSelectSlug,
  onClose,
}: LegalPageModalProps) {
  const [pages, setPages] = useState<LegalPageItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!slug) return;
    if (pages.length > 0) return;

    let cancelled = false;
    setLoading(true);
    setError('');
    fetch('/api/legal')
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not load legal pages.');
        return data;
      })
      .then((data) => {
        if (!cancelled) {
          setPages(Array.isArray(data.pages) ? data.pages : []);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load legal document.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug, pages.length]);

  if (!slug) return null;

  const activePage = pages.find((p) => p.slug === slug) ?? null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={activePage?.title || 'Legal information'}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl max-h-[88vh] flex flex-col overflow-hidden border border-[#E5EAF1] shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E5EAF1] bg-[#F7F9FC] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#EAF3FF] text-[#1877F2] flex items-center justify-center shrink-0">
              <FileText className="w-4.5 h-4.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-[#14213D] truncate">
                {activePage?.title || `${siteName} Legal`}
              </h2>
              <p className="text-[11px] text-[#64748B]">
                {activePage?.updatedAt
                  ? `Last updated ${formatShortDate(activePage.updatedAt)}`
                  : `${siteName} Policies & Guidelines`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close legal page"
            className="min-h-[40px] min-w-[40px] rounded-xl text-[#64748B] hover:text-[#14213D] hover:bg-white flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-[#E5EAF1] flex items-center gap-1.5 overflow-x-auto bg-white">
          {TAB_ORDER.map((tabSlug) => {
            const active = slug === tabSlug;
            return (
              <button
                key={tabSlug}
                type="button"
                onClick={() => onSelectSlug(tabSlug)}
                className={`min-h-[34px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#1877F2] text-white'
                    : 'bg-[#F7F9FC] text-[#64748B] hover:text-[#14213D] hover:bg-[#EAF3FF]'
                }`}
              >
                {TAB_LABELS[tabSlug]}
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="overflow-y-auto px-5 py-5 space-y-3 flex-1">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#64748B]">
              <Loader2 className="w-4 h-4 animate-spin text-[#1877F2]" />
              Loading document...
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          ) : activePage ? (
            renderSafeLegalText(activePage.content)
          ) : (
            <p className="text-sm text-[#64748B]">Document not available.</p>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#E5EAF1] bg-[#F7F9FC] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 rounded-lg bg-[#14213D] hover:bg-[#1e2f54] text-white text-xs font-semibold"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
