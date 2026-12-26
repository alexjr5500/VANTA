package com.vanta.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PublicAppLinkTest {
    private val hosts = listOf("vanta-nu.vercel.app", "vanta-frontend-production-26cc360d.up.railway.app")

    @Test fun routesBothVerifiedHostsToExactContent() {
        for (host in hosts) {
            for (path in listOf("/", "/home", "/reels", "/homes", "/live",
                "/profile/alex_1", "/post/abc123", "/reels/reel-1", "/homes/home-1",
                "/live/stream-1", "/stories/owner-1?start=story-2", "/communities/invite-" + "a".repeat(64),
                "/intent/follow?username=alex_1", "/intent/join?communityId=community-1",
                "/intent/like?postId=post-1", "/intent/repost?postId=post-1",
                "/intent/bookmark?postId=post-1", "/intent/reply?postId=post-1", "/intent/share?postId=post-1")) {
                assertEquals(path, PublicAppLink.resolve("https://$host$path"))
            }
            assertEquals("/", PublicAppLink.resolve("https://$host"))
            assertEquals("/post/abc123", PublicAppLink.resolve("https://$host:443/post/abc123/"))
            assertEquals("/post/abc123", PublicAppLink.resolve("https://$host/post/abc123?intent=like&redirect=https://evil.example#x"))
            assertEquals("/stories/owner-1?start=story-2", PublicAppLink.resolve("https://$host/stories/owner-1?utm_source=test&start=story-2"))
            assertEquals("/stories/owner-1", PublicAppLink.resolve("https://$host/stories/owner-1?start=story-2&start=story-3"))
        }
    }

    @Test fun rejectsUntrustedOriginsPrivatePathsAndMalformedLinks() {
        val host = hosts.first()
        val rejected = listOf(
            "http://$host/post/abc", "https://$host.evil.example/post/abc",
            "https://evil.example/post/abc", "https://evil.example@$host/post/abc",
            "https://$host:444/post/abc", "https://$host/profile/settings",
            "https://$host/profile/wallet", "https://$host/profile/editprofile", "https://$host/profile/ab",
            "https://$host/homes/manage", "https://$host/live/go-live",
            "https://$host/admin", "https://$host/download", "https://$host/login",
            "https://$host/profile/alex_1/connections", "https://$host/post/abc/reply",
            "https://$host/post/../admin", "https://$host/post/%2Fadmin",
            "https://$host/post//x", "https://$host/post/" + "a".repeat(129),
            "https://$host/intent/like?postId=x&postId=y",
            "https://$host/intent/like?postId=x#frag",
            "https://$host/intent/join?communityId=invite-secret",
            "https://$host/intent/follow?username=x",
            "https://$host/intent/delete?postId=x"
        )
        for (value in rejected) assertNull(value, PublicAppLink.resolve(value))
    }
}
