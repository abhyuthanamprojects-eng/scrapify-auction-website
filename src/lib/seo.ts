export const SITE_ORIGIN = "https://scrapifyauctions.com";

export function canonicalLink(path: string) {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return { rel: "canonical" as const, href: `${SITE_ORIGIN}${normalized === "/" ? "/" : normalized.replace(/\/+$/, "")}` };
}

/** Escape `<` to prevent `</script>` breakout inside serialized JSON-LD. */
export function jsonLdScript(data: unknown) {
  return {
    type: "application/ld+json",
    children: JSON.stringify(data).replace(/</g, "\\u003c"),
  };
}
