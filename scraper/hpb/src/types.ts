/**
 * Shared types for the Hot Pepper Beauty esthetic-salon scraper.
 */

export interface SalonProfile {
  /** Salon ID from the URL, e.g. "slnH000123456" */
  id: string;
  url: string;
  name: string;
  /** Short marketing tagline shown at the top of the salon page */
  catchCopy: string | null;
  /** Longer free-text description (PR text / atmosphere) */
  description: string | null;
  address: string | null;
  access: string | null;
  businessHours: string | null;
  closedDays: string | null;
  paymentMethods: string | null;
  staffCount: string | null;
  /**
   * All remaining label→value pairs from the salon data table
   * (設備, こだわり条件, 総席数, スタッフ募集 etc.) — this is where
   * "atmosphere" style metadata lands.
   */
  features: Record<string, string>;
  /** Area code or label the salon was discovered under (e.g. svcSA/macAA) */
  areaCode: string | null;
}

export interface MenuItem {
  salonId: string;
  kind: 'menu' | 'coupon';
  title: string;
  /**
   * Normalized integer yen price. When the cell shows several prices
   * (通常価格→割引価格) this is the lowest — the effective price.
   */
  priceYen: number | null;
  /** The raw price text as shown on the page, e.g. "¥5,500(税込)" */
  priceRaw: string;
  /** Treatment duration in minutes if the title/description mentions one */
  durationMin: number | null;
  description: string | null;
}

export interface FetchResult {
  url: string;
  status: number;
  html: string;
}
