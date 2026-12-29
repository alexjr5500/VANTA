package com.vanta.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class VantaFirebaseMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        if (BuildConfig.DEBUG && BuildConfig.MOBILE_SANDBOX_QA) return
        super.onNewToken(token)
        getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_FCM_TOKEN, token)
            .apply()
    }

    // The Firebase SDK can render legacy notification+data messages itself
    // before onMessageReceived. Intercept its incoming intent under the same
    // lock as owner changes. Keep NEW_TOKEN and other SDK events unchanged.
    // This override relies on the pinned Firebase Messaging SDK implementation;
    // compilation and the regression contract must be checked on SDK upgrades.
    override fun handleIntent(intent: Intent) {
        if (BuildConfig.DEBUG && BuildConfig.MOBILE_SANDBOX_QA) return
        if (intent.action != "com.google.android.c2dm.intent.RECEIVE" &&
            intent.action != "com.google.firebase.messaging.RECEIVE_DIRECT_BOOT") {
            super.handleIntent(intent)
            return
        }
        synchronized(OWNER_DISPLAY_LOCK) {
            val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            if (prefs.getBoolean(KEY_OWNER_MODE, false)) {
                val owner = prefs.getString(KEY_ACTIVE_OWNER, null)
                if (!allowsManagedDelivery(owner, intent.getStringExtra("vantaRecipient"))) return
                // Even an owner-matching message must use our own renderer.
                // An unexpected notification payload cannot use the SDK path.
                if (intent.getStringExtra("gcm.n.e") == "1" ||
                    intent.getStringExtra("gcm.notification.e") == "1") return
            } else if (intent.hasExtra("vantaRecipient")) {
                return
            }
            super.handleIntent(intent)
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        if (BuildConfig.DEBUG && BuildConfig.MOBILE_SANDBOX_QA) return
        super.onMessageReceived(message)
        synchronized(OWNER_DISPLAY_LOCK) {
            displayForCurrentOwner(message)
        }
    }

    private fun displayForCurrentOwner(message: RemoteMessage) {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        // Owner-aware mode is opt-in from the trusted WebView. Legacy
        // notification+data messages cannot be accepted in this mode.
        if (prefs.getBoolean(KEY_OWNER_MODE, false)) {
            val owner = prefs.getString(KEY_ACTIVE_OWNER, null)
            if (!allowsManagedDelivery(owner, message.data["vantaRecipient"]) || message.notification != null) return
        } else if (message.data.containsKey("vantaRecipient")) {
            return
        }
        if (VantaCallNotifications.handle(this, message)) return
        val title = message.notification?.title
            ?: message.data["title"]
            ?: "VANTA"
        val body = message.notification?.body
            ?: message.data["body"]
            ?: "You have a new notification."
        val route = when (message.data["type"]) {
            "chat_request" -> "/chat/requests"
            "delegation_invite" -> "/settings/security/delegation"
            else -> message.data["route"] ?: message.data["url"] ?: "/notifications"
        }

        createNotificationChannel()
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(EXTRA_NOTIFICATION_ROUTE, route)
            message.data["vantaRecipient"]?.let { putExtra(EXTRA_NOTIFICATION_OWNER, it) }
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            (message.messageId ?: System.currentTimeMillis().toString()).hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notificationTag = message.data["notificationTag"]?.takeIf {
            it.matches(Regex("^vanta-(chat|event)-[a-f0-9]{64}$"))
        }
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_vanta_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()
        runCatching {
            val manager = NotificationManagerCompat.from(this)
            if (notificationTag != null) {
                // Firebase's background renderer uses the supplied tag and id 0.
                manager.notify(notificationTag, 0, notification)
            } else {
                manager.notify((message.messageId ?: System.currentTimeMillis().toString()).hashCode(), notification)
            }
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "VANTA notifications", NotificationManager.IMPORTANCE_HIGH)
            )
        }
    }

    companion object {
        internal fun allowsManagedDelivery(owner: String?, recipient: String?): Boolean = !owner.isNullOrBlank() && owner == recipient
        const val PREFS = "vanta_native_push"
        const val KEY_FCM_TOKEN = "fcm_token"
        // Shared by receiver and the trusted WebView bridge: an old notification
        // cannot be posted after the new owner fence has cancelled its alerts.
        internal val OWNER_DISPLAY_LOCK = Any()
        const val KEY_OWNER_MODE = "owner_mode"
        const val KEY_ACTIVE_OWNER = "active_owner"
        const val EXTRA_NOTIFICATION_OWNER = "vanta_notification_owner"
        const val EXTRA_NOTIFICATION_ROUTE = "vanta_notification_route"
        const val CHANNEL_ID = "vanta_notifications"
    }
}
