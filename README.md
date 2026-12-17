# Beyond

Beyond is a personal AI assistant built to help with everyday questions and tasks through a simple chat interface.

## What Beyond can do

- Answer questions and hold a conversation
- Search the web for recent information and summarize what it finds
- Provide current weather and short forecasts for places around the world
- Tell the current time and date for a timezone or location
- Create new images and edit an uploaded image with a text instruction
- Help with a range of everyday topics in one conversation

Image creation and editing use Cloudflare Workers AI (FLUX.2 Klein 4B). The prompt and any uploaded reference image are sent to Cloudflare for processing. Generated images are shown in the current chat view; download an image if you want to keep a copy.

To enable image creation, set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as server-side environment variables. Never put these credentials in frontend code or commit them to the repository. For a no-cost setup, use Cloudflare's Workers Free plan and leave it there: it includes 10,000 AI Neurons per day, and image requests stop when the free daily allowance is exhausted. A Workers Paid plan can charge for usage above the free allowance.

Beyond is actively being developed. Answers can be incomplete or incorrect, so verify important information—especially breaking news, weather alerts, and other time-sensitive details—with reliable sources.

## Project status

Beyond is an early-stage project and is actively being developed. Some features depend on external services and may be unavailable at times. Historical weather lookup is not currently supported.
Suggestions and contributions are welcome.

### Adding live-data features

Live-data skills should use the shared `LiveDataRouting` intent guard. Implement a narrow `matches_live_request` matcher and add feature-specific `LIVE_INTENT_PATTERNS` for implicit lookup requests. The shared guard keeps definitions and explanatory questions in normal chat unless the user signals a live lookup, such as asking for current or latest information. Do not route to a data provider based on a topic keyword alone.

## License

No license has been added to this repository yet. Public visibility alone does not grant permission to reuse or distribute the code.
