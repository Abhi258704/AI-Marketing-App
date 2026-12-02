# AI text generation providers

Marketing content generation uses Gemini first and automatically falls back to Groq if Gemini fails.

## Environment variables

Configure these in the backend environment (for example, Render → service → Environment):

- `GEMINI_API_KEY` — required for the primary Gemini provider.
- `GROQ_API_KEY` — required to enable the Groq fallback.
- `GROQ_TEXT_MODEL` — optional; defaults to `openai/gpt-oss-20b`.

Create a Groq API key at https://console.groq.com/ and add it as `GROQ_API_KEY`. Do not commit API keys to the repository.

## Fallback behavior

1. The service tries the configured Gemini model sequence first.
2. If Gemini cannot generate valid JSON (including a region/location rejection, quota/rate-limit response, or provider error), the service attempts Groq.
3. Groq is called through its OpenAI-compatible Chat Completions API and is instructed to return JSON.
4. If Groq is not configured, the original Gemini error is returned. If Groq is configured but also fails, the Groq error is surfaced in the backend logs/response handling.

This fallback applies to text marketing-content generation. Image generation remains on its existing Cloudflare Workers AI integration.
