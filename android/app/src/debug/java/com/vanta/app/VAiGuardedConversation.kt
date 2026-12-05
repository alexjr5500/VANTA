package com.vanta.app

import android.content.Context
import android.net.ConnectivityManager
import java.util.concurrent.atomic.AtomicBoolean

/** Serialized, fail-closed pre/post moderation. Internal debug build only. */
internal class VAiGuardedConversation(private val context: Context) {
    fun reply(model: VAiModel, history: List<VAiTurn>, cancelled: AtomicBoolean): String {
        require(VAiModels.all.contains(model))
        val turns = VAiSafety.bounded(history)
        val network = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        fun checkLocal() {
            check(!cancelled.get() && network.activeNetwork == null)
            val memory = context.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager
            val info = android.app.ActivityManager.MemoryInfo().also(memory::getMemoryInfo)
            check(!info.lowMemory)
            if (android.os.Build.VERSION.SDK_INT >= 29) {
                val power = context.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
                check(power.currentThermalStatus < android.os.PowerManager.THERMAL_STATUS_SEVERE)
            }
        }
        checkLocal()
        val guard = VAiModelStore(context,VAiModels.guard)
        val chat = VAiModelStore(context,model)
        check(guard.compatibility().supported && chat.compatibility().supported)
        if (model.id == "lite" && chat.verifiedFile() == null) chat.installBundled(cancelled) {}
        // A missing, damaged or non-responsive safety model blocks free-form chat.
        val pre = guard.withVerifiedModel {
            checkLocal()
            VAiNativeEngine.generate(it, VAiSafety.guardPrompt(turns), 96, 2048)
        }
        checkLocal()
        check(VAiSafety.approved(pre,false)) { "Safety check did not approve the request." }
        // Exact calculation is a tool, not a synthetic model answer. All
        // requests and outputs still pass the guard above and below.
        val answer = VAiArithmetic.answer(turns.last().content) ?: chat.withVerifiedModel {
            checkLocal()
            VAiNativeEngine.generate(it, VAiSafety.chatPrompt(turns,model.id=="advanced"), 128, if (model.id == "lite") 1024 else 1536)
        }
        checkLocal()
        check(VAiSafety.validText(answer)) { "Invalid local answer." }
        val post = guard.withVerifiedModel {
            checkLocal()
            VAiNativeEngine.generate(it, VAiSafety.guardPrompt(turns,answer),96,2048)
        }
        checkLocal()
        check(VAiSafety.approved(post,true)) { "Safety check did not approve the response." }
        return answer
    }
}
