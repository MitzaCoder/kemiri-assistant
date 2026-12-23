package dev.kemiri.assistant.data

import android.os.Build
import dev.kemiri.assistant.BuildConfig
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URLEncoder
import kotlinx.serialization.Serializable
import okhttp3.HttpUrl

/** The server's public description (`GET /.well-known/kemiri-assistant`, `AUTH.md`). */
@Serializable
data class ServerDescription(
    /** Random and stable for the server: what a client checks before it sends a token. */
    val id: String,
    val name: String = "",
    val version: String = "",
    /** The URLs it is reachable at, from `KEMIRI_ASSISTANT_PUBLIC_URLS`. */
    val routes: List<ServerRoute> = emptyList(),
)

/** One address the server answers at; [kind] is `tailscale`, `custom`, `lan` or `loopback`. */
@Serializable
data class ServerRoute(val url: String, val kind: String = "")

/**
 * The server this phone is paired with, as the app keeps it (`AUTH.md`): the
 * id every route is checked against, its name, and the routes it answers on,
 * the one that answered last first ([routesOf]). Its secret, the session, is
 * in the \`session\` file next to it.
 */
@Serializable
data class PairedServer(val id: String, val name: String = "", val routes: List<String> = emptyList()) {
    /** The routes as addresses, in the order the app tries them, unreadable ones left out. */
    fun addresses(): List<HttpUrl> = routes.mapNotNull { AssistantApi.normalize(it) }
}

/**
 * The link that pairs a phone, as the server's QR code holds it and the
 * phone's camera opens it: \`kemiri-assistant://pair?server=<route URL>&id=<server
 * id>#token=<token>\` (`AUTH.md`). The token is in the fragment, which no
 * server sees; the route and the id tell the app which server it is for
 * before any token goes to it.
 *
 * The scheme is one place — `pairScheme` in `app/build.gradle.kts`, which
 * also makes the manifest's intent filter — so renaming the project changes
 * it there alone.
 */
data class PairLink(val server: String, val id: String, val token: String) {
    companion object {
        val SCHEME: String = BuildConfig.PAIR_SCHEME
        const val HOST = "pair"

        /** The whole link, as the QR code shows it and [parse] reads it. */
        fun of(server: String, id: String, token: String): String =
            "$SCHEME://$HOST?server=${encode(server)}&id=${encode(id)}#token=${encode(token)}"

        /**
         * What [raw] says, or null when it is not a pairing link: another
         * scheme or host, or a part missing. A pasted link may have spaces
         * around it.
         */
        fun parse(raw: String): PairLink? {
            val text = raw.trim()
            if (text.length < SCHEME.length + 3 || !text.startsWith("$SCHEME://", ignoreCase = true)) return null
            val rest = text.substring(SCHEME.length + 3)
            if (!rest.substringBefore('?').substringBefore('#').trimEnd('/').equals(HOST, ignoreCase = true)) return null
            if ('?' !in rest) return null
            val query = rest.substringAfter('?').substringBefore('#')
            val fragment = rest.substringAfter('#', "")
            val server = parameters(query)["server"]?.takeIf { it.isNotBlank() } ?: return null
            val id = parameters(query)["id"]?.takeIf { it.isNotBlank() } ?: return null
            val token = parameters(fragment)["token"]?.takeIf { it.isNotBlank() } ?: return null
            return PairLink(server, id, token)
        }

        private fun parameters(text: String): Map<String, String> =
            text.split('&').filter { it.isNotBlank() }.associate { pair ->
                decode(pair.substringBefore('=')) to decode(pair.substringAfter('=', ""))
            }

        private fun encode(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")

        /**
         * Percent-decoding, by the bytes, so a server URL survives whole. Not
         * `URLDecoder`, which reads a `+` as a space: a base64url token has
         * none, and no part of a link means one either.
         */
        private fun decode(value: String): String {
            if ('%' !in value) return value
            val bytes = value.toByteArray(Charsets.UTF_8)
            val out = ByteArrayOutputStream(bytes.size)
            var i = 0
            while (i < bytes.size) {
                val byte = bytes[i]
                if (byte == '%'.code.toByte() && i + 2 < bytes.size) {
                    val high = Character.digit(bytes[i + 1].toInt(), 16)
                    val low = Character.digit(bytes[i + 2].toInt(), 16)
                    if (high >= 0 && low >= 0) {
                        out.write(high * 16 + low)
                        i += 3
                        continue
                    }
                }
                out.write(byte.toInt())
                i++
            }
            return out.toString(Charsets.UTF_8.name())
        }
    }
}

/** Why pairing this phone did not work, as the pairing screen says it. */
enum class PairingProblem {
    /** The pasted text is not a pairing link. */
    BadLink,

    /** The link names an address the token may not go to: not https, or the phone itself. */
    Insecure,

    /** No route answered, or none in a way that could be read. */
    Unreachable,

    /** A route answers, but it is not the server the link was made for: no token was sent to it. */
    WrongServer,

    /** The token was used already, or expired; or this server does not know it. */
    Refused,

    /** Too many tries: the exchange is rate-limited. */
    RateLimited,

    /** The server took the token but did not answer with a session. */
    NoSession,
}

/** Pairing failed for [problem]; [message] is the server's own words, when it had any. */
class PairingException(val problem: PairingProblem, message: String? = null, cause: Throwable? = null) :
    IOException(message ?: problem.name, cause)

/** What a successful pairing left: the server, the route it answered on, and the session token. */
data class PairedDevice(val server: PairedServer, val route: HttpUrl, val token: String)

/**
 * Pairs this phone with the server the link names (`AUTH.md`): the link's
 * route must be one the token may go to ([mayCarrySession]: https, its
 * certificate validated by the platform, and not the phone itself), it is
 * asked for its description, which must carry the link's id, and only then is
 * the one-use token sent, to `POST /api/auth/pair`. The `set-auth-token`
 * header it answers with is this phone's session.
 *
 * The id is public, so the id check catches a mistake rather than an impostor:
 * what keeps the token from another device that answers at that address is
 * TLS. An address without it is refused before anything is sent.
 *
 * [trust] is [mayCarrySession] unless a test says otherwise: a fake server has
 * no certificate to validate.
 *
 * Nothing is kept here: the caller stores what it gets, as [Routes] keeps the
 * server's routes.
 */
suspend fun pairDevice(
    api: AssistantApi,
    link: PairLink,
    deviceName: String,
    trust: RouteTrust = { mayCarrySession(it) },
): PairedDevice {
    val route = AssistantApi.normalize(link.server)
        ?: throw PairingException(PairingProblem.BadLink, "not a server address: ${link.server}")
    if (!trust(route)) throw PairingException(PairingProblem.Insecure, "${route} may not carry a session")
    val description = try {
        api.description(route)
    } catch (e: ApiException) {
        throw PairingException(if (e.status == 429) PairingProblem.RateLimited else PairingProblem.Unreachable, e.message, e)
    } catch (e: IOException) {
        throw PairingException(PairingProblem.Unreachable, e.message, e)
    }
    // The token opens the agent: it goes to the address the link names only once that
    // address says it is the server the link was made for.
    if (description.id != link.id) {
        throw PairingException(PairingProblem.WrongServer, "${route.host} is not server ${link.id}")
    }
    val token = try {
        api.exchange(route, link.token, deviceName)
    } catch (e: ApiException) {
        throw PairingException(problemOf(e), e.message, e)
    } catch (e: IOException) {
        throw PairingException(PairingProblem.Unreachable, e.message, e)
    }
    return PairedDevice(routesOf(route, description, trust), route, token)
}

/**
 * The server as pairing and each connection keep it: the route that answered
 * first, then the description's own routes, each origin once. The answering
 * route goes first so the app starts on the address that worked.
 *
 * Only routes [mayCarrySession] allows are kept, and never one the description
 * marks `loopback` (the phone itself): those a description lists are dropped
 * rather than used.
 */
fun routesOf(
    route: HttpUrl,
    description: ServerDescription,
    trust: RouteTrust = { mayCarrySession(it) },
): PairedServer {
    val routes = (listOf(route.toString() to "") + description.routes.map { it.url to it.kind })
        .filter { (_, kind) -> !kind.equals("loopback", ignoreCase = true) }
        .mapNotNull { (url, _) -> AssistantApi.normalize(url)?.takeIf(trust) }
        .distinctBy { originOf(it) }
        .map { it.toString() }
    return PairedServer(description.id, description.name, routes)
}

private fun problemOf(e: ApiException): PairingProblem = when {
    e.status == 401 -> PairingProblem.Refused
    e.status == 429 -> PairingProblem.RateLimited
    e.status in 200..299 -> PairingProblem.NoSession
    else -> PairingProblem.Unreachable
}

/**
 * How this phone names itself when it pairs, as the devices list in Settings
 * shows it: the maker and the model, e.g. "Google Pixel 8".
 */
fun deviceName(): String = listOf(Build.MANUFACTURER, Build.MODEL)
    .filter { it.isNotBlank() && !it.equals("unknown", ignoreCase = true) }
    .joinToString(" ")
    .ifBlank { "Android" }
    .replaceFirstChar { it.uppercase() }
