// The signed-in app's bottom navigation: its six tabs, and which tab an
// address belongs to (pure, testable). The bar itself is
// app/app/bottom-nav.tsx; its icons are app/app/nav-icons.tsx.

export type TabId = "home" | "pay" | "invest" | "card" | "credits" | "profile";

export type Tab = { id: TabId; label: string; href: string };

/** The six tabs, in order. The tab reads "Invest"; its page reads "Investment". */
export const TABS: readonly Tab[] = [
  { id: "home", label: "Home", href: "/app" },
  { id: "pay", label: "Pay", href: "/app/pay" },
  { id: "invest", label: "Invest", href: "/app/investment" },
  { id: "card", label: "Card", href: "/app/card" },
  { id: "credits", label: "Credits", href: "/app/credits" },
  { id: "profile", label: "Profile", href: "/app/profile" },
];

// Does the address sit at, or under, this folder?
function under(pathname: string, folder: string): boolean {
  return pathname === folder || pathname.startsWith(`${folder}/`);
}

/**
 * The tab an address belongs to. Add money, Move money and the
 * statements are reached from Home, so they mark Home; Household is
 * reached from Profile, so it marks Profile. Anything else under /app
 * marks Home; an address outside /app marks no tab.
 */
export function activeTab(pathname: string | null): TabId | null {
  if (pathname === null || !under(pathname, "/app")) {
    return null;
  }
  if (under(pathname, "/app/pay")) return "pay";
  if (under(pathname, "/app/investment")) return "invest";
  if (under(pathname, "/app/card")) return "card";
  if (under(pathname, "/app/credits")) return "credits";
  if (under(pathname, "/app/profile") || under(pathname, "/app/household")) return "profile";
  return "home";
}
