import mongoose from "mongoose";
import Scholarship from "../models/Scholarship.js";

const OFFICIAL_GOV_DOMAINS = [
  "gov.in",
  "nic.in",
  "ac.in",
  "edu.in",
  "ugc.ac.in",
  "aicte-india.org",
  "dst.gov.in",
  "dbtindia.gov.in",
  "mhrd.gov.in",
  "scholarships.gov.in",
];

const VERIFIED_CSR_DOMAINS = [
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
  ".xyz",
  ".top",
  ".online",
  ".site",
  ".club",
  ".buzz",
  ".work",
  ".space",
  ".click",
  ".link",
  ".tk",
  ".ml",
  ".ga",
  ".cf",
  ".gq",
];

const FREE_HOSTING_PATTERNS = [
  "blogspot.com",
  "wordpress.com",
  "wixsite.com",
  "weebly.com",
  "sites.google.com",
  "forms.gle",
  "docs.google.com/forms",
];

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

export class TrustVerificationService {
  async analyzeLinkOrText({ url = "", text = "" }) {
    const rawInput = (url || text || "").trim();
    const findings = [];
    let score = 70;
    let verdict = "UNVERIFIED_THIRD_PARTY";
    let matchedOfficial = null;
    let crossReferencedScheme = null;

    let parsedUrl = null;
    try {
      if (url) {
        let testUrl = url;
        if (!testUrl.startsWith("http://") && !testUrl.startsWith("https://")) {
          testUrl = "https://" + testUrl;
        }
        parsedUrl = new URL(testUrl);
      }
    } catch {
    }

    if (parsedUrl) {
      const hostname = parsedUrl.hostname.toLowerCase();
      const isHttps = parsedUrl.protocol === "https:";

      if (!isHttps) {
        score -= 20;
        findings.push({
          severity: "high",
          type: "INSECURE_PROTOCOL",
          title: "The connection isn’t secure",
          description: "The address starts with http, not https. Don’t type passwords or bank details there.",
        });
      }

      const isGov = OFFICIAL_GOV_DOMAINS.some(
        (gov) => hostname === gov || hostname.endsWith("." + gov)
      );

      const isCsr = VERIFIED_CSR_DOMAINS.some(
        (csr) => hostname === csr || hostname.endsWith("." + csr)
      );

      const isSuspiciousTld = SUSPICIOUS_TLDS.some((tld) => hostname.endsWith(tld));

      const isFreeHost = FREE_HOSTING_PATTERNS.some((fh) => hostname.includes(fh));

      if (isGov) {
        score = 98;
        verdict = "VERIFIED_OFFICIAL";
        findings.push({
          severity: "positive",
          type: "GOV_DOMAIN_VERIFIED",
          title: "It’s a government address",
          description: "Only government offices in India can get an address ending in .gov.in or .nic.in.",
        });

        matchedOfficial = OFFICIAL_REGISTRY.find((reg) => hostname.includes(reg.domain)) || {
          name: "Official Government Portal",
          authority: "State / Central Government of India",
          domain: hostname,
          url: parsedUrl.origin,
          type: "Official Government",
        };
      } else if (isCsr) {
        score = 88;
        verdict = "VERIFIED_CSR";
        findings.push({
          severity: "positive",
          type: "VERIFIED_CSR",
          title: "It’s a known foundation",
          description: "This address belongs to a foundation on our list.",
        });
      } else if (isSuspiciousTld) {
        score -= 40;
        findings.push({
          severity: "critical",
          type: "SUSPICIOUS_TLD",
          title: "Unusual ending (" + hostname.slice(hostname.lastIndexOf(".")) + ")",
          description: "Copycat websites often use cheap address endings like this one.",
        });
      }

      if (isFreeHost) {
        score -= 35;
        findings.push({
          severity: "critical",
          type: "FREE_HOSTING_SERVICE",
          title: "It’s on a free website or form builder",
          description: "Government scholarships don’t take applications through Google Forms, Blogspot or free website builders.",
        });
      }
    }

    const combinedContent = (rawInput + " " + (parsedUrl ? parsedUrl.pathname + parsedUrl.search : "")).toLowerCase();

    const feePatterns = [
      /registration fee/i,
      /application fee/i,
      /processing charge/i,
      /processing fee/i,
      /pay ₹[0-9]+/i,
      /fee of ₹[0-9]+/i,
      /deposit ₹[0-9]+/i,
      /pay rs.?s*[0-9]+/i,
      /refundable charge/i,
    ];

    const hasFee = feePatterns.some((pattern) => pattern.test(combinedContent));
    if (hasFee) {
      score -= 50;
      findings.push({
        severity: "critical",
        type: "FEE_EXTORTION_DETECTED",
        title: "It asks for a fee",
        description: "Government scholarships are free to apply for. A request for a registration or processing fee is a strong sign of a scam.",
      });
    }

    const upiRegex = /[a-zA-Z0-9._-]+@(upi|okaxis|okhdfcbank|oksbi|paytm|ybl|axl|ibl)/i;
    if (upiRegex.test(combinedContent)) {
      score -= 45;
      findings.push({
        severity: "critical",
        type: "PERSONAL_UPI_DETECTED",
        title: "It asks you to pay by UPI",
        description: "Scholarships pay money to you. They don’t ask you to send any.",
      });
    }

    const fakePromises = [
      "100% selection guaranteed",
      "direct bank transfer without exam",
      "send aadhaar on whatsapp",
      "send documents on whatsapp",
      "instant scholarship approval",
    ];

    const hasFakePromise = fakePromises.some((fp) => combinedContent.includes(fp));
    if (hasFakePromise) {
      score -= 30;
      findings.push({
        severity: "high",
        type: "MISLEADING_GUARANTEE",
        title: "It promises money too easily",
        description: "Real scholarships check your application first. A promise of money without checks is a common trick.",
      });
    }

    const unofficialEmail = combinedContent.match(/[a-zA-Z0-9._%+-]+@(gmail|yahoo|hotmail|outlook).com/i);
    if (unofficialEmail && combinedContent.includes("ministry")) {
      score -= 25;
      findings.push({
        severity: "high",
        type: "UNOFFICIAL_EMAIL",
        title: "The email address doesn’t match",
        description: "Government offices write from addresses ending in gov.in or nic.in, not Gmail or Yahoo.",
      });
    }

    try {
      const cleaned = rawInput
        .replace(/https?:\/\/[^\s]+/gi, "")
        .replace(/[^a-zA-Z0-9\s]/g, " ")
        .trim();
      const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 4);

      if (tokens.length > 0) {
        const primaryToken = tokens.sort((a, b) => b.length - a.length)[0];
        const safeToken = primaryToken.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
        const tokenRegex = new RegExp(`\\b${safeToken}`, "i");

        const query = {
          $or: [
            { title: tokenRegex },
            { organization: tokenRegex },
          ],
        };
        if (mongoose.connection.readyState === 1) {
          const dbMatch = await Scholarship.findOne(query).select(
            "title organization sourceSite sourceUrl amount deadline"
          ).lean();

          if (dbMatch) {
            crossReferencedScheme = {
              id: dbMatch._id,
              title: dbMatch.title,
              organization: dbMatch.organization,
              officialPortal: dbMatch.sourceUrl,
              deadline: dbMatch.deadline,
            };
            findings.push({
              severity: "positive",
              type: "DB_RECORD_MATCH",
              title: "It’s listed on Udaan",
              description: "It matches a scholarship we list: " + dbMatch.title + ".",
            });
            score = Math.max(score, 85);
          }
        }
      }
    } catch {
    }

    score = Math.max(5, Math.min(100, score));

    if (score >= 90) {
      verdict = "VERIFIED_OFFICIAL";
    } else if (score >= 80) {
      verdict = "VERIFIED_CSR";
    } else if (score >= 50) {
      verdict = "UNVERIFIED_THIRD_PARTY";
    } else {
      verdict = "HIGH_RISK_SUSPICIOUS";
    }

    return {
      input: rawInput,
      domain: parsedUrl ? parsedUrl.hostname : null,
      score,
      verdict,
      matchedOfficial,
      crossReferencedScheme,
      findings,
      zeroFeeGuaranteed: true,
      analyzedAt: new Date().toISOString(),
    };
  }

  getOfficialDirectory() {
    return OFFICIAL_REGISTRY;
  }
}

export const trustVerificationService = new TrustVerificationService();
