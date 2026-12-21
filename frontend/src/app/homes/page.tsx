import { fetchHomes, fetchHomePropertyTypes, fetchHomeRentPeriods } from '@/lib/services';
import { HomeFilterBar } from '@/components/homes/HomeFilterBar';
import EmptyState from '@/components/ui/EmptyState';
import { PostHomeButton } from '@/components/homes/PostHomeButton';
import HomesResults from '@/components/homes/HomesResults';
import { ArrowRight, Building2, ShieldCheck } from 'lucide-react';

const PAGE_LIMIT = 20;

export const metadata = {
  title: 'VANTA Homes — Find a place to call home',
  description: 'Discover homes and apartments for rent on VANTA.',
};

export default async function HomesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const resolvedSearchParams = await searchParams;
  const params: Record<string, string> = {};
  const setIf = (key: string, val: string | string[] | undefined) => {
    if (val !== undefined && val !== '') params[key] = Array.isArray(val) ? val[0] : val;
  };
  setIf('city', resolvedSearchParams.city);
  setIf('area', resolvedSearchParams.area);
  setIf('propertyType', resolvedSearchParams.propertyType);
  setIf('minRent', resolvedSearchParams.minRent);
  setIf('maxRent', resolvedSearchParams.maxRent);
  setIf('bedrooms', resolvedSearchParams.bedrooms);
  setIf('bathrooms', resolvedSearchParams.bathrooms);
  setIf('furnished', resolvedSearchParams.furnished);
  setIf('q', resolvedSearchParams.q);
  if (params.q) params.search = params.q;
  setIf('sort', resolvedSearchParams.sort || 'newest');
  params.limit = String(PAGE_LIMIT);

  let propertyTypes: string[] = [];
  let rentPeriods: string[] = [];
  try { propertyTypes = (await fetchHomePropertyTypes())?.propertyTypes || []; } catch {}
  try { rentPeriods = (await fetchHomeRentPeriods())?.rentPeriods || []; } catch {}

  const retryHref = `/homes?${new URLSearchParams(params).toString()}`;
  let data: any = { data: [], nextCursor: null, hasMore: false };
  let loadError: string | null = null;
  try {
    const res = await fetchHomes(params);
    data = res || data;
    if (!Array.isArray(data?.data)) {
      throw new Error('The Homes service returned an unexpected response.');
    }
  } catch (error) {
    console.error('[HOMES_PAGE_LOAD_ERROR]', error);
    loadError = 'We could not load property listings right now. Your filters have been kept — please try again.';
    data = { data: [], nextCursor: null, hasMore: false };
  }

  const quickTypes = [
    { label: 'Apartments', value: 'APARTMENT' },
    { label: 'Flats', value: 'FLAT' },
    { label: 'Studios', value: 'STUDIO' },
    { label: 'Duplexes', value: 'DUPLEX' },
  ];

  return (
    <main data-vanta-page="homes" className="relative left-1/2 flex h-[var(--vanta-content-vh,var(--vanta-vh,100dvh))] min-h-0 w-screen max-w-none -translate-x-1/2 flex-col overflow-hidden bg-[var(--background)] text-white">
      <header className="relative z-50 h-14 shrink-0 border-b border-white/[.06] bg-[var(--header-surface)] px-4">
        <div className="flex h-full w-full items-center justify-between gap-4">
          <a href="/homes" className="flex min-w-0 items-center gap-3" aria-label="VANTA Homes">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-theme-accent-base text-black"><Building2 size={19} /></span>
            <span className="flex items-baseline gap-2">
              <span className="text-sm font-black tracking-[.16em] text-theme-accent-warm">VANTA</span>
              <span className="text-sm font-medium text-white/80">Homes</span>
            </span>
          </a>
          <div className="flex shrink-0 items-center gap-2">
            <a href="/homes/manage" className="hidden px-3 py-2 text-sm text-white/60 transition hover:text-white sm:inline-flex">My listings</a>
            <PostHomeButton />
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">


      <section className="border-b border-white/[.06] bg-[radial-gradient(ellipse_at_top_left,rgb(var(--theme-accent-base-rgb)/.075),transparent_52%)]">
        <div className="mx-auto w-full max-w-[1500px] px-3 pb-4 pt-5 sm:px-5 sm:pb-5 sm:pt-6 lg:px-8">
          <div className="w-full">
            <p className="text-[10px] font-bold uppercase leading-4 tracking-[.2em] text-theme-accent-base">Find a place to call home</p>
            <h1 className="mt-2 max-w-3xl text-[26px] font-semibold leading-[1.15] tracking-tight sm:text-3xl">Homes for the way you live.</h1>
            <p className="mt-2 max-w-2xl text-[13px] leading-5 text-white/55 sm:text-sm sm:leading-6">Search available rentals by location, price and property type. Compare the details and contact the owner when you find the right fit.</p>
          </div>
          <div className="mt-4 w-full max-w-5xl">
            <HomeFilterBar propertyTypes={propertyTypes} rentPeriods={rentPeriods} current={params} />
          </div>
          <div className="mt-3 flex items-center gap-2 text-[11px] text-white/40">
            <ShieldCheck size={14} className="shrink-0 text-theme-accent-base" />
            Verify the property and owner before paying a deposit.
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-[1500px] px-3 pb-28 pt-5 sm:px-5 sm:pt-6 lg:px-8">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight sm:text-xl">{params.q || params.city || params.area ? 'Search results' : 'Recently added homes'}</h2>
            <p className="mt-1 text-xs text-white/45 sm:text-sm">{data.data.length ? `Showing ${data.data.length} available propert${data.data.length === 1 ? 'y' : 'ies'}.` : 'No approved listings matched this search.'}</p>
          </div>
          <a href="/homes/manage" className="inline-flex items-center gap-1.5 py-2 text-sm text-white/55 transition hover:text-theme-accent-soft">Manage listings <ArrowRight size={14} /></a>
        </div>
        {loadError ? (
          <div role="alert" className="rounded-xl border border-red-400/20 bg-[var(--surface)] px-4 py-7 text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-red-400/10 text-red-300"><Building2 size={22} /></span>
            <h3 className="mt-4 text-base font-semibold text-white">Homes could not be loaded</h3>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-white/50">{loadError}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <a href={retryHref} className="inline-flex min-h-11 items-center rounded-lg bg-theme-accent-base px-4 text-sm font-semibold text-black transition hover:bg-theme-accent-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]">Try again</a>
              <a href="/homes" className="inline-flex min-h-10 items-center rounded-lg border border-white/[.12] px-4 text-sm text-white/75 transition hover:bg-white/[.06]">Clear filters</a>
            </div>
          </div>
        ) : data.data.length === 0 ? (
          <div className="rounded-xl border border-white/[.07] bg-[var(--surface)] px-4 py-7 text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-theme-accent-base/[.1] text-theme-accent-soft"><Building2 size={22}/></span>
            <h3 className="mt-4 text-base font-semibold text-white">{params.q || params.city || params.area || params.propertyType ? 'No homes match those filters' : 'No approved homes yet'}</h3>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-white/50">{params.q || params.city || params.area || params.propertyType ? 'Try a broader location, another property type, or clear your filters. Only approved and available listings appear here.' : 'New rentals appear here after the owner submits them and VANTA approves them. You can still browse VANTA or list a property.'}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {(params.q || params.city || params.area || params.propertyType || params.minRent || params.maxRent || params.bedrooms || params.bathrooms || params.furnished) && <a href="/homes" className="inline-flex min-h-10 items-center rounded-lg border border-white/[.12] px-4 text-sm text-white/75 transition hover:bg-white/[.06]">Clear filters</a>}
              <a href="/homes/create" className="inline-flex min-h-10 items-center rounded-lg bg-theme-accent-base px-4 text-sm font-semibold text-black transition hover:bg-theme-accent-soft">List a property</a>
            </div>
          </div>
        ) : (
          <HomesResults initialListings={data.data} initialCursor={data.nextCursor || null} initialHasMore={Boolean(data.hasMore && data.nextCursor)} filters={params} pageLimit={PAGE_LIMIT} />
        )}
      </section>
      </div>
    </main>
  );
}
