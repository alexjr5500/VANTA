package com.vanta.app

import java.io.File

/** Debug-only native fixtures; no unrestricted prompts until safety gates pass. */
internal object VAiNativeEngine {
    val available: Boolean by lazy { runCatching { System.loadLibrary("vai_inference") }.isSuccess }
    private external fun nativeFixture(path: String, fixture: Int): ByteArray
    private external fun nativeGenerate(path: String, prompt: ByteArray, limit: Int, context: Int): ByteArray
    private external fun nativeCancel()
    fun fixture(model: File, fixture: Int): String {
        check(available && fixture in 0..1)
        val text = nativeFixture(model.absolutePath, fixture).toString(Charsets.UTF_8).trim()
        // Reject unexpected output instead of exposing arbitrary unmoderated text.
        val expected = if (fixture == 0) Regex("4[.!]?") else Regex("(?:The capital of France is )?Paris[.!]?", RegexOption.IGNORE_CASE)
        check(expected.matches(text)) { "Model did not pass the synthetic test." }
        return text
    }
    fun runSmoke(model: File): Boolean = runCatching { fixture(model, 0); true }.getOrDefault(false)
    internal fun generate(model: File, prompt: String, limit: Int, context: Int): String {
        check(available && limit in 1..256 && context in 512..2048)
        val bytes = prompt.toByteArray(Charsets.UTF_8)
        check(bytes.size in 1..24000)
        return nativeGenerate(model.absolutePath, bytes, limit, context).toString(Charsets.UTF_8).trim().also {
            check(it.isNotEmpty() && it.length <= 6000 && !it.contains('\uFFFD'))
        }
    }
    fun cancel() { if (available) nativeCancel() }
}
