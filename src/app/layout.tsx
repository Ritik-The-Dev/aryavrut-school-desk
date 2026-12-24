import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/manrope';
import '@fontsource-variable/newsreader';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Aryavrut School Desk',
    template: '%s · Aryavrut School Desk',
  },
  description:
    'Fee desk and teacher cover planner for a 600-student school. Built for the Aryavrut trial assignment.',
};

export const viewport: Viewport = {
  themeColor: '#143d33',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
