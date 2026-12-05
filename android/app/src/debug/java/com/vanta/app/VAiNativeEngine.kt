package com.vanta.app

import java.io.File

/** Native smoke only. The public chat UI cannot invoke this prototype. */
internal object VAiNativeEngine {
    val available: Boolean by lazy {
        runCatching { System.loadLibrary("vai_inference") }.isSuccess
    }
    private external fun nativeSmoke(path: String): ByteArray
    private external fun nativeCancel()
    fun runSmoke(model: File): Boolean {
        check(available) { "Native engine is not included in this build." }
        val text = nativeSmoke(model.absolutePath).toString(Charsets.UTF_8).trim()
        return text.matches(Regex("4[.!]?"))
    }
    fun cancel() { if (available) nativeCancel() }
}
