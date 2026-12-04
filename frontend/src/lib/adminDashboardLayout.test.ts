import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { adminQuery } from './adminApi';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('Admin dashboard source contracts', () => {
  it('isolates admin navigation and page insets from the consumer shell', () => {
    const shell = read('src/components/AppLayout.tsx');
    expect(shell).toContain("pathname === '/admin' || Boolean(pathname?.startsWith('/admin/'))");
    expect(shell).toContain('const showBottomNav = !isAdminConsole');
    expect(shell).toContain("isAdminConsole && 'px-0 py-0'");
    expect(shell).toContain("isAdminConsole ? '/admin' : pathname");
  });
  it('keeps the tablet drawer and desktop rail at the same breakpoint', () => {
    const layout = read('src/app/admin/layout.tsx');
    expect(layout).toContain('min-[1024px]:flex');
    expect(layout).toContain('min-[1024px]:hidden');
    expect(layout).toContain("router.replace('/admin/compliance')");
    expect(layout).toContain("event.key === 'Escape'");
  });
  it('loads only selected analytics dashboards and invalidates obsolete responses', () => {
    const page = read('src/app/admin/analytics/page.tsx');
    const hooks = read('src/lib/hooks/useAnalytics.ts');
    expect(page).toContain("useExecutiveDashboard(activeTab === 'executive')");
    expect(page).toContain("useRevenueDashboard(activeTab === 'revenue')");
    expect(page).toContain("useProductDashboard(activeTab === 'product' || activeTab === 'content')");
    expect(page).toContain('const data = activeData.data');
    expect(hooks).toContain('if (!enabled) return');
    expect(hooks).toContain('id === requestId.current');
    expect(hooks).toContain('requestId.current += 1');
  });
  it('uses the active auth context for system health without changing RBAC', () => {
    const page = read('src/app/admin/infrastructure/page.tsx');
    expect(page).toContain('const { token } = useAuth()');
    expect(page).not.toContain('localStorage.getItem');
  });
  it('keeps compliance restricted tabs inaccessible to moderators', () => {
    const page = read('src/app/admin/compliance/page.tsx');
    expect(page).toContain("case 'audit-logs': return user?.role === 'MODERATOR' ? null");
    expect(page).toContain("case 'policies': return user?.role === 'MODERATOR' ? null");
    expect(page).toContain('flex flex-wrap gap-2 pb-2');
  });
});

describe('Admin filter serialization and pagination', () => {
  it('does not send unset filters as literal undefined or null', () => {
    const query = new URLSearchParams(adminQuery({ status: undefined, search: '', type: null, page: 1, limit: 50 }));
    expect(Array.from(query.entries())).toEqual([['page', '1'], ['limit', '50']]);
    expect(adminQuery()).toBe('');
  });
  it('preserves zero, false, and encoded search values', () => {
    const query = new URLSearchParams(adminQuery({ offset: 0, active: false, search: 'a & b' }));
    expect(query.get('offset')).toBe('0');
    expect(query.get('active')).toBe('false');
    expect(query.get('search')).toBe('a & b');
  });
  it('uses server pagination for coin orders and clears refund reasons on selection changes', () => {
    const page = read('src/app/admin/coin-payments/page.tsx');
    expect(page).toContain('offset: (page - 1) * pageSize');
    expect(page).toContain("setPage(1); setSelected(null); setRefundReason('')");
    expect(page).toContain('page * pageSize >= totalPurchases');
  });
  it('debounces finance search and invalidates stale audit results', () => {
    const finance = read('src/app/admin/finance/page.tsx');
    const audit = read('src/app/admin/audit/page.tsx');
    expect(finance).toContain('search: debouncedSearch || undefined');
    expect(finance).toContain('setDebouncedSearch(search.trim()); setPage(1)');
    expect(audit).toContain('id !== requestId.current');
    expect(audit).toContain("document.visibilityState !== 'visible'");
  });
});
