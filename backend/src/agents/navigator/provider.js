import { createGroqProvider } from './groqProvider.js';
import { createGeminiProvider } from './geminiProvider.js';
import { NavigatorError } from './contracts.js';

export function createResearchProvider(config) {
  if (config.provider === 'groq') return createGroqProvider(config);
  if (config.provider === 'gemini') return createGeminiProvider(config);
  throw new NavigatorError('INVALID_CONFIGURATION', 'Select groq or gemini explicitly.');
}
