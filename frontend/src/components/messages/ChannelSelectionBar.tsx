'use client';

import React from 'react';
import { ArrowLeft, Bookmark, Sparkles, CheckSquare, Copy, Forward, MessageCircle, MoreVertical, Pencil, Share2, Trash2 } from 'lucide-react';

type Props = {
  count: number;
  allSelected: boolean;
  canCopy: boolean;
  onClose: () => void;
  onToggleAll: () => void;
  onCopy: () => void;
  onShareText: () => void;
  onShare?: () => void;
  onSummarize?: () => void;
  onAsk?: () => void;
  onBookmark?: () => void;
  onSave?: () => void;
  onReply?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
};

/** Channel-specific actions. Permissions and mutations are owned by the chat page. */
export default function ChannelSelectionBar({ count, allSelected, canCopy, onClose, onToggleAll, onCopy, onShareText, onShare, onSummarize, onAsk, onBookmark, onSave, onReply, onEdit, onDelete }: Props) {
  return (
    <header className="vanta-channel-selection-header relative z-40 flex min-h-12 shrink-0 items-center gap-0.5 border-b px-2" aria-label="Channel post selection actions">
      <button type="button" onClick={onClose} aria-label="Exit message selection" className="vanta-channel-selection-control"><ArrowLeft size={21}/></button>
      <span className="min-w-0 flex-1 truncate text-sm font-semibold tabular-nums" aria-live="polite" aria-label={`${count} selected`}>{count}</span>
      <button type="button" onClick={onCopy} disabled={!canCopy} aria-label="Copy selected post text" className="vanta-channel-selection-control"><Copy size={19}/></button>
      {onShare ? <button type="button" onClick={onShare} aria-label="Open sharing panel" className="vanta-channel-selection-control"><Forward size={20}/></button> : <button type="button" onClick={onShareText} disabled={!canCopy} aria-label="Share selected post text" className="vanta-channel-selection-control"><Share2 size={19}/></button>}
      <details className="vanta-channel-selection-overflow relative">
        <summary aria-label="More selection actions" className="vanta-channel-selection-control"><MoreVertical size={21}/></summary>
        <div data-vanta-origin-menu className="vanta-channel-selection-menu">
          {onSummarize && <button type="button" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onSummarize(); }}><Sparkles size={17}/>Summarize</button>}
          {onAsk && <button type="button" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onAsk(); }}><MessageCircle size={17}/>Ask V-Ai</button>}
          {onBookmark && <button type="button" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onBookmark(); }}><Bookmark size={17}/>Add Bookmark</button>}
          {onSave && <button type="button" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onSave(); }}><Bookmark size={17}/>Add to Saved Messages</button>}
          <button type="button" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onToggleAll(); }}><CheckSquare size={17}/>{allSelected ? 'Clear all' : 'Select all shown'}</button>
          {onReply && <button type="button" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onReply(); }}><MessageCircle size={17}/>Reply</button>}
          {onEdit && <button type="button" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onEdit(); }}><Pencil size={17}/>Edit</button>}
          {onDelete && <button type="button" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onDelete(); }} className="vanta-channel-delete-action"><Trash2 size={17}/>Delete</button>}
        </div>
      </details>
    </header>
  );
}
