import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { isSiteOpen } from '@/lib/site-launch';

const PUBLIC_SITE_ORIGIN = 'https://parrainage.biteckethan.com';
const ADMIN_PORTAL_MESSAGE = 'parrainage-iut-admin-connect-v1';

function getRedirectBase(request: NextRequest): string {
  const requestHost = (
    request.headers.get('x-forwarded-host') ??
    request.headers.get('host') ??
    ''
  )
    .split(',')[0]
    ?.trim()
    .toLowerCase() ?? '';
  const isLocalHost =
    requestHost === 'localhost' ||
    requestHost.startsWith('localhost:') ||
    requestHost === '127.0.0.1' ||
    requestHost.startsWith('127.0.0.1:');

  return process.env.NODE_ENV !== 'production' && isLocalHost
    ? request.url
    : PUBLIC_SITE_ORIGIN;
}

async function isAdminPortalPath(pathname: string): Promise<boolean> {
  const requestedHash = pathname.slice(1);
  if (!requestedHash || requestedHash.includes('/')) return false;

  const customHash = process.env.ADMIN_PORTAL_HASH?.trim();
  if (customHash && /^[a-zA-Z0-9_-]{8,64}$/.test(customHash)) {
    return requestedHash === customHash;
  }

  const secret =
    process.env.ATTESTATION_SIGNING_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'iut-gi-parrainage-admin-portal';
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(ADMIN_PORTAL_MESSAGE))
  );
  const expectedHash = Array.from(signature, (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 24);

  return requestedHash === expectedHash;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isAdminPage = pathname === '/admin' || pathname.startsWith('/admin/');
  const isAdminApi = pathname === '/api/admin' || pathname.startsWith('/api/admin/');
  const isAdminPortal =
    !isSiteOpen() &&
    ['GET', 'HEAD'].includes(request.method) &&
    (await isAdminPortalPath(pathname));

  if (!isSiteOpen() && !isAdminPage && !isAdminApi && !isAdminPortal) {
    if (pathname.startsWith('/api/') || pathname === '/api' || !['GET', 'HEAD'].includes(request.method)) {
      return NextResponse.json(
        { error: 'site_not_open', message: 'Le site ouvrira le 15 décembre 2026 à 00:00.' },
        {
          status: 503,
          headers: {
            'Cache-Control': 'no-store, max-age=0, must-revalidate',
            'X-Robots-Tag': 'noindex, nofollow, noarchive',
          },
        }
      );
    }

    if (pathname !== '/ouverture') {
      const response = NextResponse.redirect(new URL('/ouverture', getRedirectBase(request)));
      response.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
      response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
      return response;
    }

    const response = NextResponse.next();
    response.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return response;
  }

  if (isAdminPortal) {
    const response = NextResponse.next();
    response.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return response;
  }

  if (isAdminApi) {
    return NextResponse.next();
  }

  // Protège tout l'espace /admin/* (aucune redirection vers une page de login publique)
  if (!isAdminPage) {
    return NextResponse.next();
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey || supabaseUrl.includes('YOUR_PROJECT_REF')) {
    return NextResponse.redirect(new URL('/', getRedirectBase(request)));
  }

  let response = NextResponse.next({
    request: { headers: request.headers },
  });

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({
          request: { headers: request.headers },
        });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.redirect(new URL('/', getRedirectBase(request)));
    }
  } catch {
    return NextResponse.redirect(new URL('/', getRedirectBase(request)));
  }

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)'],
};
