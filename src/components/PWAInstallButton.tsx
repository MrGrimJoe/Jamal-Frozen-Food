import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { ModalFrame } from './ModalFrame.tsx';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        title="Install Jamal Frozen Food app"
        className={`flex items-center justify-center gap-2 rounded-xl border border-teal-200/80 bg-teal-50/80 text-[#0D6E6E] hover:bg-teal-100/70 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[38px] px-2.5 text-xs font-medium' : 'w-full min-h-[38px] px-3 py-2 text-xs font-semibold'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        {!compact && <span>Install App</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`flex items-center justify-center gap-2 rounded-xl border border-slate-900/[0.1] bg-white text-[#334155] hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            compact ? 'min-h-[38px] px-2.5 text-xs font-medium' : 'w-full min-h-[38px] px-3 py-2 text-xs font-medium'
          }`}
        >
          <Share className="w-3.5 h-3.5 shrink-0" />
          {!compact && <span>Install on iOS</span>}
        </button>

        {showIOSGuide && (
          <ModalFrame onClose={() => setShowIOSGuide(false)} label="Install instructions" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-[2px] p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-900/[0.08] p-5 shadow-[0_24px_60px_-15px_rgba(11,18,32,0.28)]">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-display text-base font-bold text-[#0B1220]">
                  Install Jamal Frozen Food
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close install instructions"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-sm text-[#526075] space-y-2 list-decimal pl-5">
                <li>Tap the Share icon in the Safari toolbar.</li>
                <li>Scroll down and tap Add to Home Screen.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full min-h-[44px] rounded-xl bg-[#0D6E6E] text-white text-sm font-semibold hover:bg-[#0A5A5A] cursor-pointer"
              >
                Done
              </button>
            </div>
          </ModalFrame>
        )}
      </>
    );
  }

  return null;
};
