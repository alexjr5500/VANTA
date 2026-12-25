"""Patch a disposable checkout's existing loopback-only QA build, never release code."""
from pathlib import Path

path = Path("android/app/src/main/java/com/vanta/app/MainActivity.kt")
text = path.read_text()
replacements = [
    (
        "private fun createWebView(): WebView {\n        return WebView(this).apply {",
        "private fun createWebView(): WebView {\n"
        "        if (BuildConfig.DEBUG && BuildConfig.AGE_REVIEW_LOCAL_QA) WebView.setWebContentsDebuggingEnabled(true)\n"
        "        return WebView(this).apply {",
    ),
    (
        "private fun publishNativeFcmToken(tokenOverride: String? = null) {\n"
        "        if (BuildConfig.DEBUG && BuildConfig.AGE_REVIEW_LOCAL_QA) return",
        "private fun publishNativeFcmToken(tokenOverride: String? = null) {",
    ),
    (
        "val token = tokenOverride ?: getSharedPreferences(VantaFirebaseMessagingService.PREFS, MODE_PRIVATE)",
        'val token = if (BuildConfig.DEBUG && BuildConfig.AGE_REVIEW_LOCAL_QA) "synthetic-notification-qa-fcm-token" else tokenOverride ?: getSharedPreferences(VantaFirebaseMessagingService.PREFS, MODE_PRIVATE)',
    ),
    (
        'put("ownerSafeDelivery", !FirebaseMessaging.getInstance().isNotificationDelegationEnabled())',
        'put("ownerSafeDelivery", (BuildConfig.DEBUG && BuildConfig.AGE_REVIEW_LOCAL_QA) || !FirebaseMessaging.getInstance().isNotificationDelegationEnabled())',
    ),
]
for old, new in replacements:
    assert text.count(old) == 1, f"QA patch no longer matches candidate: {old[:80]}"
    text = text.replace(old, new)
path.write_text(text)
print("QA-only: synthetic token and WebView debugging; actual permission state and bridge remain unchanged.")
