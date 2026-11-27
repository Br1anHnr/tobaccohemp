import type { MetadataRoute } from "next";

/**
 * Keeps crawling disallowed until explicit commercial release approval.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      disallow: "/",
    },
  };
}
