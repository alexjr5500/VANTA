package com.vanta.app

import android.app.Activity
import androidx.webkit.JavaScriptReplyProxy

/** No local prototype or prompt transport is available in production yet. */
internal class VAiLocalChat(activity: Activity) {
    val available = false
    fun receive(raw: String?, reply: JavaScriptReplyProxy, valid: () -> Boolean) = Unit
    fun cancel() = Unit
    fun close() = Unit
}
