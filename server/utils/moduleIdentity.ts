import { parseAcademicYear, parseModuleCode } from "../ai/domain/moduleInput";

export const communityTopics = ["Modules","Housing","Food","Buses","Facilities","General"] as const;

export function moduleIdentity(year: unknown, code: unknown) {
  if (typeof year !== "string" || typeof code !== "string") throw new Error("Academic year and module code are required");
  return { year: parseAcademicYear(year).apiValue, code: parseModuleCode(code) };
}

export function validTopic(value: unknown): value is typeof communityTopics[number] {
  return typeof value === "string" && (communityTopics as readonly string[]).includes(value);
}
