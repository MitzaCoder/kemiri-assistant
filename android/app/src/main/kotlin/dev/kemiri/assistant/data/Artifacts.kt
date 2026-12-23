package dev.kemiri.assistant.data

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

/**
 * An artifact the assistant builds (the web's `#lib/apps/artifacts/types`, `docs/ARTIFACTS.md`):
 * a built interactive page. The Android app shows the same page in a
 * WebView; these are the list, the detail behind the approvals and the
 * `artifact` card that opens the viewer.
 */
@Immutable
@Serializable
data class ArtifactBuild(val id: String, val ok: Boolean, val at: Long)

/** What awaits the user's approval: hosts the page may reach, and its refresh. */
@Immutable
@Serializable
data class ArtifactPending(val connect: List<String> = emptyList(), val refresh: Boolean = false)

@Immutable
@Serializable
data class ArtifactSummary(
    val id: String,
    val title: String,
    val description: String = "",
    val icon: String? = null,
    val updatedAt: Long = 0,
    val build: ArtifactBuild? = null,
    val pending: ArtifactPending = ArtifactPending(),
    val offline: Boolean = true,
)

@Immutable
@Serializable
data class ArtifactConnect(val host: String, val approved: Boolean = false)

@Immutable
@Serializable
data class ArtifactRun(val at: Long, val ok: Boolean, val summary: String = "")

@Immutable
@Serializable
data class ArtifactRefresh(
    val schedule: String,
    val script: String? = null,
    val prompt: String? = null,
    val approved: Boolean = false,
    val lastRun: ArtifactRun? = null,
    /** The refresh script's source, for the user to read before approving it; null when there is no script. */
    val scriptSource: String? = null,
    /** True when [scriptSource] was cut short (too long to show whole). */
    val scriptTruncated: Boolean = false,
)

@Immutable
@Serializable
data class ArtifactError(
    val file: String? = null,
    val line: Int? = null,
    val column: Int? = null,
    val message: String,
)

@Immutable
@Serializable
data class ArtifactRuntimeError(val at: Long, val message: String, val stack: String? = null)

/** A chat that worked on the artifact; newest first in the detail. */
@Immutable
@Serializable
data class ArtifactChat(val id: String, val title: String = "", val updatedAt: Long = 0)

@Immutable
@Serializable
data class ArtifactDetail(
    val id: String,
    val title: String,
    val description: String = "",
    val icon: String? = null,
    val updatedAt: Long = 0,
    val build: ArtifactBuild? = null,
    val pending: ArtifactPending = ArtifactPending(),
    val offline: Boolean = true,
    val connect: List<ArtifactConnect> = emptyList(),
    /** Hosts links open to without asking, chosen with "always". */
    val links: List<String> = emptyList(),
    val refresh: ArtifactRefresh? = null,
    val errors: List<ArtifactError> = emptyList(),
    val runtimeErrors: List<ArtifactRuntimeError> = emptyList(),
    val chats: List<ArtifactChat> = emptyList(),
)

/** `{ artifact: … }`, as `GET /api/apps/artifacts/<id>` and the approvals route give it. */
@Serializable
internal data class ArtifactEnvelope(val artifact: ArtifactDetail)

/** `{ artifacts: […] }`, as `GET /api/apps/artifacts` gives it. */
@Serializable
internal data class ArtifactsEnvelope(val artifacts: List<ArtifactSummary>)

/** A `data/<name>.json` file a device keeps, with the version to ask by. */
@Immutable
@Serializable
data class ArtifactDataFile(val name: String, val version: String = "")

/** A file under an artifact's `public/` a device keeps. */
@Immutable
@Serializable
data class ArtifactPublicFile(val path: String, val version: String = "")

/**
 * An artifact in the offline dataset (`ArtifactOfflineSummary` in the web's
 * `#lib/sync/types`): the summary plus what to prefetch. The page is fetched
 * by `build.id`; each `data` file and `public` file by its version; the state
 * by [stateVersion].
 */
@Immutable
@Serializable
data class ArtifactOfflineSummary(
    val id: String,
    val title: String,
    val description: String = "",
    val icon: String? = null,
    val updatedAt: Long = 0,
    val build: ArtifactBuild? = null,
    val pending: ArtifactPending = ArtifactPending(),
    val offline: Boolean = true,
    val data: List<ArtifactDataFile> = emptyList(),
    val stateVersion: String = "",
    val public: List<ArtifactPublicFile> = emptyList(),
)

/** The `artifact` card a tool result carries (`docs/ARTIFACTS.md`, "In chats"). */
@Immutable
data class ArtifactCard(
    val id: String,
    val title: String,
    val description: String?,
    val icon: String?,
    val ok: Boolean,
    val errors: Int,
)

private fun JsonObject.text(key: String) = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

/** The card of a tool result, when it is an `artifact` one; null otherwise. */
fun artifactCardOf(widget: JsonObject): ArtifactCard? {
    if (widget.text("type") != "artifact") return null
    val id = widget.text("id") ?: return null
    val build = widget["build"] as? JsonObject
    return ArtifactCard(
        id = id,
        title = widget.text("title") ?: id,
        description = widget.text("description"),
        icon = widget.text("icon"),
        ok = (build?.get("ok") as? JsonPrimitive)?.booleanOrNull ?: true,
        errors = (widget["errors"] as? JsonPrimitive)?.intOrNull ?: 0,
    )
}

/** A host allowed without asking, from the detail's `links`. */
fun ArtifactDetail.linkAllowed(host: String): Boolean = links.any { it.equals(host, ignoreCase = true) }

/** The hosts that still await approval, for the banner and dialog. */
val ArtifactDetail.awaitingHosts: List<String> get() = pending.connect

/** Whether anything awaits the user's approval on this artifact. */
val ArtifactDetail.awaitingApproval: Boolean get() = pending.connect.isNotEmpty() || pending.refresh
