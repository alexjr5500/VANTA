import React, { memo } from 'react';
import type { PrimaryNavKey } from '@/lib/primaryNavigation';

type Props = {
  name: PrimaryNavKey;
  active: boolean;
};

const house = 'M3 10.5 10.7 4a2 2 0 0 1 2.6 0L21 10.5V19a2 2 0 0 1-2 2h-4v-5a3 3 0 0 0-6 0v5H5a2 2 0 0 1-2-2Z';
const bubble = 'M12 3.2a9 9 0 0 0-7.9 13.3L3 21l4.4-1.2A9 9 0 1 0 12 3.2Z';
const compassNeedle = 'M16.3 7.7 14 14l-6.3 2.3L10 10Z';
const personBody = 'M3.8 21v-2.1c0-3.7 3.7-5.6 8.2-5.6s8.2 1.9 8.2 5.6V21Z';

function OutlineShape({ name }: { name: PrimaryNavKey }) {
  switch (name) {
    case 'home': return <path d={house} />;
    case 'discover': return <><circle cx="12" cy="12" r="9.5"/><path d={compassNeedle}/></>;
    case 'reels': return <>
      <rect x="3" y="3.5" width="18" height="17" rx="4"/>
      <path d="M3.4 9h17.2M7 3.6 10 9m3-5.4L16 9M10 12.2l5 3-5 3Z"/>
    </>;
    case 'chat': return <path d={bubble} />;
    case 'profile': return <><circle cx="12" cy="7.2" r="4.2"/><path d={personBody}/></>;
  }
}

function FilledShape({ name }: { name: PrimaryNavKey }) {
  switch (name) {
    case 'home': return <path d={house} stroke="currentColor" strokeWidth="1.15" strokeLinejoin="round"/>;
    case 'discover': return <path fillRule="evenodd" d={'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20Z ' + compassNeedle}/>;
    case 'reels': return <>
      {/* Cap and play cutouts are transparent, so they follow the actual nav surface. */}
      <path fillRule="evenodd" d="M6.8 3H17.2a4.3 4.3 0 0 1 4.3 4.3v1.2h-19V7.3A4.3 4.3 0 0 1 6.8 3ZM6.1 4.1h2.3l2.1 3.3H8.2ZM12.1 4.1h2.3l2.1 3.3h-2.3Z"/>
      <path fillRule="evenodd" d="M2.5 9.7h19v6.7a4.6 4.6 0 0 1-4.6 4.6H7.1a4.6 4.6 0 0 1-4.6-4.6ZM9.6 11.9v6.9l6-3.45Z"/>
    </>;
    case 'chat': return <path d={bubble} stroke="currentColor" strokeWidth="1.15" strokeLinejoin="round"/>;
    case 'profile': return <><circle cx="12" cy="7.1" r="4.8"/><path d={personBody} stroke="currentColor" strokeWidth="1.15" strokeLinejoin="round"/></>;
  }
}

const fade = 'motion-safe:transition-opacity motion-safe:duration-150 motion-safe:ease-out';

/**
 * A stable 24px viewBox with independent outline and solid artwork. Outline
 * stays neutral as it fades, rather than transiently becoming a gold outline.
 * Route selection is owned by the shell, not an optimistic icon click state.
 */
export const PrimaryNavIcon = memo(function PrimaryNavIcon({ name, active }: Props) {
  return (
    <svg aria-hidden="true" focusable="false" data-vanta-nav-icon={name}
      data-active={active ? 'true' : 'false'} viewBox="0 0 24 24" width="24" height="24"
      className="block shrink-0" strokeLinecap="round" strokeLinejoin="round">
      <g data-icon-layer="outline" className={fade} opacity={active ? 0 : 1}
        color="var(--text-secondary)" fill="none" stroke="currentColor" strokeWidth="1.85">
        <OutlineShape name={name}/>
      </g>
      <g data-icon-layer="solid" className={fade} opacity={active ? 1 : 0}
        color="var(--active)" fill="currentColor" stroke="none">
        <FilledShape name={name}/>
      </g>
    </svg>
  );
});
