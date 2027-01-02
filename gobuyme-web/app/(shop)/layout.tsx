import type { Metadata } from 'next';
import './globals.css';
import { AuthProvider } from '@/context/AuthContext';
import { CartProvider } from '@/context/CartContext';
import { StateProvider } from '@/context/StateContext';
import { ToastProvider } from '@/components/ui/Toast';
import { ConfirmProvider } from '@/components/ui/Confirm';
import { ThemeScript } from '@/components/ui/ThemeScript';
import { WhatsAppFab } from '@/components/ui/WhatsAppFab';
import { AnalyticsTracker } from '@/components/AnalyticsTracker';
import { MarketingTags } from '@/components/MarketingTags';
import { AppDownloadBanner } from '@/components/AppDownloadBanner';
import GoBuyMeWebMCP from '@/components/webmcp/GoBuyMeWebMCP';
import { SITE_URL, SITE_NAME, DEFAULT_TITLE, DEFAULT_DESCRIPTION } from '@/lib/seo';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: DEFAULT_TITLE,
    template: `%s | ${SITE_NAME}`,
  },
  description: DEFAULT_DESCRIPTION,
  applicationName: SITE_NAME,
  category: 'food',
  // Favicon comes from the app/(shop)/icon.png file convention — do not add an
  // explicit icons entry here; /icon.png no longer exists as a static route.
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    locale: 'en_NG',
    url: '/',
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
  },
  twitter: {
    card: 'summary_large_image',
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 },
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-mode="light" suppressHydrationWarning>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <ThemeScript />
      </head>
      <body>
        <AppDownloadBanner />
        <AuthProvider>
          <StateProvider>
            <CartProvider>
              <ToastProvider>
                <ConfirmProvider>
                  {children}
                  <WhatsAppFab />
                  <AnalyticsTracker />
                  <MarketingTags />
                  <GoBuyMeWebMCP />
                </ConfirmProvider>
              </ToastProvider>
            </CartProvider>
          </StateProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
