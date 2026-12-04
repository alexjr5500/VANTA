import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
