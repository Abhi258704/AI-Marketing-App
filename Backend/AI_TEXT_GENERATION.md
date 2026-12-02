# AI text generation providers

Marketing content generation uses Gemini first and automatically falls back to Groq if Gemini fails.

## Environment variables

Configure these in the backend environment (for example, Render → service → Environment):

- `GEMINI_API_KEY` — required for the primary Gemini provider.
- `GROQ_API_KEY` — required to enable the Groq fallback.
- `GROQ_TEXT_MODELS` — optional comma-separated Groq model order. Defaults to `openai/gpt-oss-20b,openai/gpt-oss-120b`.
- `GROQ_TEXT_MODEL` — legacy optional single-model override. If set without `GROQ_TEXT_MODELS`, it is tried first, followed by the remaining default models.

Create a Groq API key at https://console.groq.com/ and add it as `GROQ_API_KEY`. Do not commit API keys to the repository.

## Provider and retry behavior

1. The service tries the configured Gemini model sequence first.
2. If Gemini cannot generate valid JSON (including a region/location rejection, quota/rate-limit response, or provider error), the service attempts Groq.
3. Groq tries `openai/gpt-oss-20b` first, then `openai/gpt-oss-120b`.
4. Groq advances to the next model for retryable errors, model availability errors, or an invalid/empty model response. Authentication and account/billing errors stop the Groq retry sequence because they are unlikely to be fixed by changing models.
5. Groq is called through its OpenAI-compatible Chat Completions API and is instructed to return JSON.
6. If Groq is not configured, the original Gemini error is returned. If Groq is configured but all fallback attempts fail, the final Groq error is surfaced in backend logs/response handling.

The default Groq sequence uses production models. Model availability, rate limits, and account quotas are controlled by Groq and may change.

This fallback applies to text marketing-content generation. Image generation remains on its existing Cloudflare Workers AI integration.
