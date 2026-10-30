import { parseAsArrayOf, parseAsBoolean, parseAsString, parseAsStringLiteral } from "nuqs";
import { STAGE_OPTIONS } from "@/lib/display";

/** Register view state lives in the URL so filtered views can be shared and bookmarked. */
export const registerParams = {
  q: parseAsString.withDefault(""),
  stage: parseAsArrayOf(parseAsStringLiteral(STAGE_OPTIONS)).withDefault([]),
  blocked: parseAsBoolean.withDefault(false),
  /** Column id; a leading "-" means descending. */
  sort: parseAsString.withDefault(""),
};

export const selectedPageParam = parseAsString;
