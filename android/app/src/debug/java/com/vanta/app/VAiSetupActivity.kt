package com.vanta.app

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.net.ConnectivityManager
import android.content.Context
import android.os.SystemClock
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.ScrollView
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** Debug-only local model setup; no prompts or authentication tokens accepted. */
class VAiSetupActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val cancelled = AtomicBoolean(false)
    private lateinit var status: TextView
    private lateinit var importButton: Button
    private lateinit var deleteButton: Button
    private lateinit var downloadButton: Button
    private lateinit var smokeButton: Button
    private val store by lazy { VAiModelStore(applicationContext) }
    private var busy = false
    private var supported = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(32, 48, 32, 32)
        }
        val title = TextView(this).apply { text = "V-Ai • On-device setup"; textSize = 24f }
        body.addView(title)
        body.addView(TextView(this).apply {
            text = "Experimental setup only. Qwen3-0.6B (639 MB, Apache 2.0). The model is downloaded once and imported into private storage. A fixed synthetic offline inference test is available only in native prototype builds. Public chat is not enabled."
            textSize = 16f
        })
        status = TextView(this).apply { textSize = 16f }
        body.addView(status)
        downloadButton = Button(this).apply {
            text = "Download approved model"
            setOnClickListener {
                AlertDialog.Builder(this@VAiSetupActivity)
                    .setMessage("Open the official Qwen download in your browser? This uses approximately 639 MB of data.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Download") { _, _ ->
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(VAiModelStore.SOURCE))) }
                            .onFailure { status.text = "No browser available." }
                    }.show()
            }
        }
        body.addView(downloadButton)
        importButton = Button(this).apply {
            text = "Import downloaded model"
            setOnClickListener {
                startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    type = "application/octet-stream"
                    addCategory(Intent.CATEGORY_OPENABLE)
                }, 71)
            }
        }
        body.addView(importButton)
        deleteButton = Button(this).apply {
            text = "Delete installed model"
            setOnClickListener {
                AlertDialog.Builder(this@VAiSetupActivity).setMessage("Remove the installed local model?")
                    .setNegativeButton("Cancel",null).setPositiveButton("Delete") { _, _ ->
                        setBusy(true)
                        worker.execute {
                            val ok = runCatching { store.remove() }.getOrDefault(false)
                            publish(if (ok) "Model removed." else "Could not remove model.")
                        }
                    }.show()
            }
        }
        body.addView(deleteButton)
        smokeButton = Button(this).apply {
            text = "Run offline inference test"
            setOnClickListener { runOfflineSmoke() }
        }
        body.addView(smokeButton)
        body.addView(Button(this).apply { text = "Close"; setOnClickListener { finish() } })
        setContentView(ScrollView(this).apply { addView(body) })
        setBusy(true)
        worker.execute {
            val profile = store.compatibility()
            val installed = runCatching { store.verifiedFile() != null }.getOrDefault(false)
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                supported = profile.supported
                status.text = if (!supported) "This device does not meet the initial ARM64/RAM profile."
                    else if (installed) "Verified model installed. Use the offline test in a native prototype build."
                    else "No verified model installed. Available storage: ${profile.freeStorage / 1_000_000} MB."
                setBusy(false)
            }
        }
    }
    private fun setBusy(value: Boolean) {
        busy = value
        downloadButton.isEnabled = !value && supported
        importButton.isEnabled = !value && supported
        deleteButton.isEnabled = !value
        smokeButton.isEnabled = !value && supported && VAiNativeEngine.available
    }
    private fun runOfflineSmoke() {
        val connectivity = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        if (connectivity.activeNetwork != null) { status.text = "Turn off Wi-Fi and mobile data before running the offline test."; return }
        setBusy(true)
        status.text = "Running fixed local inference test…"
        worker.execute {
            val start = SystemClock.elapsedRealtime()
            val passed = runCatching { store.withVerifiedModel { model ->
                check(!cancelled.get())
                VAiNativeEngine.runSmoke(model)
            } }.getOrDefault(false)
            val offline = connectivity.activeNetwork == null
            val elapsed = SystemClock.elapsedRealtime() - start
            publish(if (passed && offline) "Offline inference passed: 2 + 2 = 4 ($elapsed ms including model verification)." else "Offline test did not pass. Check model, device and connectivity.")
        }
    }
    private fun publish(message: String) = runOnUiThread {
        if (!isFinishing && !isDestroyed) { status.text = message; setBusy(false) }
    }
    @Deprecated("Legacy activity result for existing Activity host")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != 71 || resultCode != RESULT_OK || busy || !supported) return
        val uri = data?.data ?: return
        if (uri.scheme != "content") return
        setBusy(true)
        status.text = "Verifying and importing model…"
        worker.execute {
            var last = 0L
            val ok = runCatching {
                val input = contentResolver.openInputStream(uri) ?: error("Cannot open model")
                input.use { stream ->
                    store.install(stream, cancelled) { bytes ->
                        if (bytes - last >= 16_000_000) {
                            last = bytes
                            runOnUiThread { if (!isFinishing && !isDestroyed) status.text = "Imported ${bytes / 1_000_000} MB…" }
                        }
                    }
                }
            }.isSuccess
            publish(if (ok) "Verified model installed. Use the offline test in a native prototype build." else "Import failed: check model, storage and checksum.")
        }
    }
    override fun onDestroy() {
        cancelled.set(true)
        VAiNativeEngine.cancel()
        worker.shutdownNow()
        super.onDestroy()
    }
}
