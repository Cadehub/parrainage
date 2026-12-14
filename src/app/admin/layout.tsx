import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  manifest: '/admin-manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Admin GI',
  },
  icons: {
    icon: '/admin-icon/192',
    apple: '/admin-icon/192',
  },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
