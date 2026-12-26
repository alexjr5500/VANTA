package com.vanta.app

import java.net.URI

/** Public share URLs may supply a route, never a WebView origin or arbitrary redirect. */
internal object PublicAppLink {
    private val releaseHosts = setOf(
        "vanta-nu.vercel.app",
        "vanta-frontend-production-26cc360d.up.railway.app"
    )
    private val feedPaths = setOf("/", "/home", "/reels", "/homes", "/live")
    private val contentPath = Regex("^/(profile|post|reels|homes|live|stories|communities)/([A-Za-z0-9_-]{1,128})$")
    private val username = Regex("[A-Za-z0-9_-]{3,30}")
    private val reservedProfiles = setOf("achievements", "activity", "editprofile", "schedule", "settings", "wallet")
    private val reservedHomes = setOf("create", "manage", "saved")
    private val storyStart = Regex("start=([A-Za-z0-9_-]{1,128})")

    fun resolve(raw: String): String? {
        if (raw.length > 4096) return null
        val uri = runCatching { URI(raw) }.getOrNull() ?: return null
        if (uri.scheme != "https" || uri.host !in releaseHosts || uri.rawUserInfo != null ||
            (uri.port != -1 && uri.port != 443)) return null
        val path = uri.rawPath.takeUnless { it.isNullOrEmpty() } ?: "/"
        if (path.startsWith("/intent/")) {
            if (uri.rawFragment != null) return null
            val query = uri.rawQuery ?: return null
            val allowed = when (path) {
                "/intent/follow" -> Regex("username=[A-Za-z0-9_-]{3,30}")
                "/intent/join" -> Regex("communityId=(?!invite-)[A-Za-z0-9_-]{1,128}")
                "/intent/like", "/intent/repost", "/intent/bookmark", "/intent/reply", "/intent/share" ->
                    Regex("postId=[A-Za-z0-9_-]{1,128}")
                else -> return null
            }
            return if (allowed.matches(query)) "$path?$query" else null
        }
        val normalized = if (path.length > 1 && path.endsWith("/")) path.dropLast(1) else path
        if (normalized in feedPaths) return normalized
        val match = contentPath.matchEntire(normalized) ?: return null
        val (kind, id) = match.destructured
        if (kind == "profile" && (!username.matches(id) || id.lowercase() in reservedProfiles)) return null
        if (kind == "homes" && id.lowercase() in reservedHomes) return null
        if (kind == "live" && id.equals("go-live", ignoreCase = true)) return null
        // Never forward arbitrary query parameters, including action or redirect commands.
        // Shared stories identify their exact starting story with a validated ID.
        if (kind == "stories") {
            val starts = uri.rawQuery.orEmpty().split("&").filter { it.startsWith("start=") }
            val start = starts.singleOrNull()?.let { storyStart.matchEntire(it) }
            if (start != null) return "$normalized?${start.value}"
        }
        return normalized
    }
}
