# Privacy Policy: Viber Bot connector for Claude

*Last updated: 28 November 2026*

This policy covers the **Viber Bot connector for Claude** ("the connector"), an open-source plugin that runs on your own computer. It is unofficial and not affiliated with Rakuten Viber or Anthropic.

## Who is responsible

The connector has no server and its developer receives no data from it. **You**, the person who installs it and operates the Viber bot, decide what is processed. You are responsible towards the people who message your bot, for example as data controller under the GDPR.

## What data the connector handles

| Data | Source | Why |
|---|---|---|
| Your Viber bot token | You, in the plugin settings | To authenticate API calls to Viber |
| Bot account details (name, URI, subscriber count, webhook) | Viber API | Status display and sender name |
| Webhook events: sender ID, display name, country, language, message content (text, media links, file names, locations, contact cards), timestamps, delivery and read receipts, subscribe and unsubscribe events | Viber, through the bot's webhook | To build the local inbox that Claude reads |
| Messages you send through the connector | You, through Claude | So conversations show both sides and delivery status |
| Profile lookups and online status | Viber API, on request | Shown to you; not stored |
| Personal share drafts (`viber_share_draft`) | You, through Claude | Handed to the Viber app on your computer through its share link, or to your clipboard when longer than 200 characters. Not stored and not sent over the network by the connector |

The connector registers its webhook with `send_photo: false`, so profile photos are not requested. It does not read Claude's memory, chat history or your files.

## Where data is stored and for how long

- **Token:** in Claude's plugin settings, which use the operating system's secure credential store. If you choose the fallback, it is in a `.env` file you create in the plugin data folder, restricted to your user (mode `0600`).
- **Inbox:** `events.jsonl` and `read-state.json` in the plugin's private data folder (normally `~/.claude/plugins/data/<plugin-id>/`). The folder is mode `0700` and the files `0600`.
- **Retention:** records older than the *Keep messages for (days)* setting (default 30, range 1 to 3650) are deleted automatically. The file is also capped at 20,000 records.
- **Deletion:** uninstalling the plugin removes its data folder. You can also delete `events.jsonl` at any time, and `viber_remove_webhook` stops Viber from sending further events.

## Who data is shared with

The connector sends data only to:

1. **Rakuten Viber**, when it calls `https://chatapi.viber.com` with your token to send messages or look up information. See [Viber's privacy policy](https://www.viber.com/terms/viber-privacy-policy/).
2. **Cloudflare**, only if you use the Cloudflare quick tunnel to receive messages. Viber's webhook calls, including message content, then pass through Cloudflare's network. See [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/).
3. **Anthropic**, which processes whatever tool results Claude reads during your conversations, under the terms of your Claude plan. See [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy).

There are no analytics, no telemetry, no advertising, and no developer-operated servers. Data is never sold.

## Children

The connector is a tool for bot operators and is not directed at children.

## Changes

Changes to this policy are published in this file in the GitHub repository, with the date above updated.

## Contact

Questions: https://github.com/angvar/viber-bot-claude-plugin/issues. Security or private matters: the repository's *Security > Report a vulnerability* page.
