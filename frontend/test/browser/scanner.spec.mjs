import { test, expect } from "@playwright/test";
import { schemas } from "../../src/scanner/extract.js";
import { readFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";

const manualEntry = (page) => page.getByRole("button", { name: "No file? Type the details yourself", exact: true });
const checkPaper = (page) => page.getByRole("button", { name: "Check this paper", exact: true }).click();
const startAgain = (page) => page.getByRole("button", { name: "Start again", exact: true }).click();
const paperType = (page, type) => page.getByRole("radio", { name: new RegExp(`^${schemas[type].label}`) });
const formName = (page) => page.getByLabel("Name you’ll write on your form", { exact: true });
const keptNames = (page) => page.getByRole("region", { name: "Names we’re comparing", exact: true });
const finding = (page, name) => page.getByRole("heading", { name, exact: true });

async function chooseDocumentType(page, type) {
  await paperType(page, type).check();
  await expect(page).toHaveURL(new RegExp(`type=${type}`));
}

async function open(page) {
  await page.addInitScript(() => {
    window.__activeWorkers = 0;
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(...args) {
        super(...args);
        this.stopped = false;
        window.__activeWorkers++;
      }
      terminate() {
        if (!this.stopped) {
          this.stopped = true;
          window.__activeWorkers--;
        }
        super.terminate();
      }
    };
  });
  await page.route("**/api/scholarships?*", (route) =>
    route.fulfill({
      json: {
        data: [
          {
            _id: "synthetic",
            title: "Synthetic Scholarship",
            officialLinks: { guidelinesUrl: "https://example.gov.in/test" },
          },
        ],
      },
    }),
  );
  await page.goto("/scanner");
}
function pdf(text, pages = 1) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (let i = 0; i < pages; i++) {
    const stream = `BT /F1 16 Tf 40 740 Td ${text
      .split("\n")
      .map(
        (s, j) => `${j ? "0 -28 Td " : ""}(${s.replace(/[()\\]/g, "\\$&")}) Tj`,
      )
      .join("\n")} ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    );
  }
  return assemblePdf(objects);
}
function assemblePdf(objects) {
  let out = "%PDF-1.4\n",
    offsets = [0];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const start = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((n) => `${String(n).padStart(10, "0")} 00000 n \n`)
    .join(
      "",
    )}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(out);
}

test("Hindi and mixed-language image OCR fills Hindi fields and exposes all text privately", async ({ page }, testInfo) => {
  const requests = [], errors = [];
  page.on("request", request => requests.push({ url: request.url(), method: request.method(), body: request.postData() }));
  page.on("pageerror", error => errors.push(error.message));
  await open(page);
  await expect(page.getByLabel("Language on the paper", { exact: true })).toHaveValue("mixed");
  const buffer = await readFile(new URL("../fixtures/hindi-english-income.png", import.meta.url));
  for (const language of ["mixed", "hin"]) {
    await page.getByText("Reading options", { exact: true }).click();
    await page.getByLabel("Language on the paper", { exact: true }).selectOption(language);
    await page.locator("#certificate").setInputFiles({ name: "synthetic-hindi.png", mimeType: "image/png", buffer });
    await expect(page.getByLabel("Name on this paper", { exact: true })).toHaveValue("अनिल कुमार", { timeout: 90000 });
    await expect(page.getByLabel("Date of issue", { exact: true })).toHaveValue("14/01/2025");
    await expect(page.getByLabel("Family income a year (₹)", { exact: true })).toHaveValue("250000");
    await expect(page.getByLabel("Which year the income is for", { exact: true })).toHaveValue("2025-2026");
    await page.getByText("All the text we read", { exact: true }).click();
    await expect(page.locator(".scan-text pre")).toContainText("अनिल कुमार");
    await expect(page.locator(".scan-text pre")).toContainText("रमेश कुमार");
    await page.getByLabel("Name on this paper", { exact: true }).fill("अनिल कुमार शर्मा");
    await expect(page.locator(".scan-text pre")).not.toContainText("शर्मा");
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    if (language === "mixed") await page.locator(".scan-card").screenshot({ path: testInfo.outputPath("hindi-review.png") });
    await expect.poll(() => page.evaluate(() => window.__activeWorkers)).toBe(0);
    await startAgain(page);
    await expect(page.locator(".scan-text")).toHaveCount(0);
  }
  expect(requests.every(request => request.method === "GET" && !request.body && new URL(request.url).hostname === "localhost")).toBe(true);
  expect(requests.some(request => request.url.endsWith("hin.traineddata.gz"))).toBe(true);
  expect(await page.evaluate(async () => ({ local: localStorage.length, session: sessionStorage.length, databases: (await indexedDB.databases()).length }))).toEqual({ local: 0, session: 0, databases: 0 });
  expect(errors).toEqual([]);
});

test("PDF page-image reading recovers Hindi hidden by an incomplete English text layer", async ({ page }) => {
  await open(page);
  const buffer = await readFile(new URL("../fixtures/hindi-english-income.png", import.meta.url));
  const pixels = await page.evaluate(async base64 => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const rgb = new Uint8Array(canvas.width * canvas.height * 3);
    for (let source = 0, target = 0; source < rgba.length; source += 4) {
      rgb[target++] = rgba[source];
      rgb[target++] = rgba[source + 1];
      rgb[target++] = rgba[source + 2];
    }
    let binary = "";
    for (let offset = 0; offset < rgb.length; offset += 0x8000)
      binary += String.fromCharCode(...rgb.subarray(offset, offset + 0x8000));
    return { width: canvas.width, height: canvas.height, data: btoa(binary) };
  }, buffer.toString("base64"));
  const hex = deflateSync(Buffer.from(pixels.data, "base64")).toString("hex") + ">";
  const commands = "q 560 0 0 367.5 26 300 cm /Im0 Do Q BT /F1 8 Tf 20 20 Td (This incomplete text layer contains only a long scanner watermark and no certificate details.) Tj ET";
  const hybrid = assemblePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 5 0 R >> /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width ${pixels.width} /Height ${pixels.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate false /Filter [/ASCIIHexDecode /FlateDecode] /Length ${hex.length} >>\nstream\n${hex}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]);
  await page.locator("#certificate").setInputFiles({ name: "synthetic-hybrid.pdf", mimeType: "application/pdf", buffer: hybrid });
  await expect(page.getByLabel("Name on this paper", { exact: true })).toHaveValue("");
  await page.getByText("All the text we read", { exact: true }).click();
  await expect(page.locator(".scan-text pre")).toContainText("incomplete text layer");
  await startAgain(page);
  await page.getByText("Reading options", { exact: true }).click();
  await page.getByRole("checkbox", { name: /^Read the PDF as a picture/ }).check();
  await page.locator("#certificate").setInputFiles({ name: "synthetic-hybrid.pdf", mimeType: "application/pdf", buffer: hybrid });
  await expect(page.getByLabel("Name on this paper", { exact: true })).toHaveValue("अनिल कुमार", { timeout: 90000 });
  await expect(page.getByLabel("Family income a year (₹)", { exact: true }), await page.locator(".scan-text pre").textContent()).toHaveValue("250000");
  await expect.poll(() => page.evaluate(() => window.__activeWorkers)).toBe(0);
});
test("manual review, edit, evidence and reset at mobile width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await manualEntry(page).click();
  await page
    .getByLabel("Family income a year (₹)", { exact: true })
    .fill("250000");
  await page.getByLabel("Date of issue", { exact: true }).fill("2030-01-01");
  await checkPaper(page);
  await expect(page.getByText(/Only the scholarship office can accept a paper\.$/)).toBeVisible();
  await expect(finding(page, "The date of issue is in the future")).toBeVisible();
  await page.screenshot({
    path: "test-results/scanner-mobile.png",
    fullPage: true,
  });
  await startAgain(page);
  await expect(
    manualEntry(page),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await chooseDocumentType(page, "bonafide");
  await manualEntry(page).click();
  await page
    .getByLabel("School or college", { exact: true })
    .fill("Synthetic College");
  await checkPaper(page);
  await expect(finding(page, "4 details are not filled in")).toBeVisible();
  await expect(page.getByText("Name on this paper, Academic year, Semester or year of study, Date of issue", { exact: true })).toBeVisible();
});
test("searchable PDF uses native text; corrections retain evidence; privacy", async ({
  page,
}) => {
  const requests = [],
    errors = [];
  page.on("request", (r) =>
    requests.push({ url: r.url(), method: r.method(), body: r.postData() }),
  );
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  await page.locator("#certificate").setInputFiles({
    name: "synthetic.pdf",
    mimeType: "application/pdf",
    buffer: pdf(
      "INCOME CERTIFICATE\nDate of Issue: 14/01/2025\nAnnual family income: Rs. 2,50,000/-\nFinancial year: 2025-26\nTehsildar",
    ),
  });
  await expect(
    page.getByLabel("Family income a year (₹)", { exact: true }),
  ).toHaveValue("250000");
  await expect(page.getByLabel("Date of issue", { exact: true })).toHaveValue("14/01/2025");
  await page
    .getByLabel("Family income a year (₹)", { exact: true })
    .fill("200000");
  await page
    .locator(".scan-field")
    .filter({
      has: page.getByLabel("Family income a year (₹)", { exact: true }),
    })
    .locator("summary")
    .click();
  await expect(
    page.getByText("Annual family income: Rs. 2,50,000/-", {exact:true}),
  ).toBeVisible();
  expect(requests.every((r) => r.method === "GET" && !r.body)).toBeTruthy();
  expect(
	requests.filter((r) => new URL(r.url).hostname !== "localhost"),
  ).toEqual([]);
  expect(requests.some((r) => r.url.includes("traineddata"))).toBeFalsy();
  expect(
    await page.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      db: (await indexedDB.databases()).length,
    })),
  ).toEqual({ local: 0, session: 0, db: 0 });
  expect(errors).toEqual([]);
  await expect.poll(() => page.evaluate(() => window.__activeWorkers)).toBe(0);
});
test("real local English image OCR and asset isolation", async ({ page }) => {
  const urls = [];
  page.on("request", (r) => urls.push(r.url()));
  await open(page);
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1400;
    canvas.height = 750;
    const c = canvas.getContext("2d");
    c.fillStyle = "white";
    c.fillRect(0, 0, 1400, 750);
    c.fillStyle = "black";
    c.font = "36px Arial";
    [
      "INCOME CERTIFICATE",
      "Applicant name: Anil Kumar",
      "Date of Issue: 14/01/2025",
      "Annual family income: Rs. 250000",
      "Financial year: 2025-26",
      "Tehsildar",
    ].forEach((s, i) => c.fillText(s, 70, 90 + i * 100));
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.locator("#certificate").setInputFiles({
    name: "synthetic.png",
    mimeType: "image/png",
    buffer: Buffer.from(data, "base64"),
  });
  await expect(
    page.getByLabel("Family income a year (₹)", { exact: true }),
  ).toHaveValue("250000", { timeout: 100000 });
  await expect(page.getByLabel("Date of issue", { exact: true }), await page.locator(".scan-text pre").textContent()).toHaveValue("14/01/2025");
  expect(
    urls.filter((url) => new URL(url).hostname !== "localhost"),
  ).toEqual([]);
  await expect(page.getByLabel("Name on this paper", { exact: true })).toHaveValue("Anil Kumar");
  expect(
    await page.evaluate(async () => (await indexedDB.databases()).length),
  ).toBe(0);
  await expect.poll(() => page.evaluate(() => window.__activeWorkers)).toBe(0);
});

test("private auditor compares successive real PDFs without uploading or persisting names", async ({ page }, testInfo) => {
  const requests = [], errors = [];
  page.on("request", request => requests.push({ url: request.url(), method: request.method(), body: request.postData() }));
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.setSystemTime(new Date("2026-10-22T10:00:00Z"));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  await expect(keptNames(page)).toHaveCount(0);
  await chooseDocumentType(page, "identity");
  await page.locator("#certificate").setInputFiles({ name: "private-id-sentinel.pdf", mimeType: "application/pdf", buffer: pdf("AADHAAR\nApplicant name: A. Kumar Sharma\nThis synthetic document contains no real identity information.") });
  await expect(page.getByLabel("Name on this paper", { exact: true })).toHaveValue("A. Kumar Sharma");
  await checkPaper(page);
  await formName(page).fill("Anil Kumar Sharma");
  await expect(finding(page, "One uses an initial")).toBeVisible();
  await page.getByRole("button", { name: "Check another paper", exact: true }).click();
  await expect(keptNames(page).getByRole("listitem")).toHaveText(["Your formAnil Kumar Sharma", "ID, marksheet or bank paperA. Kumar Sharma"]);
  await chooseDocumentType(page, "income");
  await page.locator("#certificate").setInputFiles({ name: "private-income-sentinel.pdf", mimeType: "application/pdf", buffer: pdf("INCOME CERTIFICATE\nName: Anil Sharma\nIssue date: 31/03/2025\nAnnual family income: Rs. 180000\nFinancial year: 2024-25\nTehsildar") });
  await expect(page.getByLabel("Name on this paper", { exact: true })).toHaveValue("Anil Sharma");
  await checkPaper(page);
  await expect(finding(page, "Issued before this financial year")).toBeVisible();
  await expect(finding(page, "A middle name is missing")).toBeVisible();
  await expect(page.locator(".scan-compare > li").filter({ hasText: "ID, marksheet or bank paper" })).toContainText("A. Kumar Sharma");
  await page.getByRole("button", { name: "Change details", exact: true }).click();
  await page.getByLabel("Name on this paper", { exact: true }).fill("Vikram Mehta");
  await checkPaper(page);
  await expect(finding(page, "These names don’t match")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Save these notes", exact: true })).toBeEnabled();
  await page.locator(".scan-result").screenshot({ path: testInfo.outputPath("scanner-auditor-desktop.png"), animations: "disabled" });
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.locator(".scan-result").screenshot({ path: testInfo.outputPath("scanner-auditor-mobile.png"), animations: "disabled" });
  expect(requests.every(request => request.method === "GET" && !request.body)).toBe(true);
  expect(JSON.stringify(requests)).not.toMatch(/private-id-sentinel|private-income-sentinel|Anil%20|Vikram%20|Anil Kumar|Vikram Mehta/);
  expect(await page.evaluate(async () => ({ local: localStorage.length, session: sessionStorage.length, db: (await indexedDB.databases()).length }))).toEqual({ local: 0, session: 0, db: 0 });
  expect(JSON.stringify(await page.evaluate(() => history.state))).not.toMatch(/Anil|Vikram|180000/);
  await startAgain(page);
  await expect(manualEntry(page)).toBeVisible();
  await expect(keptNames(page)).toHaveCount(0);
  await manualEntry(page).click();
  await expect(page.getByLabel("Name on this paper", { exact: true })).toHaveValue("");
  expect(errors).toEqual([]);
});

test("name check offers explicit local reuse, accessible disclosures and responsive comparisons", async ({ page }, testInfo) => {
  const requests = [];
  page.on("request", request => requests.push({ url: request.url(), method: request.method(), body: request.postData() }));
  await page.clock.setSystemTime(new Date("2026-10-22T10:00:00Z"));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const choice = page.locator(".scan-types label").first();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(choice).not.toHaveCSS("transition-property", "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(choice).toHaveCSS("transition-property", "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await manualEntry(page).click();
  await expect(page.locator("#review-title")).toBeFocused();
  await page.getByLabel("Name on this paper", { exact: true }).fill("Anil Sharma");
  await page.getByLabel("Date of issue", { exact: true }).fill("2025-03-31");
  await checkPaper(page);
  await expect(page.locator("#results-title")).toBeFocused();
  await expect(page.locator(".scan-list > li").filter({ has: finding(page, "Issued before this financial year") })).toContainText("That does not mean it has expired.");
  const reference = formName(page), marks = page.locator(".scan-compare mark");
  const use = page.getByRole("button", { name: "Use “Anil Sharma”", exact: true });
  await expect(reference).toHaveValue("");
  await expect(use).toBeVisible();
  await reference.fill("Anil Kumar Sharma");
  await expect(finding(page, "A middle name is missing")).toBeVisible();
  await expect(marks).toHaveText(["Kumar"]);
  await expect(page.locator(".scan-compare > li > div p")).toHaveText(["Anil Sharma", "Anil Kumar Sharma"]);
  const names = page.locator(".scan-names");
  await names.screenshot({ path: testInfo.outputPath("name-check-desktop.png"), animations: "disabled" });
  await use.click();
  await expect(reference).toHaveValue("Anil Sharma");
  await expect(use).toHaveCount(0);
  await expect(finding(page, "Same spelling")).toBeVisible();
  await expect(marks).toHaveCount(0);
  const everything = page.locator("details").filter({ has: page.locator("summary", { hasText: "Everything on this paper" }) });
  await everything.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(everything).toHaveJSProperty("open", true);
  await expect(everything).toContainText("Anil Sharma");
  await page.keyboard.press("Space");
  await expect(everything).toHaveJSProperty("open", false);
  await page.setViewportSize({ width: 390, height: 1000 });
  await reference.fill("Anil Kumar Sharma");
  await names.screenshot({ path: testInfo.outputPath("name-check-mobile.png"), animations: "disabled" });
  await reference.fill("Anil".repeat(48));
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect(requests.every(request => request.method === "GET" && !request.body)).toBe(true);
  expect(JSON.stringify(requests)).not.toMatch(/Anil|Sharma/);
  expect(await page.evaluate(async () => ({ local: localStorage.length, session: sessionStorage.length, db: (await indexedDB.databases()).length }))).toEqual({ local: 0, session: 0, db: 0 });
  await page.getByRole("button", { name: "Check another paper", exact: true }).click();
  await expect(keptNames(page).getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Forget Anil Sharma from Income certificate", exact: true }).click();
  await expect(keptNames(page).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Forget all names", exact: true }).click();
  await expect(keptNames(page)).toHaveCount(0);
});

test("comparison names survive an explicit next-document action and clear on reload and leaving", async ({ page }) => {
  await open(page);
  await chooseDocumentType(page, "identity");
  await manualEntry(page).click();
  await page.getByLabel("Name on this paper", { exact: true }).fill("Puja Sharma");
  await checkPaper(page);
  await formName(page).fill("Pooja Sharma");
  await expect(finding(page, "The spelling is slightly different")).toBeVisible();
  await page.getByRole("button", { name: "Check another paper", exact: true }).click();
  await expect(keptNames(page).getByRole("listitem")).toHaveText(["Your formPooja Sharma", "ID, marksheet or bank paperPuja Sharma"]);
  await page.reload();
  await expect(manualEntry(page)).toBeVisible();
  await expect(keptNames(page)).toHaveCount(0);
  await manualEntry(page).click();
  await page.getByLabel("Name on this paper", { exact: true }).fill("Private Holder");
  await checkPaper(page);
  await expect(formName(page)).toHaveValue("");
  await formName(page).fill("Private Declaration");
  await page.locator('a[href="/scholarships"]').first().click();
  await page.waitForURL("**/scholarships");
  await expect(page.locator(".scan")).toHaveCount(0);
  await page.goBack();
  await expect(manualEntry(page)).toBeVisible();
  await expect(keptNames(page)).toHaveCount(0);
  await manualEntry(page).click();
  await page.getByLabel("Name on this paper", { exact: true }).fill("Someone Else");
  await checkPaper(page);
  await expect(formName(page)).toHaveValue("");
  await expect(page.locator(".scan-compare")).toHaveCount(0);
});

test("FY and format observations share India's calendar at the April boundary", async ({ page }) => {
  await page.clock.setSystemTime(new Date("2026-03-31T18:30:00Z"));
  await open(page);
  await manualEntry(page).click();
  await page.getByLabel("Date of issue", { exact: true }).fill("2026-04-01");
  await checkPaper(page);
  await expect(finding(page, "Issued this financial year")).toBeVisible();
  await expect(finding(page, "The date of issue is in the future")).toHaveCount(0);
});
test("corrupt/unsupported/over-page-limit files and cancellation never leave stale results", async ({
  page,
}) => {
  await open(page);
  await page.locator("#certificate").setInputFiles({
    name: "synthetic.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("not a pdf"),
  });
  await expect(page.getByRole("alert")).toContainText("can’t be opened");
  await page.locator("#certificate").setInputFiles({
    name: "synthetic.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7 broken"),
  });
  await expect(page.getByRole("alert")).toContainText("couldn’t read this file");
  await page.locator("#certificate").setInputFiles({
    name: "synthetic.pdf",
    mimeType: "application/pdf",
    buffer: pdf("Synthetic test", 6),
  });
  await expect(page.getByRole("alert")).toContainText("at most 5");
  await page.route("**/scanner-assets/worker.min.js", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 800;
    c.height = 800;
    return c.toDataURL().split(",")[1];
  });
  await page.locator("#certificate").setInputFiles({
    name: "synthetic.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await expect.poll(() => page.evaluate(() => window.__activeWorkers)).toBe(1);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__activeWorkers)).toBe(0);
  await manualEntry(page).click();
  await page.getByLabel("Date of issue", { exact: true }).fill("2025-01-14");
  await expect(page.getByLabel("Date of issue", { exact: true })).toHaveValue("2025-01-14");
  await startAgain(page);
  await chooseDocumentType(page, "bonafide");
  await manualEntry(page).click();
  await expect(page.getByLabel("School or college", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Date of issue", { exact: true })).toHaveValue("");
});

test("an immediate upload after a type change belongs to the new workflow", async ({ page }) => {
  await open(page);
  await paperType(page, "bonafide").check();
  await page.locator("#certificate").setInputFiles({
    name: "immediate-bonafide.pdf", mimeType: "application/pdf",
    buffer: pdf("BONAFIDE CERTIFICATE\nInstitution: Synthetic Engineering College\nAcademic session: 2025-26\nSemester: 3\nPrincipal"),
  });
  await expect(page.getByLabel("School or college", { exact: true })).toHaveValue("Synthetic Engineering College");
  await startAgain(page);
  await paperType(page, "income").check();
  await page.locator("#certificate").setInputFiles({
    name: "immediate-income.pdf", mimeType: "application/pdf",
    buffer: pdf("INCOME CERTIFICATE\nAnnual family income: Rs. 180000\nDate of Issue: 14/01/2025\nFinancial year: 2024-25\nTehsildar"),
  });
  await expect(page.getByLabel("Family income a year (₹)", { exact: true })).toHaveValue("180000");
  await expect(page.getByLabel("School or college", { exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__activeWorkers)).toBe(0);
});

test("scanned PDF and JPEG bonafide use real OCR; failed OCR cleans up", async ({
  page,
}) => {
  await open(page);
  await chooseDocumentType(page, "bonafide");
  const jpeg = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 1400;
      c.height = 1000;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = "black";
      ctx.font = "36px Arial";
      [
        "BONAFIDE CERTIFICATE",
        "Institution: Synthetic Engineering College",
        "Academic session: 2025-26",
        "Semester: 3",
        "Date of Issue: 14/01/2025",
        "Principal",
      ].forEach((s, i) => ctx.fillText(s, 60, 90 + i * 110));
      return c.toDataURL("image/jpeg", 0.95).split(",")[1];
    }),
    "base64",
  );
  const hex = jpeg.toString("hex") + ">";
  const commands = "q 560 0 0 400 26 300 cm /Im0 Do Q";
  const scanned = assemblePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width 1400 /Height 1000 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length ${hex.length} >>\nstream\n${hex}\nendstream`,
  ]);
  for (const file of [
    { name: "synthetic.pdf", mimeType: "application/pdf", buffer: scanned },
    { name: "synthetic.jpg", mimeType: "image/jpeg", buffer: jpeg },
  ]) {
    await test.step(`Real OCR: ${file.mimeType}`, async () => {
      await page.locator("#certificate").setInputFiles(file);
      await expect(page.locator("#review-title, .scan-error").first()).toBeVisible({ timeout: 90000 });
      await expect(page.locator(".scan-error"), `${file.mimeType} should reach review without a scan error`).toHaveCount(0);
      await expect(page.getByLabel("School or college", { exact: true })).toHaveValue("Synthetic Engineering College");
      await expect(page.getByLabel("Academic year", { exact: true })).toHaveValue("2025-2026");
      await expect.poll(() => page.evaluate(() => window.__activeWorkers)).toBe(0);
      await startAgain(page);
      await expect(manualEntry(page)).toBeVisible();
    });
  }
  await page.route("**/scanner-assets/eng.traineddata.gz", (route) =>
    route.abort(),
  );
  await page
    .locator("#certificate")
    .setInputFiles({
      name: "synthetic.jpg",
      mimeType: "image/jpeg",
      buffer: jpeg,
    });
  await expect(page.getByRole("alert")).toContainText("couldn’t read this file", {
    timeout: 15000,
  });
  await expect.poll(() => page.evaluate(() => window.__activeWorkers)).toBe(0);
});

test("drag-and-drop, oversized dimensions and empty text provide safe review", async ({
  page,
}) => {
  await open(page);
  await page.screenshot({
    path: "test-results/scanner-desktop.png",
    fullPage: true,
  });
  const syntheticPdf = [
    ...pdf(
      "BONAFIDE CERTIFICATE\nInstitution: Sample College\nAcademic session: 2025-26\nSemester: 2\nPrincipal",
    ),
  ];
  await chooseDocumentType(page, "bonafide");
  const transfer = await page.evaluateHandle((bytes) => {
    const dt = new DataTransfer();
    dt.items.add(
      new File([new Uint8Array(bytes)], "synthetic.pdf", {
        type: "application/pdf",
      }),
    );
    return dt;
  }, syntheticPdf);
  await page
    .locator(".scan-drop")
    .dispatchEvent("drop", { dataTransfer: transfer });
  await expect(
    page.getByLabel("School or college", { exact: true }),
  ).toHaveValue("Sample College");
  await transfer.dispose();
  await startAgain(page);
  const huge = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(huge);
  huge.writeUInt32BE(100000, 16);
  huge.writeUInt32BE(100000, 20);
  await page
    .locator("#certificate")
    .setInputFiles({
      name: "synthetic.png",
      mimeType: "image/png",
      buffer: huge,
    });
  await expect(page.getByRole("alert")).toContainText("too large");
  await page
    .locator("#certificate")
    .setInputFiles({
      name: "synthetic.pdf",
      mimeType: "application/pdf",
      buffer: pdf(""),
    });
  await expect(page.getByRole("alert")).toContainText("couldn’t find any readable text", {
    timeout: 90000,
  });
  await expect(
    page.getByLabel("School or college", { exact: true }),
  ).toHaveValue("");
});

test("shadowed tinted certificate image OCR enhances readability and renders page preview", async ({ page }, testInfo) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page);
  const shadowedPng = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1400;
    canvas.height = 850;
    const ctx = canvas.getContext("2d");
    const bg = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    bg.addColorStop(0, "#b8ae8e");
    bg.addColorStop(0.45, "#dfd7b8");
    bg.addColorStop(1, "#f7f2dc");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#2b362e";
    ctx.font = "36px Arial";
    [
      "INCOME CERTIFICATE",
      "Applicant Name:  Anil Kumar",
      "Date of Issue:  14/01/2025",
      "Annual family income:  Rs. 2,50,000/-",
      "Financial year:  2025-26",
      "Tehsildar",
    ].forEach((line, i) => ctx.fillText(line, 70, 100 + i * 115));
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.locator("#certificate").setInputFiles({
    name: "shadowed-certificate.png",
    mimeType: "image/png",
    buffer: Buffer.from(shadowedPng, "base64"),
  });
  await expect(page.locator("#review-title")).toBeVisible({ timeout: 90000 });
  await page.getByText("All the text we read", { exact: true }).click();
  await expect(page.locator(".scan-text pre")).toBeVisible();
  await expect(page.locator(".scan-preview canvas")).toBeVisible();
  await expect(page.getByLabel("Name on this paper", { exact: true })).toHaveValue("Anil Kumar");
  await expect(page.getByLabel("Date of issue", { exact: true })).toHaveValue("14/01/2025");
  await expect(page.getByLabel("Family income a year (₹)", { exact: true })).toHaveValue("250000");
  await expect(page.getByLabel("Which year the income is for", { exact: true })).toHaveValue("2025-2026");
  await page.locator(".scan-card").screenshot({ path: testInfo.outputPath("shadowed-review.png") });
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(page.locator(".scan-preview")).toHaveClass(/is-large/);
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(page.locator(".scan-preview")).not.toHaveClass(/is-large/);
  await expect.poll(() => page.evaluate(() => window.__activeWorkers)).toBe(0);
  expect(errors).toEqual([]);
});

test("one-click OCR re-read from review recovers hybrid PDF without re-uploading", async ({ page }) => {
  await open(page);
  const buffer = await readFile(new URL("../fixtures/hindi-english-income.png", import.meta.url));
  const pixels = await page.evaluate(async base64 => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const rgb = new Uint8Array(canvas.width * canvas.height * 3);
    for (let source = 0, target = 0; source < rgba.length; source += 4) {
      rgb[target++] = rgba[source];
      rgb[target++] = rgba[source + 1];
      rgb[target++] = rgba[source + 2];
    }
    let binary = "";
    for (let offset = 0; offset < rgb.length; offset += 0x8000)
      binary += String.fromCharCode(...rgb.subarray(offset, offset + 0x8000));
    return { width: canvas.width, height: canvas.height, data: btoa(binary) };
  }, buffer.toString("base64"));
  const hex = deflateSync(Buffer.from(pixels.data, "base64")).toString("hex") + ">";
  const commands = "q 560 0 0 367.5 26 300 cm /Im0 Do Q BT /F1 8 Tf 20 20 Td (This incomplete text layer contains only a long scanner watermark and no certificate details.) Tj ET";
  const hybrid = assemblePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 5 0 R >> /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width ${pixels.width} /Height ${pixels.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate false /Filter [/ASCIIHexDecode /FlateDecode] /Length ${hex.length} >>\nstream\n${hex}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]);
  await page.locator("#certificate").setInputFiles({ name: "hybrid-rescan.pdf", mimeType: "application/pdf", buffer: hybrid });
  await expect(page.getByLabel("Name on this paper", { exact: true })).toHaveValue("");
  await page.getByText("Something missing or wrong?", { exact: true }).click();
  await page.getByRole("button", { name: "Read the PDF as a picture", exact: true }).click();
  await expect(page.getByLabel("Name on this paper", { exact: true })).toHaveValue("अनिल कुमार", { timeout: 90000 });
  await expect(page.getByLabel("Family income a year (₹)", { exact: true })).toHaveValue("250000");
  await expect.poll(() => page.evaluate(() => window.__activeWorkers)).toBe(0);
});
