import mongoose from "mongoose";
import Scholarship from "../models/Scholarship.js";

// Only government offices can register under these endings.
const GOVERNMENT_DOMAINS = ["gov.in", "nic.in"];

// Registered colleges, universities and education bodies. Real, but not government portals.
const EDUCATION_DOMAINS = ["ac.in", "edu.in", "res.in", "aicte-india.org"];

const KNOWN_PROVIDER_DOMAINS = [
  "tatatrusts.org",
  "reliancefoundation.org",
  "azimpremjifoundation.org",
  "buddy4study.com",
  "drreddysfoundation.org",
  "infosys.org",
  "adityabirla.com",
  "hdfcbank.com",
  "vidyasaarathi.co.in",
  "ongcindia.com",
  "coalindia.in",
];

const SUSPICIOUS_TLDS = [
  ".xyz", ".top", ".online", ".site", ".club", ".buzz", ".work", ".space",
  ".click", ".link", ".tk", ".ml", ".ga", ".cf", ".gq",
];

// `path` limits an entry to part of a site: drive.google.com is not a form builder.
const FREE_HOSTS = [
  { host: "blogspot.com" }, { host: "wordpress.com" }, { host: "wixsite.com" }, { host: "weebly.com" },
  { host: "sites.google.com" }, { host: "forms.gle" }, { host: "docs.google.com", path: "/forms" },
];

const SHORTENERS = ["bit.ly", "tinyurl.com", "cutt.ly", "t.ly", "rb.gy", "is.gd", "shorturl.at", "rebrand.ly", "ow.ly", "t.co"];

const UPI_HANDLES = "upi|ok(?:axis|icici|hdfcbank|sbi)|paytm|pt(?:axis|hdfc|sbi|yes)|ybl|ibl|axl|apl|yapl|rapl|abfspay|axisb|axisbank|airtel|barodampay|fbl|freecharge|hdfcbank|icici|idfcbank|ikwik|indus|jupiteraxis|kotak|mbk|naviaxis|pingpay|pnb|postbank|sbi|slice|superyes|tapicici|timecosmos|unionbank|waaxis|wahdfcbank|waicici|wasbi|yesbank|yesg";

const under = (hostname, domain) => hostname === domain || hostname.endsWith("." + domain);

const OFFICIAL_REGISTRY = [
  {
    name: "National Scholarship Portal (NSP)",
    authority: "Ministry of Electronics & Information Technology / MoE",
    domain: "scholarships.gov.in",
    url: "https://scholarships.gov.in",
    type: "Central government",
    sslVerified: true,
    description: "The main portal for central government scholarships.",
  },
  {
    name: "AICTE Pragati & Saksham Portal",
    authority: "All India Council for Technical Education",
    domain: "aicte-india.org",
    url: "https://www.aicte-india.org",
    type: "Technical education",
    sslVerified: true,
    description: "Pragati, Saksham and Swanath scholarships for technical courses.",
  },
  {
    name: "UGC e-Scholarship Portal",
    authority: "University Grants Commission",
    domain: "ugc.ac.in",
    url: "https://www.ugc.gov.in",
    type: "Higher education",
    sslVerified: true,
    description: "National scholarships for single girl children, PG rank holders and minorities.",
  },
  {
    name: "MahaDBT Aaple Sarkar",
    authority: "Government of Maharashtra",
    domain: "mahadbt.maharashtra.gov.in",
    url: "https://mahadbt.maharashtra.gov.in",
    type: "State government",
    sslVerified: true,
    description: "Scholarships and fee refunds after Class 10 for students in Maharashtra.",
  },
  {
    name: "State Scholarship Portal (SSP Karnataka)",
    authority: "Government of Karnataka / Centre for e-Governance",
    domain: "ssp.postmatric.karnataka.gov.in",
    url: "https://ssp.postmatric.karnataka.gov.in",
    type: "State government",
    sslVerified: true,
    description: "Scholarships after Class 10 for students in Karnataka.",
  },
  {
    name: "UP Scholarship & Fee Reimbursement",
    authority: "Government of Uttar Pradesh",
    domain: "scholarship.up.gov.in",
    url: "https://scholarship.up.gov.in",
    type: "State government",
    sslVerified: true,
    description: "Scholarships and fee refunds for students from Uttar Pradesh.",
  },
  {
    name: "Medhashree & Oasis Portal (West Bengal)",
    authority: "Government of West Bengal",
    domain: "oasis.gov.in",
    url: "https://oasis.gov.in",
    type: "State government",
    sslVerified: true,
    description: "Scholarships for OBC, SC and ST students in West Bengal.",
  },
  {
    name: "Tata Trusts Educational Grants",
    authority: "Tata Trusts Philanthropy",
    domain: "tatatrusts.org",
    url: "https://www.tatatrusts.org",
    type: "Foundation",
    sslVerified: true,
    description: "Merit and travel grants for higher studies in India and abroad.",
  },
  {
    name: "Reliance Foundation Undergraduate Scholarships",
    authority: "Reliance Foundation",
    domain: "reliancefoundation.org",
    url: "https://www.reliancefoundation.org",
    type: "Company foundation",
    sslVerified: true,
    description: "Scholarships for undergraduates across India.",
  },
];

const MONEY = String.raw`(?:₹|\brs\.?|\binr\b|\brupees?)\s*[0-9][0-9,]*|\b[0-9][0-9,]*\s*(?:/-|rupees?\b|rs\b)`;
const FEE_PATTERNS = [
  /\b(?:registration|application|processing|verification|admission|security|service|activation|file)\s+(?:fees?|charges?|deposit)\b/i,
  /\brefundable\s+(?:charge|fee|deposit|amount)/i,
  // "The government will pay ₹25,000" is an award, not a request.
  new RegExp(String.raw`(?<!(?<!you\s)(?:will|shall|would)\s)\b(?:pay|paying|deposit|transfer|send)\b[^.!?\n]{0,30}?(?:${MONEY})`, "i"),
  new RegExp(String.raw`\b(?:fees?|charges?)\s*(?:of|is|:|-|=|only)?\s*(?:${MONEY})`, "i"),
  new RegExp(String.raw`(?:${MONEY})\s*(?:only\s+)?(?:as\s+)?(?:a\s+)?(?:fees?|charges?)\b`, "i"),
  /(?:पंजीकरण|आवेदन|रजिस्ट्रेशन|प्रोसेसिंग)\s*(?:शुल्क|फीस|फ़ीस)/u,
];
// Official notices say "there is no application fee" and "never share your OTP". Those are not requests.
const REASSURANCE = /\b(?:no|zero|without|never|not|don[’']?t|doesn[’']?t|won[’']?t)\s+(?:(?:any|an?|the|your|you|application|registration|processing|charge|pay|share|send|ask|asks|asked|for|to|have|need|require|is|be|with|anyone|or|give)\s+){0,7}(?:fees?|charges?|otps?|pin|cvv|money|payment|password)\b/gi;
const SECRET = /\b(?:otps?|one[\s-]time password|(?:upi|atm|card|debit card)\s+pin|cvv|net\s?banking\s+(?:password|id)|card\s+number)\b/i;
const SHARE = /\b(?:share|send|tell|give|enter|provide|forward|reply|batao|bataye|bheje|bhejo)\b/i;
const EASY_MONEY = [
  /\b100\s?%\s*(?:selection|guaranteed?|approval)/i,
  /\bguaranteed\s+(?:selection|scholarship|approval)/i,
  /\bdirect bank transfer without exam/i,
  /\binstant\s+(?:scholarship\s+)?(?:approval|scholarship)/i,
  /\b(?:aadhaa?r|documents?|papers|bank details|passbook)\b[^.!?\n]{0,40}\b(?:on|to|via)\s+whats\s?app/i,
  /\bwhats\s?app\b[^.!?\n]{0,40}\b(?:aadhaa?r|documents?|bank details|passbook)\b/i,
];
const CLAIMS_GOVERNMENT = /\b(?:ministry|minister|government|govt|sarkar|sarkari|pradhan\s*mantri|pm\b|yojana|nsp|national scholarship portal|ugc|aicte)/i;

const linkPattern = /(?<![@\w.-])(?:https?:\/\/)?(?:[a-z0-9-]{1,63}\.){1,6}[a-z]{2,24}(?::\d{1,5})?(?:[/?#][^\s<>"']{0,500})?/gi;
const MAX_LINKS = 5;

function parseAddress(value) {
  const raw = String(value || "").trim();
  if (!raw || /\s/.test(raw)) return null;
  try {
    const parsed = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : "https://" + raw);
    return ["http:", "https:"].includes(parsed.protocol) && parsed.hostname.includes(".") ? parsed : null;
  } catch {
    return null;
  }
}

/** Reads one address on its own. `kind` says who runs it, and `findings` says what looks wrong with it. */
function readAddress(parsed) {
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const findings = [];
  const flag = (severity, type, title, description) => findings.push({ severity, type, title, description });
  let kind = "unknown";

  if (GOVERNMENT_DOMAINS.some((domain) => under(hostname, domain))) kind = "government";
  else if (EDUCATION_DOMAINS.some((domain) => under(hostname, domain))) kind = "education";
  else if (KNOWN_PROVIDER_DOMAINS.some((domain) => under(hostname, domain))) kind = "provider";

  if (kind === "government") flag("positive", "GOV_DOMAIN_VERIFIED", "It’s a government address", "Only government offices in India can get an address ending in .gov.in or .nic.in.");
  if (kind === "education") flag("positive", "EDUCATION_DOMAIN_VERIFIED", "It’s a college or education body", "Addresses like this one are given only to registered colleges, universities and education bodies in India.");
  if (kind === "provider") flag("positive", "VERIFIED_CSR", "It’s a website we know", "This address belongs to a foundation or scholarship website on our list.");

  if (parsed.username || parsed.password) {
    flag("critical", "HIDDEN_ADDRESS", "The address hides where it goes", "The part before the @ sign is only for show. This link really opens " + hostname + ".");
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) {
    flag("critical", "NUMERIC_ADDRESS", "The address is only numbers", "Real scholarship websites have a name. A link made of numbers hides who runs it.");
  }
  if (kind === "unknown") {
    const foreignGovernment = /(?:^|\.)gov(?:\.[a-z]{2})?$/.test(hostname);
    if (!foreignGovernment && /(?:^|[.-])(?:gov|nic)[.-]?(?:in)?(?:[.-]|$)/.test(hostname)) {
      flag("critical", "LOOKALIKE_ADDRESS", "It copies a government address", "It has “gov” or “nic” in the name, but it doesn’t end in .gov.in or .nic.in, so it isn’t a government website.");
    }
    if (hostname.split(".").some((part) => part.startsWith("xn--"))) {
      flag("high", "LOOKALIKE_LETTERS", "It uses unusual letters", "Copycat websites swap in letters that look the same. Type the official address yourself.");
    }
    if (SUSPICIOUS_TLDS.some((tld) => hostname.endsWith(tld))) {
      flag("critical", "SUSPICIOUS_TLD", "Unusual ending (" + hostname.slice(hostname.lastIndexOf(".")) + ")", "Copycat websites often use cheap address endings like this one.");
    }
    if (FREE_HOSTS.some(({ host, path }) => under(hostname, host) && (!path || parsed.pathname.startsWith(path)))) {
      flag("high", "FREE_HOSTING_SERVICE", "It’s on a free website or form builder", "Anyone can make one of these. Government scholarships don’t take applications through Google Forms, Blogspot or free website builders.");
    }
    if (SHORTENERS.some((domain) => under(hostname, domain))) {
      flag("high", "SHORT_LINK", "It’s a shortened link", "You can’t see where it goes until you open it. Ask for the full address.");
    }
  }
  if (parsed.protocol === "http:") {
    flag(kind === "unknown" ? "high" : "notice", "INSECURE_PROTOCOL", "The connection isn’t secure", "The address starts with http, not https. Don’t type passwords or bank details there.");
  }
  return { hostname, origin: parsed.origin, kind, findings };
}

/** Reads what a message asks the student to do. */
function readMessage(text) {
  const findings = [];
  const flag = (severity, type, title, description) => findings.push({ severity, type, title, description });
  const asks = text.replace(REASSURANCE, " ");

  if (FEE_PATTERNS.some((pattern) => pattern.test(asks))) {
    flag("critical", "FEE_EXTORTION_DETECTED", "It asks for a fee", "Government scholarships are free to apply for. A request for a registration or processing fee is a strong sign of a scam.");
  }
  const known = new RegExp(String.raw`(?<![\w.-])[\w.-]{2,64}@(?:${UPI_HANDLES})(?![\w.-]*\.[a-z]|\w)`, "i");
  const other = /(?<![\w.-])[\w.-]{2,64}@[a-z][a-z0-9]{1,30}(?![\w.-]*\.[a-z]|\w)/i;
  if (known.test(asks) || (other.test(asks) && /\b(?:upi|pay|fees?|gpay|phonepe|paytm)\b|₹/i.test(asks))) {
    flag("critical", "PERSONAL_UPI_DETECTED", "It asks you to pay by UPI", "Scholarships pay money to you. They don’t ask you to send any.");
  }
  if (SECRET.test(asks) && SHARE.test(asks)) {
    flag("critical", "SECRET_REQUESTED", "It asks for an OTP, PIN or password", "Nobody needs these to pay you. Anyone who has them can take money from your account.");
  }
  if (EASY_MONEY.some((pattern) => pattern.test(asks))) {
    flag("high", "MISLEADING_GUARANTEE", "It promises money too easily", "Real scholarships check your application first, on their own website. A promise without checks, or papers sent over WhatsApp, is a common trick.");
  }
  if (/[\w.%+-]{1,64}@(?:gmail|yahoo|hotmail|outlook)\.(?:com|in|co\.in)\b/i.test(asks) && CLAIMS_GOVERNMENT.test(asks)) {
    flag("high", "UNOFFICIAL_EMAIL", "The email address doesn’t match", "Government offices write from addresses ending in gov.in or nic.in, not Gmail or Yahoo.");
  }
  return findings;
}

const words = (value) => String(value || "").toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]+/gu) || [];
// Words that appear in the name of almost every scheme say nothing about which one it is.
const COMMON = new Set("scholarship scholarships scheme schemes yojana student students fellowship award awards grant grants program programme portal post pre matric merit means national central state sector government govt ministry department india indian class classes college university education higher studies study professional courses course and for the of to in with from under apply online".split(" "));

/** The listed scheme whose name is really in the text. One shared word is not a match. */
export function schemeNamedIn(text, schemes) {
  const spoken = words(text), said = new Set(spoken), line = ` ${spoken.join(" ")} `;
  let best = null;
  for (const scheme of schemes) {
    const title = words(scheme.title);
    const telling = [...new Set(title.filter((word) => word.length > 2 && !COMMON.has(word) && !/^\d+$/.test(word)))];
    const heard = telling.filter((word) => said.has(word)).length;
    const whole = title.length >= 3 && line.includes(` ${title.join(" ")} `);
    if (!whole && (heard < 2 || heard / telling.length < 0.75)) continue;
    const score = (whole ? 100 : 0) + heard;
    if (!best || score > best.score) best = { scheme, score };
  }
  return best?.scheme ?? null;
}

const escapeRegex = (value) => value.replace(/[-[\]{}()*+?.,\\^$|#\s/]/g, "\\$&");

async function loadPublishedSchemes({ text, hosts }) {
  if (mongoose.connection.readyState !== 1) return [];
  const telling = [...new Set(words(text).filter((word) => word.length > 2 && !COMMON.has(word) && !/^\d+$/.test(word)))].slice(0, 40);
  const phrases = words(text).join(" ").length <= 300 && words(text).length >= 3 ? words(text).slice(0, 12) : [];
  const either = [
    ...telling.map((word) => ({ title: new RegExp(escapeRegex(word), "i") })),
    ...(telling.length || !phrases.length ? [] : [{ $and: phrases.slice(0, 6).map((word) => ({ title: new RegExp(escapeRegex(word), "i") })) }]),
    ...hosts.flatMap((host) => {
      const address = new RegExp(`^https?://(?:www\\.)?${escapeRegex(host.replace(/^www\./, ""))}(?:[:/?#]|$)`, "i");
      return [{ sourceUrl: address }, { applicationLink: address }];
    }),
  ];
  if (!either.length) return [];
  return Scholarship.find({ "publication.state": "published", $or: either })
    .select("title organization sourceUrl applicationLink deadline slug").limit(200).maxTimeMS(3000).lean();
}

const SCORES = { government: 98, education: 90, provider: 88, listed: 82, unknown: 55 };
const VERDICT_OF = { government: "VERIFIED_OFFICIAL", education: "VERIFIED_EDUCATION", provider: "VERIFIED_CSR", listed: "VERIFIED_CSR", unknown: "UNVERIFIED_THIRD_PARTY" };

export class TrustVerificationService {
  constructor({ loadSchemes = loadPublishedSchemes } = {}) {
    this.loadSchemes = loadSchemes;
  }

  /**
   * Checks an address, a message, or both together. The verdict follows the evidence:
   * anything asking for money or secrets is high risk, whatever official name or link comes with it.
   */
  async analyzeLinkOrText({ url = "", text = "" }) {
    const typed = String(url || "").trim();
    const message = String(text || "").trim();
    const findings = [];
    const main = parseAddress(typed);
    const inMessage = (message.match(linkPattern) || []).slice(0, MAX_LINKS).map((link) => parseAddress(link.replace(/[).,;:!?]+$/, ""))).filter(Boolean);
    const seen = new Set();
    const addresses = [main, ...inMessage].filter((parsed) => parsed && !seen.has(parsed.href) && seen.add(parsed.href)).map(readAddress);

    if (typed && !main) {
      findings.push({ severity: "notice", type: "UNREADABLE_ADDRESS", title: "We couldn’t read that address", description: "Check that you copied the whole link, for example scholarships.gov.in." });
    }

    // A pasted "address" that is really a sentence is still worth reading.
    const said = [message, typed && !main ? typed : ""].filter(Boolean).join("\n");
    if (said) findings.push(...readMessage(said));

    let schemes = [];
    try {
      schemes = await this.loadSchemes({ text: said, hosts: addresses.filter((item) => item.kind === "unknown" && !item.findings.length).map((item) => item.hostname) });
    } catch {
      // The rest of the check still stands without the catalogue.
    }

    for (const address of addresses) {
      if (address.kind !== "unknown" || address.findings.length) continue;
      const host = address.hostname.replace(/^www\./, "");
      const listed = schemes.find((scheme) => [scheme.sourceUrl, scheme.applicationLink].some((link) => parseAddress(link)?.hostname.replace(/^www\./, "") === host));
      if (!listed) continue;
      address.kind = "listed";
      address.scheme = listed;
      address.findings.push({ severity: "positive", type: "LISTED_SOURCE", title: "Udaan lists a scholarship from this website", description: listed.title + "." });
    }

    const reported = new Set(findings.map((finding) => finding.type));
    for (const finding of addresses.flatMap((address) => address.findings)) {
      if (reported.has(finding.type)) continue;
      reported.add(finding.type);
      findings.push(finding);
    }

    const freeHost = findings.find((finding) => finding.type === "FREE_HOSTING_SERVICE");
    if (freeHost && CLAIMS_GOVERNMENT.test(`${said} ${addresses.map((item) => item.hostname.replace(/[.-]/g, " ")).join(" ")}`)) {
      freeHost.severity = "critical";
      freeHost.title = "It says it’s from the government, but it’s a free website";
    }

    const count = (severity) => findings.filter((finding) => finding.severity === severity).length;
    const critical = count("critical"), high = count("high");
    const risky = critical > 0 || high > 1;

    const named = schemeNamedIn(said, schemes) || addresses.find((address) => address.scheme)?.scheme || null;
    if (named && schemeNamedIn(said, [named])) {
      findings.push({
        severity: risky || high ? "notice" : "positive",
        type: "DB_RECORD_MATCH",
        title: "Udaan lists a scholarship with this name",
        description: named.title + ". That doesn’t prove who sent this. Apply only through its official website.",
      });
    }

    // The address the student asked about decides who it is from. In a message, one unknown link is enough to doubt it.
    const kinds = main ? [addresses[0].kind] : addresses.map((address) => address.kind);
    const kind = kinds.length ? kinds.reduce((weakest, item) => (SCORES[item] < SCORES[weakest] ? item : weakest)) : "unknown";
    let score, verdict;
    if (risky) {
      verdict = "HIGH_RISK_SUSPICIOUS";
      score = Math.max(5, 35 - 12 * (critical + high - 1));
    } else if (high) {
      verdict = "UNVERIFIED_THIRD_PARTY";
      score = 42;
    } else {
      verdict = VERDICT_OF[kind];
      score = SCORES[kind] - (count("notice") && kind !== "unknown" ? 8 : 0);
    }

    const official = addresses.find((address) => address.kind === "government");
    const matchedOfficial = official ? OFFICIAL_REGISTRY.find((entry) => under(official.hostname, entry.domain)) || {
      name: "Official Government Portal",
      authority: "State / Central Government of India",
      domain: official.hostname,
      url: official.origin,
      type: "Official Government",
    } : null;

    const order = { critical: 0, high: 1, notice: 2, positive: 3 };
    return {
      input: typed || message,
      domain: main?.hostname ?? addresses[0]?.hostname ?? null,
      score,
      verdict,
      matchedOfficial,
      crossReferencedScheme: named ? {
        id: named._id,
        slug: named.slug,
        title: named.title,
        organization: named.organization,
        officialPortal: named.applicationLink || named.sourceUrl,
        deadline: named.deadline,
      } : null,
      findings: findings.sort((a, b) => order[a.severity] - order[b.severity]),
      analyzedAt: new Date().toISOString(),
    };
  }

  getOfficialDirectory() {
    return OFFICIAL_REGISTRY;
  }
}

export const trustVerificationService = new TrustVerificationService();
