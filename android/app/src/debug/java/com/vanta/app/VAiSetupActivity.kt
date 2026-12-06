package com.vanta.app

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.net.ConnectivityManager
import android.os.Bundle
import android.os.SystemClock
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.ScrollView
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** Internal V-Ai model panel, opened only from the V-Ai page. */
class VAiSetupActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val cancelled = AtomicBoolean(false)
    private lateinit var status: TextView
    private lateinit var body: LinearLayout
    private val controls = mutableListOf<Button>()
    private var busy = false
    private fun button(label: String, action: () -> Unit) {
        val b = Button(this).apply { text = label; setOnClickListener { if (!busy) action() } }
        controls.add(b)
        body.addView(b)
    }
    private fun line(text: String) {
        body.addView(TextView(this).apply { this.text = text; textSize = 16f })
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(32,48,32,32) }
        line("V-Ai • On-device models")
        line("Internal test only. Public AI chat is not connected to these models yet.")
        status = TextView(this).apply { textSize = 16f }
        body.addView(status)
        line("Basic • Built-in VANTA help • No model download")
        button("V-Ai Basic help") {
            AlertDialog.Builder(this).setTitle("V-Ai Basic")
                .setItems(arrayOf("What is VANTA?", "Privacy", "Creator Studio")) { _, index ->
                    status.text = listOf("VANTA is a social and creator platform. Use Discover to explore.",
                        "Manage your AI preferences in Privacy Center.",
                        "Open Creator Studio for available creator tools.")[index]
                }.setNegativeButton("Close",null).show()
        }
        line("Lite • 105 MB • Included in native prototype package")
        button("Test V-Ai Lite offline") { smoke(VAiModels.lite) }
        for (spec in listOf(VAiModels.standard, VAiModels.advanced)) {
            val size = if (spec.id == "standard") 271 else 484
            line("${spec.label} • Optional download • $size MB")
            button("Download ${spec.label}") {
                AlertDialog.Builder(this).setTitle("Download ${spec.label}?")
                    .setMessage("Approximately $size MB. Wi-Fi recommended. No download starts without confirmation.")
                    .setNegativeButton("Cancel",null).setPositiveButton("Download") { _, _ ->
                        runTask("Downloading ${spec.label}…") {
                            val store = VAiModelStore(applicationContext,spec)
                            if (store.verifiedFile() == null) store.download(cancelled, ::progress)
                            "${spec.label} is verified and installed."
                        }
                    }.show()
            }
            button("Test ${spec.label} offline") { smoke(spec) }
            button("Delete ${spec.label}") {
                AlertDialog.Builder(this).setMessage("Remove ${spec.label} from this device?")
                    .setNegativeButton("Cancel",null).setPositiveButton("Delete") { _, _ ->
                        runTask("Removing model…") {
                            check(VAiModelStore(applicationContext,spec).remove())
                            "${spec.label} removed."
                        }
                    }.show()
            }
        }
        line("Safety research model • Optional 484 MB • Required for experimental free-form chat")
        button("Install safety model") {
            AlertDialog.Builder(this).setTitle("Download local safety model?")
                .setMessage("Approximately 484 MB, optional for internal testing. No automatic download.")
                .setNegativeButton("Cancel",null).setPositiveButton("Download") { _,_ ->
                    runTask("Preparing safety model…") {
                        val guard = VAiModelStore(applicationContext,VAiModels.guard)
                        if (guard.verifiedFile() == null) guard.download(cancelled, ::progress)
                        "Safety model verified. Disconnect from the network to test."
                    }
                }.show()
        }
        button("Delete safety model") {
            AlertDialog.Builder(this).setMessage("Remove the optional safety model?")
                .setNegativeButton("Cancel",null).setPositiveButton("Delete") { _,_ ->
                    runTask("Removing safety model…") {
                        check(VAiModelStore(applicationContext,VAiModels.guard).remove())
                        "Safety model removed. Free-form chat is unavailable."
                    }
                }.show()
        }
        button("Open offline research chat") {
            startActivity(android.content.Intent(this,VAiOfflineActivity::class.java))
        }
        body.addView(Button(this).apply { text = "Back to V-Ai"; setOnClickListener { finish() } })
        setContentView(ScrollView(this).apply { addView(body) })
        // No model download or extraction at VANTA startup; first opening this page
        // prepares the bundled asset from the installed APK, without any network.
        runTask("Checking Lite package…") {
            val store = VAiModelStore(applicationContext, VAiModels.lite)
            when {
                !store.compatibility().supported -> "Local inference is not supported on this device profile. Basic help remains available."
                store.verifiedFile() != null -> "Lite is ready for an offline test."
                store.hasBundledLite() -> { store.installBundled(cancelled, ::progress); "Bundled Lite verified and ready." }
                else -> "Lite is absent from this non-native test build."
            }
        }
    }
    private var lastProgress = 0L
    private fun progress(bytes: Long) {
        if (bytes - lastProgress >= 4_000_000) {
            lastProgress = bytes
            runOnUiThread { if (!isFinishing && !isDestroyed) status.text = "Preparing model: ${bytes/1_000_000} MB…" }
        }
    }
    private fun runTask(message: String, task: () -> String) {
        if (busy || isFinishing || isDestroyed) return
        busy = true; lastProgress = 0L
        controls.forEach { it.isEnabled = false }
        status.text = message
        worker.execute {
            val result = runCatching(task).getOrElse { "Model operation failed. Check device, storage, connectivity or integrity." }
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    status.text = result
                    busy = false
                    controls.forEach { it.isEnabled = true }
                }
            }
        }
    }
    private fun smoke(spec: VAiModel) {
        val connectivity = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        if (connectivity.activeNetwork != null) { status.text = "Turn off Wi-Fi and mobile data before testing."; return }
        runTask("Running fixed local test…") {
            check(VAiNativeEngine.available)
            val start = SystemClock.elapsedRealtime()
            val pass = VAiModelStore(applicationContext,spec).withVerifiedModel { model ->
                check(!cancelled.get())
                VAiNativeEngine.runSmoke(model)
            }
            check(pass && connectivity.activeNetwork == null)
            "Offline inference passed: 2 + 2 = 4 (${SystemClock.elapsedRealtime()-start} ms including verification)."
        }
    }
    override fun onDestroy() {
        cancelled.set(true)
        VAiNativeEngine.cancel()
        worker.shutdownNow()
        super.onDestroy()
    }
}
