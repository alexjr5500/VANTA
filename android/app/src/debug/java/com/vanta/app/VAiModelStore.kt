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

/** App-private, version-pinned model storage. No arbitrary native model paths. */
internal class VAiModelStore(private val context: Context) {
    companion object {
        const val NAME = "Qwen3-0.6B-Q8_0.gguf"
        const val SHA256 = "9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031"
        const val SOURCE = "https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/23749fefcc72300e3a2ad315e1317431b06b590a/Qwen3-0.6B-Q8_0.gguf"
        const val MAX_BYTES = 650_000_000L
        const val DISK_REQUIRED = 850_000_000L
        private val lock = Any()
    }
    private val directory = File(context.noBackupFilesDir, "vai-models")
    private val model = File(directory, NAME)
    private val partial = File(directory, "$NAME.part")

    data class Compatibility(val supported: Boolean, val totalRam: Long, val freeStorage: Long)
    fun compatibility(): Compatibility {
        val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val info = ActivityManager.MemoryInfo().also(manager::getMemoryInfo)
        val free = StatFs(context.noBackupFilesDir.absolutePath).availableBytes
        val supported = Build.SUPPORTED_64_BIT_ABIS.contains("arm64-v8a") &&
            !manager.isLowRamDevice && info.totalMem >= 2_500_000_000L
        return Compatibility(supported, info.totalMem, free)
    }

    private fun digest(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(128 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                md.update(buffer, 0, count)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it.toInt() and 255) }
    }
    fun verifiedFile(): File? = synchronized(lock) {
        model.takeIf { it.isFile && it.length() in 1..MAX_BYTES && digest(it) == SHA256 }
    }
    fun <T> withVerifiedModel(block: (File) -> T): T = synchronized(lock) {
        val file = verifiedFile() ?: error("No verified model installed.")
        block(file)
    }
    fun remove(): Boolean = synchronized(lock) {
        partial.delete()
        !model.exists() || model.delete()
    }

    /** Import from a user-selected stream. Never trust filename or MIME type. */
    fun install(input: InputStream, cancelled: AtomicBoolean, progress: (Long) -> Unit): File = synchronized(lock) {
        val device = compatibility()
        check(device.supported) { "Device is not supported by the initial model profile." }
        check(device.freeStorage >= DISK_REQUIRED) { "Not enough available storage." }
        check(directory.isDirectory || directory.mkdirs())
        partial.delete()
        var written = 0L
        val md = MessageDigest.getInstance("SHA-256")
        try {
            input.use { source ->
                FileOutputStream(partial).use { out ->
                    val bytes = ByteArray(128 * 1024)
                    while (true) {
                        check(!cancelled.get()) { "Model import cancelled." }
                        val count = source.read(bytes)
                        if (count < 0) break
                        written += count
                        check(written <= MAX_BYTES) { "Model exceeds the approved size." }
                        md.update(bytes, 0, count)
                        out.write(bytes, 0, count)
                        progress(written)
                    }
                    out.fd.sync()
                }
            }
            check(!cancelled.get()) { "Model import cancelled." }
            check(written > 0 && md.digest().joinToString("") { "%02x".format(it.toInt() and 255) } == SHA256) {
                "Model checksum mismatch. Only the approved Qwen model can be installed."
            }
            check(partial.renameTo(model)) { "Unable to install model." }
            model
        } finally {
            partial.delete()
        }
    }
}
