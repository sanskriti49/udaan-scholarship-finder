import { trustVerificationService } from "../services/trustVerificationService.js";

export const scanLinkOrText = async (req, res) => {
  try {
    const { url, text } = req.body || {};
    if (!url && !text) {
      return res.status(400).json({
        success: false,
        message: "Please provide a URL or scholarship text snippet to analyze.",
      });
    }

    if (url && (typeof url !== "string" || url.length > 2048)) {
      return res.status(400).json({
        success: false,
        message: "URL exceeds maximum permitted length of 2048 characters.",
      });
    }

    if (text && (typeof text !== "string" || text.length > 10000)) {
      return res.status(400).json({
        success: false,
        message: "Text snippet exceeds maximum permitted length of 10,000 characters.",
      });
    }

    const result = await trustVerificationService.analyzeLinkOrText({ url, text });
    return res.status(200).json({
      success: true,
      result,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: "Failed to verify link or content.",
      error: err.message,
    });
  }
};

export const getOfficialRegistry = async (req, res) => {
  try {
    const registry = trustVerificationService.getOfficialDirectory();
    return res.status(200).json({
      success: true,
      registry,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve verified registry.",
      error: err.message,
    });
  }
};
