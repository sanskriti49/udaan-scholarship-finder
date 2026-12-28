export function navigatorErrorMessage(error) {
  const code = error.response?.data?.error?.code;
  if (code === 'NAVIGATOR_INITIALIZING' || code === 'DATABASE_INITIALIZING') return 'Udaan is reconnecting. Your question can stay here while it gets ready.';
  if (['NAVIGATOR_INITIALIZATION_FAILED', 'DATABASE_UNAVAILABLE', 'NAVIGATOR_UNAVAILABLE'].includes(code)) return 'Questions are unavailable right now. Your saved ones are safe. Please try again in a moment.';
  if (code === 'NAVIGATOR_DISABLED') return 'Asking questions is turned off here. You can still find and browse scholarships.';
  if (error.code === 'ECONNABORTED') return 'This is taking longer than usual. Check for updates before you try again.';
  if (error.message?.startsWith('The server returned an unsupported research result.')) return 'We couldn’t open this answer. Please check again in a moment.';
  if (error.message === 'This investigation link is invalid.') return 'This link doesn’t work. Open one of your recent questions, or ask a new one.';
  if (!error.response) return 'We can’t reach Udaan right now. Keep this page open so your question stays here, check your internet, then try again.';
  return error.response?.data?.error?.message || 'Something went wrong. Please try again shortly.';
}

const PAUSED = {
  MODEL_LIMIT: 'We reached the limit for one question before finishing. Asking about one scheme by name usually gets further.',
  TOOL_LIMIT: 'We reached the limit for one question before finishing. Asking about one scheme by name usually gets further.',
  CONTEXT_LIMIT: 'There was too much official text to go through for one question. Try asking about one scheme by name.',
  RUN_TIMEOUT: 'This took longer than we allow. Your progress is saved, so you can continue.',
  PROVIDER_TIMEOUT: 'The AI service took too long to reply. Your progress is saved, so you can continue.',
  PROVIDER_UNAVAILABLE: 'We couldn’t reach the AI service. Your progress is saved, so you can continue.',
  PROVIDER_AUTH: 'The AI service isn’t set up correctly on our side. Your question is saved.',
  PROVIDER_REQUEST_REJECTED: 'The AI service turned down our request. This is a problem on our side, not with your question.',
  PROVIDER_RESPONSE_INVALID: 'The AI service sent back something we couldn’t use. You can try again.',
  MODEL_PROTOCOL: 'The AI service sent back something we couldn’t use. You can try again.',
  INVALID_RESEARCH_INTENT: 'The AI changed the meaning of part of your question, so we stopped before searching with the wrong details.',
  MODEL_CHANGED: 'Udaan has been updated since you asked this. Please ask it again.',
  CHECKPOINT_INCOMPATIBLE: 'Udaan has been updated since you asked this. Please ask it again.',
  CHECKPOINT_INVALID: 'We couldn’t open the saved progress for this question. Please ask it again.',
  SOURCE_CHANGED: 'An official page changed while we were reading it. Please ask again to use the latest one.',
  SCHEME_UNAVAILABLE: 'One of these schemes is no longer on Udaan. Please ask again for up-to-date results.',
};
/** Why a question paused, in words a student can act on. The server's own wording is for logs. */
export const runErrorText = error => error ? PAUSED[error.code] ?? 'Something interrupted us. Your progress is saved, so you can continue.' : '';
