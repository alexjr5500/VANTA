package com.vanta.app

import android.content.Context
import android.app.ActivityManager
import android.os.Build
import android.os.StatFs
import java.io.File
import java.io.InputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import java.net.URL
import javax.net.ssl.HttpsURLConnection

internal class VAiModelStore(private val context: Context, private val spec: VAiModel) {
    companion object { private val lock = Any() }
    private val directory = File(context.noBackupFilesDir, "vai-models")
    private val model = File(directory, spec.name)
    private val partial = File(directory, "${spec.name}.part")
    data class Compatibility(val supported: Boolean, val freeStorage: Long)
    fun compatibility(): Compatibility {
        val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val info = ActivityManager.MemoryInfo().also(manager::getMemoryInfo)
        val requiredRam = if (spec.id == "lite") 1_500_000_000L else 2_500_000_000L
        return Compatibility(Build.SUPPORTED_64_BIT_ABIS.contains("arm64-v8a") &&
            !manager.isLowRamDevice && !info.lowMemory && info.totalMem >= requiredRam &&
            info.availMem >= if (spec.id == "lite") 350_000_000L else 750_000_000L,
            StatFs(context.noBackupFilesDir.absolutePath).availableBytes)
    }
    private fun digest(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(128 * 1024)
            while (true) { val n = input.read(buffer); if (n < 0) break; md.update(buffer, 0, n) }
        }
        return md.digest().joinToString("") { "%02x".format(it.toInt() and 255) }
    }
    fun verifiedFile(): File? = synchronized(lock) {
        model.takeIf { it.isFile && it.length() in 1..spec.maxBytes && digest(it) == spec.sha256 }
    }
    fun <T> withVerifiedModel(block: (File) -> T): T = synchronized(lock) {
        block(verifiedFile() ?: error("No verified model installed."))
    }
    fun remove(): Boolean = synchronized(lock) {
        partial.delete()
        !model.exists() || model.delete()
    }
    fun hasBundledLite(): Boolean = spec.id == "lite" && runCatching {
        context.assets.list("vai")?.contains(spec.name) == true
    }.getOrDefault(false)
    fun installBundled(cancelled: AtomicBoolean, progress: (Long) -> Unit): File {
        check(hasBundledLite())
        return context.assets.open("vai/${spec.name}").use { install(it, cancelled, progress) }
    }
    // Only fixed catalog URLs and known model CDNs, no cookies, tokens or prompts.
    fun download(cancelled: AtomicBoolean, progress: (Long) -> Unit): File {
        check(spec.id != "lite") { "Lite is installed with the app." }
        var url = URL(spec.url)
        repeat(6) {
            check(!cancelled.get())
            val host = url.host.lowercase()
            check(url.protocol == "https" && url.userInfo == null && (url.port == -1 || url.port == 443) &&
                (host == "huggingface.co" || host == "cdn-lfs.huggingface.co" ||
                 host == "cdn-lfs-us-1.huggingface.co" || host == "cdn-lfs.hf.co" ||
                 host == "cas-bridge.xethub.hf.co"))
            val conn = url.openConnection() as HttpsURLConnection
            try {
                conn.instanceFollowRedirects = false
                conn.connectTimeout = 15000
                conn.readTimeout = 15000
                when (conn.responseCode) {
                    200 -> return conn.inputStream.use { install(it, cancelled, progress) }
                    301, 302, 303, 307, 308 -> url = URL(url, conn.getHeaderField("Location") ?: error("Redirect missing"))
                    else -> error("Model download failed")
                }
            } finally { conn.disconnect() }
        }
        error("Too many redirects")
    }
    private fun install(input: InputStream, cancelled: AtomicBoolean, progress: (Long) -> Unit): File = synchronized(lock) {
        val device = compatibility()
        check(device.supported && device.freeStorage >= spec.maxBytes + 100_000_000L)
        check(directory.isDirectory || directory.mkdirs())
        partial.delete()
        var written = 0L
        val md = MessageDigest.getInstance("SHA-256")
        try {
            FileOutputStream(partial).use { out ->
                val bytes = ByteArray(128 * 1024)
                while (true) {
                    check(!cancelled.get())
                    val count = input.read(bytes)
                    if (count < 0) break
                    if (count == 0) continue
                    written += count
                    check(written <= spec.maxBytes)
                    md.update(bytes, 0, count)
                    out.write(bytes, 0, count)
                    progress(written)
                }
                out.fd.sync()
            }
            check(!cancelled.get() && written > 0 && md.digest().joinToString("") { "%02x".format(it.toInt() and 255) } == spec.sha256)
            check(partial.renameTo(model))
            model
        } finally { partial.delete() }
    }
}
