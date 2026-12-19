'use client';

import React, { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { Image, Video, Smile, FileText, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { useContentCreation } from './ContentCreationContext';
import { GO_LIVE_ROUTE } from '@/lib/goLiveEntry';

const quickActions = [
  { id: 'photo', icon: Image, label: 'Photo', color: 'from-emerald-400 to-green-500' },
  { id: 'live', icon: Video, label: 'Live', color: 'from-theme-accent-light to-theme-accent-classic' },
  { id: 'emoji', icon: Smile, label: 'Emoji', color: 'from-theme-accent-award to-theme-accent-award-deep' },
  { id: 'post', icon: FileText, label: 'Post', color: 'from-[#c8c8cc] to-theme-accent-base' },
];

export default function CreatePostComposer() {
  const { user } = useAuth();
  const router = useRouter();
  const { openPostModal } = useContentCreation();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleFocus = () => {
    openPostModal();
  };

  const handleQuickAction = (actionId: string) => {
    switch (actionId) {
      case 'live':
        // Go Live must open the dedicated pre-live stream screen — never the
        // video-recording/upload flow. Shared + regression-tested in
        // lib/goLiveEntry.
        router.push(GO_LIVE_ROUTE);
        break;
      default:
        openPostModal();
        break;
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass rounded-[28px] p-4  shadow-card border border-white/[0.08]"
    >
      <div className="flex items-start gap-3 ">
        {/* User avatar */}
        <div className="shrink-0">
          <div className="w-10 h-10   rounded-full bg-gradient-to-br from-theme-accent-classic to-[#c8c8cc] p-[2px]">
            <div className="w-full h-full rounded-full bg-[#0e0e16] overflow-hidden flex items-center justify-center">
              {user?.avatar ? (
                <img
                  src={user.avatar}
                  alt={user?.username || 'User'}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-sm font-bold text-white">
                  {(user?.username || 'U')[0].toUpperCase()}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Input area */}
        <div className="flex-1 min-w-0">
          <button
            onClick={handleFocus}
            className="w-full text-left rounded-2xl bg-white/[0.03] px-4 py-3  text-sm text-gray-400 hover:text-gray-300 hover:bg-white/[0.05] transition-all duration-200 cursor-text"
            aria-label="Create a new post"
          >
            <span>What&apos;s happening today?</span>
          </button>

          {/* Quick action buttons */}
          <div className="flex items-center gap-1.5  mt-3">
            {quickActions.map((action) => {
              const Icon = action.icon;
              return (
                <button
                  key={action.id}
                  onClick={() => handleQuickAction(action.id)}
                  className={cn(
                    'flex items-center gap-1.5  px-2.5  py-2 rounded-xl text-[11px]  font-medium transition-all duration-200',
                    'bg-white/[0.04] hover:bg-white/[0.08] text-gray-400 hover:text-white border border-white/[0.04] hover:border-white/[0.1]'
                  )}
                  aria-label={`Add ${action.label}`}
                >
                  <Icon size={14} className=" " />
                  <span className="hidden ">{action.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </motion.div>
  );
}