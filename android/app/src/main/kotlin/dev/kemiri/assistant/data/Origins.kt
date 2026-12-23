package dev.kemiri.assistant.data

import okhttp3.HttpUrl

/**
 * Whether [url] is on the server the session belongs to: the same scheme, host
 * and port (`HttpUrl` fills in the scheme's default port). The bearer token is
 * a year of full access to the agent, so it goes nowhere else — not to an image
 * a chat or a page names, not to a tile server (`AUTH.md`).
 */
fun sameOrigin(url: HttpUrl, server: HttpUrl?): Boolean =
    server != null && url.scheme == server.scheme && url.host == server.host && url.port == server.port

/**
 * Whether [url] is on one of the addresses the paired server answers at: the
 * session goes there, to all of them (`AUTH.md`), and to no other host.
 */
fun sameOrigin(url: HttpUrl, servers: List<HttpUrl>): Boolean = servers.any { sameOrigin(url, it) }

/** [url]'s origin, as text: `https://kemiri-assistant.example:443`. For telling routes apart. */
fun originOf(url: HttpUrl): String = "${url.scheme}://${url.host}:${url.port}"
