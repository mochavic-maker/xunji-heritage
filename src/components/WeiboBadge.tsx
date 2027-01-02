import React from 'react';
import type { WeiboLinkRecord } from '../types/heritage';

/** Classic recognizable Weibo silhouette SVG emblem */
export const WeiboIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 15,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    {/* Main eye/body shape */}
    <path
      d="M10.1 19.6c-4.3.4-8-1.5-8.3-4.3-.3-2.8 3-5.4 7.3-5.8 1.5-.1 2.9 0 4.1.4.4-.9.2-1.8-.5-2.1-.9-.4-2.3.1-3.1.4-.4.2-.8-.1-.7-.5.3-1.4 1.6-2.7 3.3-3.1 1.6-.4 3.2.2 3.3 1.7.1.7-.1 1.5-.4 2.1 1.9.8 3.2 2.2 3.4 3.9.3 2.8-3 5.4-7.3 5.8-.4.1-.7.1-1.1.1z"
      fill="#E6162D"
    />
    {/* Inner white eye */}
    <ellipse cx="9.6" cy="14.7" rx="3.4" ry="2.4" fill="#FFFFFF" />
    {/* Pupil */}
    <circle cx="9.1" cy="14.9" r="1.45" fill="#1E293B" />
    <circle cx="8.5" cy="14.3" r="0.45" fill="#FFFFFF" />
    {/* Broadcast signal waves (top-right) */}
    <path
      d="M15.8 6.4a4.4 4.4 0 0 1 3.7 3.5"
      stroke="#FF8200"
      strokeWidth="1.7"
      strokeLinecap="round"
    />
    <path
      d="M16.5 3.4a7.6 7.6 0 0 1 6 5.9"
      stroke="#FF8200"
      strokeWidth="1.7"
      strokeLinecap="round"
    />
  </svg>
);

interface WeiboRowBadgeProps {
  links: WeiboLinkRecord[];
  onOpenMultiple?: () => void;
}

/**
 * Compact clickable Weibo badge displayed on checklist rows.
 * Single link: jumps straight to the Weibo post (opening Weibo app / Safari on iPhone).
 * Multiple links: opens the item's detail sheet to pick any bound Weibo post.
 */
export const WeiboRowBadge: React.FC<WeiboRowBadgeProps> = ({ links, onOpenMultiple }) => {
  if (!links || links.length === 0) return null;

  if (links.length === 1) {
    return (
      <a
        href={links[0].url}
        target="_blank"
        rel="noopener noreferrer"
        className="weibo-row-badge"
        title="查看关联微博"
        aria-label="跳转查看关联微博"
        onClick={(e) => e.stopPropagation()}
      >
        <WeiboIcon size={14} />
      </a>
    );
  }

  return (
    <button
      type="button"
      className="weibo-row-badge"
      title={`查看 ${links.length} 条关联微博`}
      aria-label={`查看 ${links.length} 条关联微博`}
      onClick={(e) => {
        e.stopPropagation();
        onOpenMultiple?.();
      }}
    >
      <WeiboIcon size={14} />
      <span>{links.length}</span>
    </button>
  );
};
