import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useFullPhotoUrl } from '../hooks/usePhotoUrls';

export const PhotoLightbox: React.FC = () => {
  const { lightbox, closeLightbox } = useApp();
  const [idx, setIdx] = useState(0);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    if (lightbox) setIdx(lightbox.index);
  }, [lightbox]);

  const activePhotoId = lightbox ? lightbox.photoIds[idx] ?? null : null;
  const fullUrl = useFullPhotoUrl(activePhotoId);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft') setIdx((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setIdx((i) => Math.min(lightbox.photoIds.length - 1, i + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, closeLightbox]);

  if (!lightbox) return null;

  const total = lightbox.photoIds.length;

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (dx > 45 && idx > 0) setIdx(idx - 1);
    if (dx < -45 && idx < total - 1) setIdx(idx + 1);
  };

  return (
    <div
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="大图预览"
    >
      <div className="lightbox-topbar">
        <span>
          {idx + 1} / {total}
        </span>
        <button
          type="button"
          onClick={closeLightbox}
          aria-label="关闭大图"
          style={{
            width: 36,
            height: 36,
            borderRadius: '50%',
            background: 'rgba(255,255,255,0.14)',
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <X size={20} />
        </button>
      </div>

      <div
        className="lightbox-stage"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onClick={(e) => {
          if (e.target === e.currentTarget) closeLightbox();
        }}
      >
        {idx > 0 && (
          <button
            type="button"
            className="lightbox-nav-btn prev"
            aria-label="上一张"
            onClick={() => setIdx(idx - 1)}
          >
            <ChevronLeft size={22} />
          </button>
        )}

        {fullUrl ? (
          <img src={fullUrl} alt={`第 ${idx + 1} 张照片`} className="lightbox-img" />
        ) : (
          <span style={{ color: 'rgba(255,255,255,0.65)', fontSize: 13 }}>加载原图中…</span>
        )}

        {idx < total - 1 && (
          <button
            type="button"
            className="lightbox-nav-btn next"
            aria-label="下一张"
            onClick={() => setIdx(idx + 1)}
          >
            <ChevronRight size={22} />
          </button>
        )}
      </div>

      {total > 1 && (
        <div className="lightbox-dots">
          {lightbox.photoIds.map((pid, i) => (
            <span key={pid} className={`lightbox-dot ${i === idx ? 'active' : ''}`} />
          ))}
        </div>
      )}
    </div>
  );
};
