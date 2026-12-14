import { NextResponse } from 'next/server';

export const dynamic = 'force-static';

export function GET() {
  const manifest = {
    id: '/admin/dashboard',
    name: 'Parrainage Club GI — Administration',
    short_name: 'Admin GI',
    description: 'Console d’administration du parrainage — IUT de Douala (Club GI)',
    start_url: '/admin/dashboard',
    scope: '/admin/',
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: '#FFFFFF',
    theme_color: '#671B35',
    icons: [
      {
        src: '/admin-icon/192',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any maskable',
      },
      {
        src: '/admin-icon/512',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any maskable',
      },
    ],
  };

  return NextResponse.json(manifest, {
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
