import { useEffect, useRef, useState } from "react";
import { emptyFields, extract, editField } from "./extract";
import { processDocument } from "./process";

export function useScanner(type) {
  const [fields, setFields] = useState(() => emptyFields(type));
  const [stage, setStage] = useState("choose");
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [pages, setPages] = useState([]);
  const [hasFile, setHasFile] = useState(false);
  const [lastOptions, setLastOptions] = useState({ language: "mixed", forceOCR: false });
  const active = useRef(null);
  const fileRef = useRef(null);
  const version = useRef(0);

  function clearTransientFile() {
    fileRef.current = null;
    setHasFile(false);
  }

  function reset() {
    version.current++;
    active.current?.abort();
    active.current = null;
    clearTransientFile();
    setFields(emptyFields(type));
    setPages([]);
    setStage("choose");
    setStatus("");
    setProgress(0);
    setError("");
  }

  useEffect(() => {
    const leave = () => {
      version.current++;
      active.current?.abort();
      active.current = null;
      fileRef.current = null;
      setHasFile(false);
      setFields(emptyFields(type));
      setPages([]);
      setStage("choose");
      setError("");
      setStatus("");
      setProgress(0);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [type]);

  async function scan(file, options = {}) {
    if (active.current || !file) return;
    const controller = new AbortController();
    active.current = controller;
    const current = ++version.current;
    const timeout = setTimeout(() => controller.abort(), 120000);
    const scanOptions = {
      language: options.language || "mixed",
      forceOCR: Boolean(options.forceOCR),
    };
    fileRef.current = file;
    setHasFile(true);
    setLastOptions(scanOptions);
    setError("");
    setFields(emptyFields(type));
    setPages([]);
    setStage("processing");
    setStatus("Checking the file…");
    setProgress(5);
    try {
      const resultPages = await processDocument(file, {
        signal: controller.signal,
        language: scanOptions.language,
        forceOCR: scanOptions.forceOCR,
        progress: (message, pct) => {
          if (current === version.current) {
            setStatus(message);
            if (typeof pct === "number") setProgress(pct);
          }
        },
      });
      if (current !== version.current) return;
      setPages(resultPages);
      setFields(extract(type, resultPages));
      setProgress(100);
      setStage("review");
      if (!resultPages.some((p) => p.text.trim())) {
        setError(
          "We couldn’t find any readable text. That doesn’t mean your paper is wrong. Type the details in below, or try a clearer photo.",
        );
      }
    } catch (e) {
      if (current !== version.current) return;
      clearTransientFile();
      setError(
        e.name === "AbortError"
          ? "This took too long. Try a smaller file, or type the details yourself."
          : e.message,
      );
      setStage("choose");
    } finally {
      clearTimeout(timeout);
      if (current === version.current) active.current = null;
    }
  }

  function rescan(overrides = {}) {
    const file = fileRef.current;
    if (!file || active.current) return;
    void scan(file, { ...lastOptions, ...overrides });
  }

  function manual() {
    reset();
    setStage("review");
  }

  function edit(key, value) {
    setFields((prev) => ({ ...prev, [key]: editField(prev[key], value) }));
    setStage("review");
  }

  return {
    fields,
    stage,
    status,
    progress,
    error,
    pages,
    hasFile,
    lastOptions,
    scan,
    rescan,
    reset,
    manual,
    edit,
    validate: () => setStage("results"),
    review: () => setStage("review"),
  };
}
