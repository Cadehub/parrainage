import { cache } from 'react';
import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { Toaster } from 'sonner';
import { getDictionary, LOCALE_COOKIE_NAME, normalizeLocale } from '@/i18n';
import { getPlatformSettings } from '@/lib/settings';
import { AppProviders } from '@/components/providers/AppProviders';
import './globals.css';



const getLayoutPlatformSettings = cache(getPlatformSettings);

export async function generateMetadata(): Promise<Metadata> {
  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get(LOCALE_COOKIE_NAME)?.value;
  const settings = await getLayoutPlatformSettings();
  const locale = normalizeLocale(cookieLocale ?? settings.default_language);
  const dict = getDictionary(locale);
  const defaultTitle = locale === 'EN' ? settings.platform_name_en : settings.platform_name_fr;
  const description =
    (locale === 'EN' ? settings.intro_text_en : settings.intro_text_fr) ||
    dict.footer.description;

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

  return {
    metadataBase: new URL(baseUrl),
    title: {
      default: defaultTitle,
      template: `%s | ${settings.seal_label}`,
    },
    description,
    openGraph: {
      type: 'website',
      locale: locale === 'EN' ? 'en_US' : 'fr_FR',
      url: baseUrl,
      siteName: defaultTitle,
      title: defaultTitle,
      description,
    },
    twitter: {
      card: 'summary_large_image',
      title: defaultTitle,
      description,
    },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#671B35',
  viewportFit: 'cover',
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get(LOCALE_COOKIE_NAME)?.value;
  const settings = await getLayoutPlatformSettings();
  const initialLocale = normalizeLocale(cookieLocale ?? settings.default_language);

  return (
    <html
      lang={initialLocale.toLowerCase()}
    >
      <body className="min-h-screen bg-surface font-sans text-ink antialiased selection:bg-bordeaux-light selection:text-bordeaux-institutional">
        <AppProviders initialLocale={initialLocale} initialSettings={settings}>
          {children}
          <Toaster
            position="bottom-right"
            toastOptions={{
              style: {
                background: '#FFFFFF',
                border: '1px solid #E7DCE0',
                color: '#241B1F',
              },
            }}
          />
        </AppProviders>
      </body>
    </html>
  );
}
