export interface CheckoutProps {
  /** Full public /pay/ URL copied from the OnePay merchant console. */
  link: string;
  /** Optional exact self-hosted origin, pinned by the app. No trailing slash. */
  origin?: string;
}

/** Invalid links return null without logging or reflecting the input. */
export declare function getEmbedUrl(link: string, origin?: string): string | null;
