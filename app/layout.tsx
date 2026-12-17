import type { Metadata } from 'next';
import { Eczar, Geist_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import { BRAND } from '@/lib/schemas/common';
import './globals.css';

// Saffron and white: Plus Jakarta Sans for text and titles, Geist Mono for codes and clocks, Eczar for the
// wordmark alone. Only Latin is preloaded; Eczar's Devanagari loads where अक्षरकुल is shown (the sign-in screens).
const jakarta = Plus_Jakarta_Sans({ subsets: ['latin'], display: 'swap', variable: '--font-jakarta' });
const geistMono = Geist_Mono({ subsets: ['latin'], display: 'swap', variable: '--font-geist-mono' });
const eczar = Eczar({ subsets: ['latin'], display: 'swap', weight: ['500', '600'], variable: '--font-eczar' });

export const metadata: Metadata = {
  // M19 T7b (§7.11): a tab says only the page ("My courses"), on the main site and at every workspace's address.
  title: { default: BRAND.product, template: '%s' },
  description: `Courses, live classes and tests on ${BRAND.product}.`,
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={`${jakarta.variable} ${geistMono.variable} ${eczar.variable}`}>
      <body>{children}</body>
    </html>
  );
}
