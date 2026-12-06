// The site name used in browser tab titles.
export const SITE_NAME = "Bubble";

export const pages = [
  { id: "ai", label: "AI", href: "/", sub: "Today" },
  { id: "dotcom", label: "Dot-com", href: "/past/dotcom/", sub: "The 1990s" },
  { id: "housing", label: "Housing", href: "/past/housing/", sub: "The 2000s" },
  { id: "compare", label: "Compare", href: "/compare/", sub: "All three side by side" },
] as const;

export type PageId = typeof pages[number]["id"];
