/** Owner-neutral placeholders: safe to display even while the old account is fenced. */
export function ContentSkeleton() {
  return <div className="content-skeleton" role="status" aria-busy="true" aria-label="Loading profile content">{[1, 2, 3, 4, 5, 6, 7, 8].map(value => <i key={value} />)}</div>;
}

export function ProfileSkeleton({ switching = false }: { switching?: boolean }) {
  return <main className="profile-page" role="status" aria-busy="true" aria-label={switching ? 'Switching accounts' : 'Loading profile'}>
    <div className="profile-loading cover" />
    <div className="profile-loading identity"><i /><span /><span /><b /></div>
    <div className="profile-loading tabs" />
    <ContentSkeleton />
  </main>;
}
