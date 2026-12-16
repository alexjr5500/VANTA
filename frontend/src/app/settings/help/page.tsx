'use client';

/* ═══════════════════════════════════════════════════════════════
   Help Center — redesigned
   FAQ accordion and contact support in the new Settings style.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from 'react';
import { ChevronDown, HelpCircle, Mail } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { SettingsGroup } from '@/components/settings/SettingsUI';
import { SocialLinks } from '@/components/ui/SocialLinks';
import { VANTA_SUPPORT_EMAIL } from '@/lib/socialLinks';
import { cn } from '@/lib/utils';

const FAQS = [
  {
    q: 'How do I create a post?',
    a: 'Navigate to your profile and use the create post form to share content with your followers.',
  },
  {
    q: 'How do I start streaming?',
    a: 'Go to the Live page and click "Go Live" to start broadcasting to your audience.',
  },
  {
    q: 'How do I earn coins?',
    a: 'You can earn coins through gifts, subscriptions, and completing achievements on the platform.',
  },
  {
    q: 'How do I report an issue?',
    a: 'Use the contact form below or email our support team for assistance.',
  },
];

export default function HelpCenterPage() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <div className="space-y-6 pb-24">
      <PageHeader
        sticky
        bleed
        title="Help Center"
        back="/settings"
      />

      <div className="-mt-2">
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          Answers to common questions. Need more help? We&apos;re here.
        </p>
      </div>

      <SettingsGroup icon={HelpCircle} title="Frequently Asked">
        <div className="divide-y divide-[var(--border)]">
          {FAQS.map((faq, i) => {
            const open = openIndex === i;
            return (
              <div key={i}>
                <button
                  type="button"
                  onClick={() => setOpenIndex(open ? null : i)}
                  aria-expanded={open}
                  className="flex min-h-14 w-full items-center justify-between gap-3 px-2 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <span className="text-sm font-medium text-[var(--text-primary)]">{faq.q}</span>
                  <ChevronDown
                    size={15}
                    className={cn(
                      'shrink-0 text-[var(--text-secondary)] transition-transform duration-200',
                      open && 'rotate-180'
                    )}
                    aria-hidden="true"
                  />
                </button>
                {open && (
                  <div className="px-4 pb-4">
                    <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
                      {faq.a}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </SettingsGroup>

      <SettingsGroup icon={Mail} title="Still stuck?">
        <div className="flex flex-col items-center gap-2 px-5 py-6 text-center">
          <span className="grid h-10 w-10 place-items-center  text-[var(--text-secondary)]">
            <Mail size={20} strokeWidth={1.8} />
          </span>
          <p className="mt-1 text-sm font-medium text-[var(--text-primary)]">
            Contact support
          </p>
          <p className="text-xs text-[var(--text-secondary)]">
            Email our team at {VANTA_SUPPORT_EMAIL} — we reply within a day.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <a
              href={`mailto:${VANTA_SUPPORT_EMAIL}`}
              className="btn-accent"
            >
              <Mail size={14} aria-hidden="true" />
              Email Support
            </a>
          </div>
          <div className="mt-2">
            <SocialLinks iconSize="sm" />
          </div>
        </div>
      </SettingsGroup>
    </div>
  );
}