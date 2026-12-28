import { parseDate, parseMoney, parsePeriod, schemas } from "./extract.js";
import { indiaDate } from "./documentAudit.js";

export const verifiedRules = [];

export function safeSource(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password
      ? u.href
      : null;
  } catch {
    return null;
  }
}

export function validRule(r, scholarshipId, type) {
  return (
    Boolean(r) &&
    r.verified === true &&
    r.scholarshipId === scholarshipId &&
    r.documentType === type &&
    Boolean(r.id) &&
    Boolean(r.excerpt?.trim()) &&
    Boolean(safeSource(r.sourceUrl)) &&
    Boolean(parseDate(r.verifiedAt)) &&
    Boolean(schemas[type]?.fields?.[r.field]) &&
    ["eq", "lte", "gte", "includes", "present"].includes(r.operator) &&
    (r.operator === "present" || r.expected !== undefined)
  );
}

export function evaluate(
  type,
  fields,
  scholarshipOrId,
  rules = verifiedRules,
  today = indiaDate(),
) {
  const scholarship =
    typeof scholarshipOrId === "object" && scholarshipOrId !== null
      ? scholarshipOrId
      : null;
  const scholarshipId = scholarship ? scholarship.id : scholarshipOrId;

  const results = Object.entries(schemas[type]?.fields || {}).map(
    ([key, label]) => {
      const f = fields[key] || { value: "", ambiguous: false, evidence: [] };
      let issue = "";
      if (f.ambiguous) issue = "We found more than one answer for this on the paper.";
      else if (!String(f.value).trim())
        issue =
          ["aishe", "course", "expiryDate", "validity", "validForYear", "nonCreamyLayer", "subCaste"].includes(key)
            ? "Not filled in. This one is optional."
            : "Not filled in.";
      else if (/Date$/.test(key) && !parseDate(f.value))
        issue = "We can’t read this as a date. Write it like 14/01/2025.";
      else if (key === "annualIncome" && parseMoney(f.value) === null)
        issue =
          "Write the whole family’s income for a year, in numbers.";
      else if (["period", "validForYear"].includes(key) && !parsePeriod(f.value))
        issue = "Write the year like 2024-25.";
      else if (key === "issueDate" && parseDate(f.value) > today)
        issue = "The date of issue is in the future.";
      else if (key === "expiryDate" && parseDate(f.value) < today)
        issue = "This paper has expired.";
      else if (
        key === "expiryDate" &&
        parseDate(fields.issueDate?.value) &&
        parseDate(f.value) < parseDate(fields.issueDate.value)
      )
        issue = "The expiry date is before the date of issue.";


      return {
        id: key,
        field: key,
        label,
        optional: ["aishe", "course", "expiryDate", "validity", "validForYear", "nonCreamyLayer", "subCaste"].includes(key),
        state: issue
          ? f.value && !f.ambiguous
            ? "Needs attention"
            : "Manual review required"
          : "Not verified",
        interpretation:
          issue ||
          "Filled in.",
        next: issue
          ? "Check it against your paper and correct it here."
          : "Check it against what the scholarship asks for.",
      };
    },
  );

  const applicable = rules.filter((r) => validRule(r, scholarshipId, type));
  for (const r of applicable) {
    const f = fields[r.field] || { value: "", ambiguous: false };
    const normalize = (value) =>
      /Date$/.test(r.field)
        ? parseDate(value)
        : r.field === "annualIncome"
          ? parseMoney(value)
          : ["period", "validForYear"].includes(r.field)
            ? parsePeriod(value)
            : String(value ?? "").trim().toLowerCase();
    const actual = normalize(f.value),
      expected = normalize(r.expected ?? "");
    const missing =
      !f.value ||
      f.ambiguous ||
      actual === null ||
      (r.operator !== "present" && expected === null);
    const pass =
      !missing &&
      {
        present: true,
        eq: actual === expected,
        lte: actual <= expected,
        gte: actual >= expected,
        includes: String(actual).includes(String(expected)),
      }[r.operator];
    results.push({
      id: r.id,
      field: r.field,
      label: schemas[type].fields[r.field],
      rule: r,
      state: missing
        ? "Manual review required"
        : pass
          ? "Looks good"
          : "Needs attention",
      interpretation: missing
        ? "We need this detail before we can check this rule."
        : pass
          ? "This fits the scholarship’s rule."
          : "This doesn’t fit the scholarship’s rule.",
      next: "Read the official rule before you apply.",
    });
  }


  return {
    results,
    schemeVerified: applicable.length > 0,
  };
}
