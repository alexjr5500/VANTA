package com.vanta.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import com.google.firebase.messaging.RemoteMessage

/** All call alerts share one stable tag per call, including terminal events. */
internal object VantaCallNotifications {
    const val CHANNEL = "vanta_incoming_calls"
    const val EXTRA_CALL_ID = "vanta_native_call_id"
    private const val TAG_PREFIX = "vanta-call-"
    private const val NOTIFICATION_ID = 17
    private const val RING_WINDOW = 90_000L
    private const val TOMBSTONE_WINDOW = 180_000L
    private val idPattern = Regex("^[A-Za-z0-9_-]{1,200}$")
    private val resolutions = setOf("call_cancelled", "call_answered", "call_declined", "call_ended", "missed_call")

    fun createChannel(context: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val manager = context.getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL) != null) return
        val channel = NotificationChannel(CHANNEL, "Incoming calls", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "VANTA voice and video call alerts"
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 400, 200, 400, 200, 400)
            setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build())
        }
        manager.createNotificationChannel(channel)
    }

    private fun history(context: Context) = context.getSharedPreferences("vanta_call_resolution", Context.MODE_PRIVATE)

    /** A terminal event that arrives before its incoming push must win. */
    @Synchronized
    fun dismiss(context: Context, callId: String) {
        if (!idPattern.matches(callId)) return
        val now = System.currentTimeMillis()
        val prefs = history(context)
        val edit = prefs.edit()
        prefs.all.forEach { (id, expiry) ->
            if (expiry !is Long || expiry <= now) edit.remove(id)
        }
        edit.putLong(callId, now + TOMBSTONE_WINDOW).commit()
        NotificationManagerCompat.from(context).cancel(TAG_PREFIX + callId, NOTIFICATION_ID)
    }

    /** Returns true for incoming/terminal events that must not become generic alerts. */
    @Synchronized
    fun handle(context: Context, message: RemoteMessage): Boolean {
        val data = message.data
        val type = data["type"] ?: return false
        if (type != "incoming_call" && type !in resolutions) return false
        val callId = data["callId"]?.takeIf(idPattern::matches) ?: return true
        if (type in resolutions) {
            dismiss(context, callId)
            // Missed calls remain a normal notification, not a ringing alert.
            return type != "missed_call"
        }

        val conversation = data["conversationId"]?.takeIf(idPattern::matches) ?: return true
        val caller = data["callerId"]?.takeIf(idPattern::matches) ?: return true
        val now = System.currentTimeMillis()
        if (history(context).getLong(callId, 0L) > now) return true
        // FCM sentTime is retained across delayed delivery. Never restart a full
        // ring interval after the call has already expired on the server.
        val deadline = data["expiresAt"]?.toLongOrNull()?.takeIf { it > 0 }
            ?: message.sentTime.takeIf { it > 0 }?.plus(RING_WINDOW)
            ?: return true
        val remaining = (deadline - now).coerceAtMost(RING_WINDOW)
        if (remaining <= 0) return true

        createChannel(context)
        val name = data["callerName"]?.trim()?.take(80)?.takeIf { it.isNotEmpty() } ?: "VANTA caller"
        val video = data["callType"].equals("video", ignoreCase = true)
        val callType = if (video) "video" else "voice"

        fun actionIntent(action: String): PendingIntent {
            val route = Uri.Builder().path("/chat")
                .appendQueryParameter("vantaCall", action)
                .appendQueryParameter("callId", callId)
                .appendQueryParameter("conversation", conversation)
                .appendQueryParameter("caller", caller)
                .appendQueryParameter("type", callType)
                .appendQueryParameter("name", name)
                .build().toString()
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                setAction("com.vanta.app.CALL_" + action.uppercase())
                setData(Uri.Builder().scheme("vanta-call").authority(callId).appendPath(action).build())
                putExtra(VantaFirebaseMessagingService.EXTRA_NOTIFICATION_ROUTE, route)
                putExtra(EXTRA_CALL_ID, callId)
                message.data["vantaRecipient"]?.let { putExtra(VantaFirebaseMessagingService.EXTRA_NOTIFICATION_OWNER, it) }
            }
            return PendingIntent.getActivity(context, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }

        val answer = actionIntent("answer")
        val decline = actionIntent("decline")
        val publicAlert = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_vanta_notification)
            .setContentTitle("Incoming VANTA call")
            .setContentText("Unlock to view caller details")
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .build()
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_vanta_notification)
            .setContentTitle(name)
            .setContentText(if (video) "Incoming video call" else "Incoming voice call")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicAlert)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setTimeoutAfter(remaining)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(
                Person.Builder().setName(name).setImportant(true).build(), decline, answer
            ).setIsVideo(video))
            .apply {
                if (Build.VERSION.SDK_INT < 26) {
                    setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
                    setVibrate(longArrayOf(0, 400, 200, 400, 200, 400))
                }
            }
            .build()
        // Let the notification framework manage ringing, silence, DND and
        // channel preferences; no unrestricted background media playback.
        notification.flags = notification.flags or Notification.FLAG_INSISTENT
        runCatching {
            NotificationManagerCompat.from(context).notify(TAG_PREFIX + callId, NOTIFICATION_ID, notification)
        }
        // Android 7 has no OS notification timeout. Best-effort process-local
        // cleanup complements terminal pushes on those older devices.
        if (Build.VERSION.SDK_INT < 26) {
            Handler(Looper.getMainLooper()).postDelayed({
                dismiss(context.applicationContext, callId)
            }, remaining)
        }
        return true
    }
}
