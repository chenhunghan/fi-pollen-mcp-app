/** How Muse, which people set up by message, connects this server. */
export const musePrompt = (origin: string): string => `Connect my own server for pollen in Finland. It's at ${origin}. Follow ${origin}/muse.md for the setup.`;

export const museGuide = (origin: string): string => `# Connect this server in Muse

This file is for Muse. The user gave you only their server's address. Read this and do the rest.

## Connect it

Use the custom-connector setup. Save it as \`custom.pollen\`. Copy each address exactly:

- MCP endpoint and resource: \`${origin}/mcp\` (Streamable HTTP)
- \`authorization_url\`: \`${origin}/authorize\`
- \`registration_url\`: \`${origin}/register\`, never \`/token\`
- Token: \`${origin}/token\`, for exchanging the code after sign-in and for refreshing access later, never for registering
- \`redirect_uri\`: Muse's own callback
- \`issuer_domain\`, \`domains\` and API host: \`${new URL(origin).host}\`
- Auth: OAuth 2.0 authorization code + PKCE, dynamic client registration
- Token endpoint auth method: \`none\` (no client secret)
- Scopes: none

Then give the user the sign-in link. They enter the PIN of their server on its own page. Never ask for it in the chat.

## Use it

Allow all the tools. They only read public data, and nothing can change.

\`pollen_now\` gives Norkko's newest bulletin, \`pollen_conifers\` all that's known of pine and spruce, \`pollen_usual_season\` when each plant usually flowers. Ask the user once where they live and which plants matter, and remember both: the server keeps neither. Norkko has news on Mondays, Wednesdays and Fridays, so asking more often than daily gives little.

## Be proactive

These tools only read, so use them on your own initiative, without asking first. Bring up what matters without waiting to be asked: a season that starts, a level that rises, pine in the air. Offer a routine, such as a look every morning from March to September.

No level, no measurement or an old date never means "no pollen": pass on dates, and what's missing. Keep what's said, measured, estimated and usual apart. Give no advice on medicine: that's for a doctor or pharmacist.

When the server asks to sign in again, tell the user once, and pause the routine until that's done.

## Check

Ask the user where they live, run \`pollen_now\` with that place, and tell them in a sentence or two how the pollen is. Then offer the routine: a look every morning from March to September.
`;
