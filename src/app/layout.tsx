import { cache } from 'react';
import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { JetBrains_Mono, Newsreader, Plus_Jakarta_Sans } from 'next/font/google';
import { Toaster } from 'sonner';
import { getDictionary, LOCALE_COOKIE_NAME, normalizeLocale } from '@/i18n';
import { getPlatformSettings } from '@/lib/settings';
import { AppProviders } from '@/components/providers/AppProviders';
import './globals.css';

const editorial = Newsreader({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-editorial',
  display: 'swap',
});

const sans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-sans',
  display: 'swap',
});

const mono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
  display: 'swap',
});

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

  return {
    title: {
      default: defaultTitle,
      template: `%s | ${settings.seal_label}`,
    },
    description,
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
      className={`${editorial.variable} ${sans.variable} ${mono.variable}`}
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
