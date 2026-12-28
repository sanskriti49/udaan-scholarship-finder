import { parseDate, parsePeriod } from "./extract.js";

export const MAX_COMPARISON_DOCUMENTS = 6;
export function indiaDate(now = new Date()) {
  if (typeof now === "string" && /^\d{4}-\d{2}-\d{2}$/.test(now)) return parseDate(now);
  const date = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export function financialYear(now = new Date()) {
  const today = indiaDate(now);
  if (!today) return null;
  const start = Number(today.slice(0, 4)) - (today.slice(5) < "04-01" ? 1 : 0);
  return { today, label: `FY ${start}-${String(start + 1).slice(-2)}`, period: `${start}-${start + 1}`, start: `${start}-04-01`, end: `${start + 1}-03-31` };
}
const value = (fields, key) => fields[key]?.ambiguous ? "" : String(fields[key]?.value || "").trim();
const plainDate = date => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
const item = (id, tone, title, detail, next, fields = []) => ({ id, tone, title, detail, next, fields });

function relativeAnniversary(issue, clause) {
  const match = clause.match(/^(?:validity(?: period)?\s*:\s*)?(?:valid\s+)?(?:for\s+)?(one|two|three|six|twelve|\d{1,2})\s+(day|month|year)s?\s+from\s+(?:the\s+)?(?:date of issue|issue date|issue|issuance)\.?$/i);
  if (!match) return null;
  const amount = ({ one: 1, two: 2, three: 3, six: 6, twelve: 12 })[match[1].toLowerCase()] || Number(match[1]);
  if (!(amount >= 1 && amount <= 60)) return null;
  const [year, month, day] = issue.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (match[2].toLowerCase() === "day") date.setUTCDate(day + amount);
  else {
    const target = month - 1 + amount * (match[2].toLowerCase() === "year" ? 12 : 1);
    const last = new Date(Date.UTC(year, target + 1, 0)).getUTCDate();
    date.setUTCFullYear(year, target, Math.min(day, last));
  }
  return date.toISOString().slice(0, 10);
}

export function auditCertificate(type, fields, now = new Date()) {
  const fy = financialYear(now), findings = [];
  if (!fy) return { fy: null, findings: [item("audit-date", "review", "We can’t tell today’s date", "Your device’s date could not be read, so dates were not checked.", "Check the date set on your phone or computer.")] };
  const issue = parseDate(value(fields, "issueDate"));
  const expiry = parseDate(value(fields, "expiryDate"));
  const validYear = parsePeriod(value(fields, "validForYear"));
  const category = value(fields, "casteCategory").toUpperCase();
  const ncl = /non[- ]creamy|\bobc[- ]ncl\b/i.test([category, value(fields, "documentLabel"), value(fields, "nonCreamyLayer")].join(" "));
  const fyRelevant = type === "income" || type === "ews" || type === "caste" && (category === "EWS" || /^OBC(?:[- ]NCL)?$/.test(category) && ncl);
  if (issue && expiry && expiry < issue) findings.push(item("date-order", "attention", "The dates don’t add up", "The expiry date is before the date of issue.", "Check both dates against your paper and correct the one that is wrong.", ["issueDate", "expiryDate"]));
  if (expiry) findings.push(item("expiry", expiry < fy.today ? "attention" : "note", expiry < fy.today ? "This paper has expired" : "Not expired yet", `The expiry date on it is ${plainDate(expiry)}.`, expiry < fy.today ? "Check the date is right. If it is, ask the office that issued it for a new one." : "Make sure it will still be valid on the day you apply.", ["expiryDate"]));
  const validity = value(fields, "validity");
  const anniversary = issue && issue <= fy.today && !expiry ? relativeAnniversary(issue, validity) : null;
  if (anniversary) findings.push(item("relative-validity", anniversary <= fy.today ? "attention" : "note", anniversary <= fy.today ? "This paper may have run out" : "Still within its valid period", `Counting from the date of issue, it ${anniversary <= fy.today ? "was" : "is"} valid until about ${plainDate(anniversary)}.`, anniversary <= fy.today ? "Ask the office that issued it whether you need a new one." : "Apply before then, or check the exact last day with the office that issued it.", ["issueDate", "validity"]));
  else if (validity && !expiry && !validYear) findings.push(item("validity-clause", "review", "Check how long it is valid", "The paper says something about validity, but we couldn’t work out an exact end date.", "Read that line on your paper, then check what the scholarship asks for.", ["validity"]));
  if (!fyRelevant) {
    if (type === "caste") findings.push(item("fy-scope", "note", "An old date is usually not a problem here", "A caste certificate doesn’t expire just because it was issued a while ago. A non-creamy layer certificate is different and is often needed fresh.", "Check if the scholarship also asks for an income, EWS or non-creamy layer certificate.", ["casteCategory", "nonCreamyLayer"]));
    return { fy, findings };
  }
  if (!issue) findings.push(item("fy-issue", "review", "We need the date of issue", "It is missing or unclear, so we couldn’t check if the paper is recent enough.", "Find the date the paper was issued (not a birth date or an income year) and add it.", ["issueDate"]));
  else if (issue > fy.today) findings.push(item("fy-issue", "attention", "The date of issue is in the future", `It says ${plainDate(issue)}, but today is ${plainDate(fy.today)}.`, "Check the date on your paper and correct it here.", ["issueDate"]));
  else if (issue < fy.start) findings.push(item("fy-issue", "review", "Issued before this financial year", `It was issued on ${plainDate(issue)}, in ${financialYear(issue).label}. This year, ${fy.label}, began on ${plainDate(fy.start)}. That does not mean it has expired.`, "Some scholarships only take a certificate from this year. Check the rules, and get a new one if you need it.", ["issueDate"]));
  else findings.push(item("fy-issue", "note", "Issued this financial year", `It was issued on ${plainDate(issue)}, in ${fy.label}.`, "Nothing to do.", ["issueDate"]));
  if (validYear) findings.push(item("validity-year", validYear === fy.period ? "note" : "review", validYear === fy.period ? "Valid for this financial year" : "Valid for a different year", `The paper says it is valid for ${validYear}. This year is ${fy.label}.`, validYear === fy.period ? "Nothing to do." : "Check which year the scholarship asks for. You may need a new certificate.", ["validForYear"]));
  const assessed = parsePeriod(value(fields, "period"));
  if (assessed && assessed !== fy.period) findings.push(item("assessment-year", "note", "The income is for an earlier year", `The income shown is for ${assessed}. That is normal: certificates usually show last year’s income.`, "Nothing to do, unless the scholarship asks for a different year.", ["period"]));
  return { fy, findings };
}

function nameParts(raw) {
  if (typeof raw !== "string" || raw.length > 200 || /[^\p{L}\p{M}\s.'’\-\u200B-\u200D\uFEFF]/u.test(raw)) return null;
  const normalized = raw.normalize("NFKD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1").replace(/[\u200B-\u200D\uFEFF]/g, "").toLowerCase();
  const tokens = normalized.match(/[\p{L}\p{M}]+/gu) || [];
  return tokens.length && tokens.length <= 12 ? tokens : null;
}
export function levenshtein(a, b) {
  const left = Array.from(a), right = Array.from(b);
  let row = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 0; i < left.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < right.length; j++) next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + (left[i] === right[j] ? 0 : 1)));
    row = next;
  }
  return row[right.length];
}
const initial = token => /^\p{L}\p{M}*$/u.test(token);
const aligned = (a, b) => a === b || initial(a) && b.startsWith(a) || initial(b) && a.startsWith(b);
const phonetic = token => /^[a-z]{4,}$/.test(token) ? token[0] + token.slice(1).replace(/[aeiouy]/g, "").replace(/(.)\1+/g, "$1") : null;
const comparison = (kind, title, detail) => ({ kind, title, detail, advisory: true });
const scripts = ["Latin", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam", "Arabic", "Cyrillic", "Greek", "Han", "Hangul"].map(script => new RegExp(`\\p{Script=${script}}`, "u"));
const scriptOf = tokens => scripts.map((pattern, index) => pattern.test(tokens.join("")) ? index : -1).filter(index => index !== -1);

export function compareNames(left, right) {
  const a = nameParts(left), b = nameParts(right);
  if (!a || !b) return comparison("unknown", "We couldn’t compare this name", "It is missing, or has numbers or symbols in it. Check it against your paper and correct it.");
  if (a.join(" ") === b.join(" ")) return comparison("exact", "Same spelling", "Capital letters, dots and accents don’t matter here.");
  if (a.join("") === b.join("")) return comparison("structure", "The spacing is different", "The letters are the same but split differently. Use one version everywhere if you can.");
  if ([...a].sort().join(" ") === [...b].sort().join(" ")) return comparison("structure", "The order is different", "Both have the same names in a different order. Check which order the form asks for.");
  if (a.length === b.length && a.every((token, i) => aligned(token, b[i]))) return comparison("initials", "One uses an initial", "One paper has an initial where the other has the full name. Many forms ask for the full name.");
  if (a.every(initial) || b.every(initial)) return comparison("unknown", "Only initials here", "There isn’t enough of the name to compare. Check what the initials stand for.");
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let cursor = 0;
  for (const token of long) if (token === short[cursor]) cursor++;
  if (short.length >= 2 && cursor === short.length && a[0] === b[0] && a.at(-1) === b.at(-1)) return comparison("missing_parts", "A middle name is missing", "The first and last names match, but one has a middle name the other doesn’t. Check if the form needs your full name.");
  const scriptA = scriptOf(a), scriptB = scriptOf(b);
  if (scriptA.length !== 1 || scriptB.length !== 1 || scriptA[0] !== scriptB[0]) return comparison("unknown", "These are in different scripts", "We can’t compare names across scripts, such as Hindi and English. Read both yourself to make sure they match.");
  if (a.length === b.length && a.every((token, i) => token === b[i] || Math.min(Array.from(token).length, Array.from(b[i]).length) >= 4 && (levenshtein(token, b[i]) <= Math.max(1, Math.floor(Math.max(token.length, b[i].length) * .2)) || phonetic(token) && phonetic(token) === phonetic(b[i]))))
    return comparison("spelling", "The spelling is slightly different", "A few letters differ. If it’s our reading mistake, correct it here. If your papers really differ, ask the office to fix one.");
  if (a.some(token => !initial(token) && b.includes(token))) return comparison("partial", "Only part of the name matches", "Compare both full names with the name on your form.");
  return comparison("different", "These names don’t match", "First check that we read them correctly and that both papers are yours. If they really differ, ask the office that issued the paper.");
}

export function auditNames(field, documents = [], declaredName = "", currentId = null) {
  const current = field?.ambiguous ? "" : field?.value || "";
  const references = [...(declaredName.trim() ? [{ id: "declared", label: "your form", name: declaredName }] : []), ...documents.filter(doc => doc.id !== currentId).slice(0, MAX_COMPARISON_DOCUMENTS)];
  return references.map(ref => ({ id: ref.id, label: ref.label, name: ref.name, ...compareNames(current, ref.name) }));
}
