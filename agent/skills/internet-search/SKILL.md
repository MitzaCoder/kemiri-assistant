---
name: internet-search
description: Search the web. Use when the user asks to search the web, look something up online, find current information, or needs recent facts, documentation, or news. Also use it when you need something like documentation for different libraries, etc.
---

# Web Search

Search the web via the Brave Search API and return formatted results using a small Go CLI.

## How to run it — read this first

Use the **bash tool** with this single command. Replace `<skill dir>` with
the absolute directory containing this file. No `cd`, pipes or shell variables.

```bash
<skill dir>/scripts/search "<query>" [options]
```

Options: `--count N`, `--offset N`, `--freshness F`, `--country CC`, `--lang LANG`, `--safesearch S`, `--extra-snippets`.

Only the app can run this operation. If setup is needed, point to Settings → General → Skill accounts. Never request a key in chat.

## Rate limiting

Independent searches can run in parallel. Each uses quota. If Brave returns HTTP 429, wait before retrying. Never loop on a rate limit.
