import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { isSiteOpen } from '@/lib/site-launch';

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (!isSiteOpen()) {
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
      const redirectBase =
        process.env.NODE_ENV !== 'production' && isLocalHost
          ? request.url
          : 'https://parrainage.biteckethan.com';
      const response = NextResponse.redirect(new URL('/ouverture', redirectBase));
      response.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
      response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
      return response;
    }

    const response = NextResponse.next();
    response.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return response;
  }

  // Protège tout l'espace /admin/* (aucune redirection vers une page de login publique)
  if (!pathname.startsWith('/admin')) {
    return NextResponse.next();
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey || supabaseUrl.includes('YOUR_PROJECT_REF')) {
    return NextResponse.redirect(new URL('/', request.url));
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
      return NextResponse.redirect(new URL('/', request.url));
    }
  } catch {
    return NextResponse.redirect(new URL('/', request.url));
  }

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)'],
};
