package com.vanta.app

import android.app.Activity
import android.net.ConnectivityManager
import android.content.Context
import android.os.SystemClock
import androidx.webkit.JavaScriptReplyProxy
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** Internal local chat transport. Only fixture IDs, not arbitrary prompts. */
internal class VAiLocalChat(private val activity: Activity) {
    private val worker = Executors.newSingleThreadExecutor()
    private var active: Request? = null
    private var closed = false
    private data class Request(val id: String, val cancelled: AtomicBoolean = AtomicBoolean(false))
    val available: Boolean get() = !closed && VAiNativeEngine.available
    fun receive(raw: String?, reply: JavaScriptReplyProxy, valid: () -> Boolean) {
        if (closed || !valid() || raw == null || raw.length > 1024) return
        val data = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val id = data.optString("id")
        if (!Regex("[a-f0-9-]{36}").matches(id)) return
        fun respond(text: String?, error: String?) {
            if (!closed && valid()) runCatching {
                reply.postMessage(JSONObject().put("id",id).apply {
                    if (text != null) put("text",text)
                    else put("error",error ?: "Local test failed.")
                }.toString())
            }
        }
        if (data.optString("action") == "cancel") {
            if (active?.id == id) cancel()
            return
        }
        if (data.optString("action") != "fixture") { respond(null,"Unknown local operation."); return }
        val model = VAiModels.all.firstOrNull { it.id == data.optString("model") }
        val fixture = data.optInt("fixture",-1)
        if (model == null || fixture !in 0..1) { respond(null,"Only approved synthetic test questions are supported."); return }
        if (!available || active != null) { respond(null,"Local engine unavailable or busy."); return }
        val network = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        if (network.activeNetwork != null) { respond(null,"Turn off Wi-Fi and mobile data to verify offline inference."); return }
        val request = Request(id)
        active = request
        worker.execute {
            val result = runCatching {
                check(!request.cancelled.get())
                val store = VAiModelStore(activity.applicationContext,model)
                check(store.compatibility().supported)
                if (model.id == "lite" && store.verifiedFile() == null) store.installBundled(request.cancelled) {}
                val text = store.withVerifiedModel { file ->
                    check(!request.cancelled.get() && network.activeNetwork == null)
                    VAiNativeEngine.fixture(file,fixture)
                }
                check(!request.cancelled.get() && network.activeNetwork == null)
                text
            }
            activity.runOnUiThread {
                if (active === request) {
                    active = null
                    if (!request.cancelled.get()) respond(result.getOrNull(), "Local test failed. Check the model, storage and offline connection.")
                }
            }
        }
    }
    fun cancel() {
        active?.let { it.cancelled.set(true); VAiNativeEngine.cancel() }
    }
    fun close() { cancel(); closed = true; worker.shutdownNow() }
}
