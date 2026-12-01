import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAppVersionInfo } from '@/lib/app-version';

describe('app-version metadata helper', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds version info with commit link when SHA is hexadecimal', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION', '0.2.3');
    vi.stubEnv('NEXT_PUBLIC_GIT_COMMIT_SHA', '5885b12');
    vi.stubEnv('NEXT_PUBLIC_GIT_COMMIT_DATE', '2026-12-01T08:54:23+01:00');

    const info = getAppVersionInfo();
    expect(info.version).toBe('0.2.3');
    expect(info.commitSha).toBe('5885b12');
    expect(info.commitShortDate).toBe('2026-12-01');
    expect(info.commitUrl).toBe('https://github.com/matoy/home-cockpit/commit/5885b12');
  });

  it('falls back gracefully and omits commit URL for non-hex SHAs', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION', '');
    vi.stubEnv('NEXT_PUBLIC_GIT_COMMIT_SHA', 'dev');
    vi.stubEnv('NEXT_PUBLIC_GIT_COMMIT_DATE', '');

    const info = getAppVersionInfo();
    expect(info.version).toBe('0.1.0');
    expect(info.commitSha).toBe('dev');
    expect(info.commitShortDate).toBe('');
    expect(info.commitUrl).toBeNull();
  });
});
