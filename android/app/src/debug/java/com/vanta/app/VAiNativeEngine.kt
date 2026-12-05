package com.vanta.app

import java.io.File

/** Debug-only native fixtures; no unrestricted prompts until safety gates pass. */
internal object VAiNativeEngine {
    val available: Boolean by lazy { runCatching { System.loadLibrary("vai_inference") }.isSuccess }
    private external fun nativeFixture(path: String, fixture: Int): ByteArray
    private external fun nativeCancel()
    fun fixture(model: File, fixture: Int): String {
        check(available && fixture in 0..1)
        val text = nativeFixture(model.absolutePath, fixture).toString(Charsets.UTF_8).trim()
        // Reject unexpected output instead of exposing arbitrary unmoderated text.
        val expected = if (fixture == 0) Regex("4[.!]?") else Regex("Paris[.!]?", RegexOption.IGNORE_CASE)
        check(expected.matches(text)) { "Model did not pass the synthetic test." }
        return text
    }
    fun runSmoke(model: File): Boolean = runCatching { fixture(model, 0); true }.getOrDefault(false)
    fun cancel() { if (available) nativeCancel() }
}
