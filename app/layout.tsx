import type { Metadata } from 'next';
import { Geist_Mono, MuseoModerno, Plus_Jakarta_Sans } from 'next/font/google';
import { BRAND } from '@/lib/schemas/common';
import './globals.css';

// Saffron and white (08 §4): Plus Jakarta Sans for text and titles, Geist Mono for codes and clocks, Museo Moderno for
// the wordmark alone.
const jakarta = Plus_Jakarta_Sans({ subsets: ['latin'], display: 'swap', variable: '--font-jakarta' });
const geistMono = Geist_Mono({ subsets: ['latin'], display: 'swap', variable: '--font-geist-mono' });
const museoModerno = MuseoModerno({
  subsets: ['latin'],
  display: 'swap',
  weight: '600',
  variable: '--font-museo-moderno',
});

export const metadata: Metadata = {
  title: { default: BRAND.product, template: `%s · ${BRAND.product}` },
  description: `Courses, live classes and tests on ${BRAND.product}.`,
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={`${jakarta.variable} ${geistMono.variable} ${museoModerno.variable}`}>
      <body>{children}</body>
    </html>
  );
}
