import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isSiteOpen, SITE_LAUNCH_AT } from '@/lib/site-launch';
import { middleware } from '@/middleware';

describe('site launch gate', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the site closed until midnight in Douala', () => {
    expect(new Date(SITE_LAUNCH_AT).toISOString()).toBe('2026-12-14T23:00:00.000Z');
    expect(isSiteOpen(SITE_LAUNCH_AT - 1)).toBe(false);
  });

  it('opens the site at the scheduled instant', () => {
    expect(isSiteOpen(SITE_LAUNCH_AT)).toBe(true);
    expect(isSiteOpen(SITE_LAUNCH_AT + 1)).toBe(true);
  });

  it('blocks page and API requests until launch and disables caching', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(SITE_LAUNCH_AT - 1);

    const pageResponse = await middleware(
      new NextRequest('https://localhost:3100/recherche', {
        headers: {
          'x-forwarded-host': 'parrainage.biteckethan.com',
          'x-forwarded-proto': 'https',
        },
      })
    );
    expect(pageResponse.status).toBe(307);
    expect(pageResponse.headers.get('location')).toBe(
      'https://parrainage.biteckethan.com/ouverture'
    );
    expect(pageResponse.headers.get('cache-control')).toContain('no-store');

    const apiResponse = await middleware(new NextRequest('https://example.test/api/public/search'));
    expect(apiResponse.status).toBe(503);
    expect(apiResponse.headers.get('cache-control')).toContain('no-store');

    const postResponse = await middleware(
      new NextRequest('https://example.test/', { method: 'POST' })
    );
    expect(postResponse.status).toBe(503);

    const countdownResponse = await middleware(new NextRequest('https://example.test/ouverture'));
    expect(countdownResponse.status).toBe(200);
    expect(countdownResponse.headers.get('cache-control')).toContain('no-store');
  });

  it('lets page requests through at the launch instant', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(SITE_LAUNCH_AT);

    const response = await middleware(new NextRequest('https://example.test/recherche'));
    expect(response.status).toBe(200);
  });
});
