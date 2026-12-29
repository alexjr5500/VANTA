package com.vanta.app

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import androidx.browser.customtabs.CustomTabsIntent
import android.app.Activity
import android.app.usage.StorageStatsManager
import android.os.storage.StorageManager
import android.app.Dialog
import android.Manifest
import android.content.pm.PackageManager
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.ClipData
import android.content.Intent
import android.content.Context
import android.location.Location
import android.location.LocationManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.StatFs
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.net.http.SslError
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import com.google.firebase.messaging.FirebaseMessaging
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import java.util.UUID
import org.json.JSONObject

/**
 * Hosted VANTA WebView shell with a native, unified Camera / Photos / Files picker.
 *
 * The only JavaScript bridge is a nonce-gated native share-sheet action restricted
 * to the trusted VANTA origin. Existing HTML file inputs are routed through
 * WebChromeClient.onShowFileChooser, then selected content URIs return to the
 * original upload input. Authentication and uploads remain in VANTA.
 */
class MainActivity : Activity() {
    private lateinit var webView: WebView
    private var chatEdgeToEdge = false
    private var reelsEdgeToEdge = false
    private var globalEdgeToEdge = false
    private var globalBarsLight = false
    private var chatBarsLight = false
    private var lastTrustedUrl: String = VANTA_ORIGIN
    private var lastRendererRecoveryMs: Long? = null
    private var recoveryPanel: View? = null
    private var connectionLoadGeneration = 0L
    private var connectionLoadUrl: String? = null
    private val connectionHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var connectionDeadline: Runnable? = null
    private var pickerInFlight = false
    private var cacheConfirmation: Dialog? = null
    private var destroying = false
    private var nativeBackInFlight = false
    private var nativeBackRequest = 0L
    private val nativeShareNonce = UUID.randomUUID().toString()
    private val nativeSettingsNonce = UUID.randomUUID().toString()
    private val nativeSettings by lazy { getSharedPreferences("vanta_native_settings", MODE_PRIVATE) }
    private val nativeGallery by lazy { NativeStatusGallery(this, VANTA_ORIGIN) }
    @Volatile private var galleryPageTrusted = false
    private var pendingFileCallback: android.webkit.ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var acceptedFileTypes: Array<String> = emptyArray()
    private var pendingGeolocationCallback: android.webkit.GeolocationPermissions.Callback? = null
    private var pendingGeolocationOrigin: String? = null
    private val nativeLocationNonce = UUID.randomUUID().toString()
    private var pendingNativeLocationId: String? = null
    // Overlapping getUserMedia calls (camera and mic) arrive as separate
    // PermissionRequests. They are queued and resolved together; none is denied
    // just because another arrived while the Android prompt was showing.
    private val pendingWebPermissions = mutableListOf<android.webkit.PermissionRequest>()
    private var webPermissionsAsked: Set<String> = emptySet()
    private var notificationPermissionInFlight = false

    companion object {
        // Only the configured frontend gets native bridge access.
        private val VANTA_ORIGIN: String
            get() = BuildConfig.VANTA_ORIGIN
        private val VANTA_HOSTS = setOfNotNull(Uri.parse(BuildConfig.VANTA_ORIGIN).host)
        private const val RAILWAY_ORIGIN = "https://vanta-frontend-production-26cc360d.up.railway.app"
        private const val WEBVIEW_ORIGIN_STATE = "vanta.webview.origin"
        private const val CONNECTION_TIMEOUT_MS = 25_000L
        private const val STATUS_MEDIA_PICKER = "application/x-vanta-status-picker"
        private const val REEL_VIDEO_PICKER = "video/x-vanta-reel-picker"
        private const val REEL_CAMERA_PERMISSION_REQUEST = 4113
        private const val FILE_CHOOSER_REQUEST = 4107
        private const val CAMERA_REQUEST = 4108
        private const val CAMERA_URI_STATE = "vanta.pending.camera.uri"
        private const val LOCATION_PERMISSION_REQUEST = 4109
        private const val WEB_MEDIA_PERMISSION_REQUEST = 4110
        private const val NOTIFICATION_PERMISSION_REQUEST = 4111
        private const val NOTIFICATION_PERMISSION_ASKED = "notification_permission_asked"
        private const val STATUS_GALLERY_PERMISSION_REQUEST = 4112
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Android 15 enforces transparent system bars for edge-to-edge apps.
        // Keep the window/decor surface opaque so the status-bar region always
        // resolves to VANTA slate instead of exposing the dark window fallback.
        window.decorView.setBackgroundColor(Color.rgb(31, 38, 48))
        // Android 15+ enforces edge-to-edge for apps targeting API 35+.
        // Explicitly receive system-bar insets and apply them to the WebView
        // host so full-screen web routes (notably Reels) cannot occupy the
        // gesture or three-button navigation area.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility =
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        window.statusBarColor = Color.rgb(31, 38, 48)
        window.navigationBarColor = Color.rgb(31, 38, 48)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
            window.isStatusBarContrastEnforced = false
        }
        CookieManager.getInstance().setAcceptCookie(true)

        pendingCameraUri = savedInstanceState?.getString(CAMERA_URI_STATE)?.let(Uri::parse)

        webView = createWebView()

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.rgb(31, 38, 48))
            addView(webView)
            setOnApplyWindowInsetsListener { view, insets ->
                val left: Int
                val top: Int
                val right: Int
                val bottom: Int
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                    left = bars.left
                    top = bars.top
                    right = bars.right
                    bottom = bars.bottom
                } else {
                    @Suppress("DEPRECATION")
                    run {
                        val cutout = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) insets.displayCutout else null
                        left = maxOf(insets.systemWindowInsetLeft, cutout?.safeInsetLeft ?: 0)
                        top = maxOf(insets.systemWindowInsetTop, cutout?.safeInsetTop ?: 0)
                        right = maxOf(insets.systemWindowInsetRight, cutout?.safeInsetRight ?: 0)
                        bottom = maxOf(insets.systemWindowInsetBottom, cutout?.safeInsetBottom ?: 0)
                    }
                }
                // Opt-in surfaces own vertical insets in their web layout. Keep
                // side protection native-owned and preserve legacy routes.
                val edge = globalEdgeToEdge || chatEdgeToEdge || reelsEdgeToEdge
                val hostTop = if (edge) 0 else top
                val hostBottom = if (edge) 0 else bottom
                if (view.paddingLeft != left || view.paddingTop != hostTop ||
                    view.paddingRight != right || view.paddingBottom != hostBottom) {
                    view.setPadding(left, hostTop, right, hostBottom)
                }
                val keyboardVisible = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
                    insets.isVisible(WindowInsets.Type.ime())
                if (chatEdgeToEdge || reelsEdgeToEdge || globalEdgeToEdge) {
                    // Legacy systemWindowInsetBottom can include the IME. The
                    // stable inset represents the navigation bar instead.
                    @Suppress("DEPRECATION")
                    val reelBottom = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        if (keyboardVisible) 0 else bottom
                    } else {
                        if (bottom > insets.stableInsetBottom) 0 else insets.stableInsetBottom
                    }
                    if (globalEdgeToEdge) publishGlobalInsets(top, reelBottom)
                    if (chatEdgeToEdge) publishChatInsets(top, reelBottom)
                    if (reelsEdgeToEdge) publishReelsInsets(top, reelBottom)
                }
                insets
            }
        }
        setContentView(root)
        root.requestApplyInsets()

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        if (savedInstanceState == null || savedInstanceState.getString(WEBVIEW_ORIGIN_STATE) != VANTA_ORIGIN) {
            // A notification may cold-start the activity. Honor its validated
            // internal route instead of always opening the homepage.
            val initialRoute = incomingRoute(intent)
            webView.loadUrl(VANTA_ORIGIN + (initialRoute ?: ""))
        } else {
            webView.restoreState(savedInstanceState) ?: webView.loadUrl(VANTA_ORIGIN)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(android.app.NotificationManager::class.java)
            if (manager.getNotificationChannel(VantaFirebaseMessagingService.CHANNEL_ID) == null) {
                manager.createNotificationChannel(android.app.NotificationChannel(
                    VantaFirebaseMessagingService.CHANNEL_ID, "VANTA notifications",
                    android.app.NotificationManager.IMPORTANCE_HIGH
                ))
            }
        }
        VantaCallNotifications.createChannel(this)
        // Notification permission is requested only after an explicit in-app opt-in.
        if (!(BuildConfig.DEBUG && (BuildConfig.AGE_REVIEW_LOCAL_QA || BuildConfig.MOBILE_SANDBOX_QA))) FirebaseMessaging.getInstance().setNotificationDelegationEnabled(false).addOnCompleteListener {
            publishNativeFcmToken()
        }
        if (!(BuildConfig.DEBUG && (BuildConfig.AGE_REVIEW_LOCAL_QA || BuildConfig.MOBILE_SANDBOX_QA))) FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
            getSharedPreferences(VantaFirebaseMessagingService.PREFS, MODE_PRIVATE).edit()
                .putString(VantaFirebaseMessagingService.KEY_FCM_TOKEN, token).apply()
            publishNativeFcmToken(token)
        }
    }

    private var liveAppForeground = false

    private fun publishLiveAppLifecycle() {
        if (!::webView.isInitialized || destroying || !isTrustedPage(webView.url)) return
        val foreground = liveAppForeground
        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('vanta-native-app-lifecycle',{detail:{foreground:$foreground}}));", null)
    }

    override fun onStart() {
        super.onStart()
        liveAppForeground = true
        publishLiveAppLifecycle()
    }

    override fun onStop() {
        liveAppForeground = false
        publishLiveAppLifecycle()
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        // Refresh both the permission and the latest persisted FCM token when
        // returning from Android notification settings or a token rotation.
        if (::webView.isInitialized) publishNativeFcmToken()
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        val route = incomingRoute(intent)
        if (!route.isNullOrBlank() && route.startsWith("/") && !route.startsWith("//")) {
            val target = webView
            target.post {
                if (destroying || isFinishing || target !== webView) return@post
                // A new validated App Link can recover a failed previous navigation.
                if (intent?.action == Intent.ACTION_VIEW) {
                    recoveryPanel?.let { (it.parent as? ViewGroup)?.removeView(it) }
                    recoveryPanel = null
                    target.visibility = View.VISIBLE
                }
                if (recoveryPanel == null) target.loadUrl(VANTA_ORIGIN + route)
            }
        }
    }


    // FCM notification+data messages displayed by Android while the app is
    // backgrounded place their data keys directly in the launcher intent.
    private fun notificationRoute(intent: Intent?): String? {
        val prefs = getSharedPreferences(VantaFirebaseMessagingService.PREFS, MODE_PRIVATE)
        if (prefs.getBoolean(VantaFirebaseMessagingService.KEY_OWNER_MODE, false)) {
            val owner = prefs.getString(VantaFirebaseMessagingService.KEY_ACTIVE_OWNER, null)
            val recipient = intent?.getStringExtra(VantaFirebaseMessagingService.EXTRA_NOTIFICATION_OWNER)
                ?: intent?.getStringExtra("vantaRecipient")
            // Legacy PendingIntents and ownerless call actions are rejected in owner mode.
            if (owner.isNullOrBlank() || recipient != owner) return null
        }
        val route = intent?.getStringExtra(VantaFirebaseMessagingService.EXTRA_NOTIFICATION_ROUTE)
            ?: when (intent?.getStringExtra("type")) {
                "chat_request" -> "/chat/requests"
                "delegation_invite" -> "/settings/security/delegation"
                else -> intent?.getStringExtra("route") ?: intent?.getStringExtra("url")
            }
        val callId = intent?.getStringExtra(VantaCallNotifications.EXTRA_CALL_ID)
        if (callId != null && intent?.action in setOf("com.vanta.app.CALL_ANSWER", "com.vanta.app.CALL_DECLINE")) {
            VantaCallNotifications.dismiss(this, callId)
        }
        return route?.takeIf { it.startsWith("/") && !it.startsWith("//") && !it.contains('\\') && it.none { char -> char.isISOControl() } }
    }

    // ACTION_VIEW cannot fall through to notification extras when its URL is invalid.
    private fun incomingRoute(intent: Intent?): String? =
        if (intent?.action == Intent.ACTION_VIEW) publicLinkRoute(intent) else notificationRoute(intent)

    // Only a validated public path may cross into the configured WebView origin.
    private fun publicLinkRoute(intent: Intent?): String? {
        if (intent?.action != Intent.ACTION_VIEW) return null
        return intent.dataString?.let { PublicAppLink.resolve(it) }
    }

    private fun cancelConnectionDeadline() {
        connectionDeadline?.let { connectionHandler.removeCallbacks(it) }
        connectionDeadline = null
        connectionLoadGeneration++
        connectionLoadUrl = null
    }

    private fun startConnectionDeadline(view: WebView, url: String?) {
        cancelConnectionDeadline()
        if (!isTrustedPage(url) || recoveryPanel != null) return
        connectionLoadUrl = url
        val generation = connectionLoadGeneration
        val deadline = Runnable {
            if (!destroying && !isFinishing && view === webView &&
                generation == connectionLoadGeneration && recoveryPanel == null) {
                showConnectionRecovery(view, "VANTA is taking too long to connect.")
            }
        }
        connectionDeadline = deadline
        connectionHandler.postDelayed(deadline, CONNECTION_TIMEOUT_MS)
    }

    private fun showConnectionRecovery(view: WebView, message: String) {
        if (destroying || isFinishing || view !== webView || recoveryPanel != null) return
        val parent = view.parent as? ViewGroup ?: return
        cancelConnectionDeadline()
        galleryPageTrusted = false
        pendingNativeLocationId = null
        denyAllPendingWebPermissions()
        // Stop loading and hide the failed document. Never inject remote error
        // HTML or accept invalid TLS certificates into the privileged WebView.
        view.visibility = View.INVISIBLE
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(24), dp(24), dp(24), dp(24))
            setBackgroundColor(Color.rgb(31, 38, 48))
            addView(TextView(this@MainActivity).apply {
                text = "Unable to connect to VANTA"
                setTypeface(null, Typeface.BOLD)
                setTextColor(Color.WHITE)
                textSize = 21f
                gravity = Gravity.CENTER
            })
            addView(TextView(this@MainActivity).apply {
                text = message + "\nCheck your connection and try again. An interrupted action may not have finished."
                setTextColor(Color.WHITE)
                textSize = 15f
                gravity = Gravity.CENTER
                setPadding(0, dp(12), 0, dp(16))
            })
            addView(android.widget.Button(this@MainActivity).apply {
                text = "Try again"
                setOnClickListener {
                    if (destroying || isFinishing || view !== webView) return@setOnClickListener
                    recoveryPanel?.let { parent.removeView(it) }
                    recoveryPanel = null
                    view.visibility = View.VISIBLE
                    // Explicit GET navigation, never replay an interrupted POST.
                    // Drop query and fragment (they may contain auth/reset tokens).
                    val retry = Uri.parse(lastTrustedUrl).buildUpon().clearQuery().fragment(null).build().toString()
                    val destination = if (isTrustedPage(retry)) retry else VANTA_ORIGIN
                    startConnectionDeadline(view, destination)
                    view.loadUrl(destination)
                }
            })
            if (!(BuildConfig.DEBUG && (BuildConfig.AGE_REVIEW_LOCAL_QA || BuildConfig.MOBILE_SANDBOX_QA))) {
                addView(android.widget.Button(this@MainActivity).apply {
                    text = "Open backup website"
                    setOnClickListener {
                        // Separate browser origin and login. Never add this
                        // origin to the native JS bridge allow list or pass tokens.
                        // Exclude VANTA itself: the backup site's root is now also an App Link.
                        val browserIntent = Intent(Intent.ACTION_VIEW, Uri.parse(RAILWAY_ORIGIN))
                            .addCategory(Intent.CATEGORY_BROWSABLE)
                        val chooser = Intent.createChooser(browserIntent, "Open backup website")
                            .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(this@MainActivity, MainActivity::class.java)))
                        runCatching { startActivity(chooser) }
                    }
                })
            }
        }
        recoveryPanel = panel
        parent.addView(panel, ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ))
        view.stopLoading()
    }

    private fun createWebView(): WebView {
        return WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.rgb(5, 5, 5))

            settings.javaScriptEnabled = true
            addJavascriptInterface(VantaNativeShareBridge(), "VantaNative")
            addJavascriptInterface(VantaNativeGalleryBridge(), "VantaNativeGallery")
            addJavascriptInterface(VantaNativeVideoSaveBridge(), "VantaNativeVideo")
            addJavascriptInterface(VantaNativeLocationBridge(), "VantaNativeLocation")
            addJavascriptInterface(VantaNativeSettingsBridge(), "VantaNativeSettings")
            settings.domStorageEnabled = true
            // Calls, livestreams, and camera previews attach MediaStreams after
            // the user's call / Go Live action. Do not require a second playback
            // gesture for remote audio or live video in the Android WebView.
            settings.mediaPlaybackRequiresUserGesture = false
            // The OS runtime permission and trusted-origin prompt remain required.
            settings.setGeolocationEnabled(true)
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.setSupportMultipleWindows(false)
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.userAgentString = settings.userAgentString + " VANTAAndroid"

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                settings.safeBrowsingEnabled = true
            }

            CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)

            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                    if (destroying || view !== webView) return
                    galleryPageTrusted = false
                    cacheConfirmation?.cancel()
                    applyChatSystemBars(false, false)
                    applyReelsSystemBars(false)
                    applyGlobalSystemBars(false, false)
                    applyShopSystemBars(false)
                    pendingNativeLocationId = null
                    if (recoveryPanel != null) return
                    if (isTrustedPage(url)) lastTrustedUrl = url!!
                    startConnectionDeadline(view, url)
                    super.onPageStarted(view, url, favicon)
                }

                override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                    super.doUpdateVisitedHistory(view, url, isReload)
                    if (view === webView && (!isTrustedPage(url) || Uri.parse(url ?: "").path != "/settings/device")) cacheConfirmation?.cancel()
                    if (view === webView && chatEdgeToEdge && !isChatPage(url)) {
                        applyChatSystemBars(false, false)
                    }
                    if (view === webView && reelsEdgeToEdge && !isReelsPage(url)) {
                        applyReelsSystemBars(false)
                    }
                }

                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    if (BuildConfig.DEBUG && (BuildConfig.AGE_REVIEW_LOCAL_QA || BuildConfig.MOBILE_SANDBOX_QA)) {
                        val uri = request.url
                        val allowed = if (BuildConfig.AGE_REVIEW_HOSTED_QA || BuildConfig.MOBILE_SANDBOX_QA) {
                            uri.scheme == "https" && uri.host in VANTA_HOSTS && (uri.port == -1 || uri.port == 443) && uri.userInfo == null
                        } else {
                            uri.scheme == "http" && uri.host == "127.0.0.1" && uri.port in setOf(3000, 5000) && uri.userInfo == null
                        }
                        if (uri.scheme in setOf("http", "https") && !allowed) {
                            return WebResourceResponse("text/plain", "utf-8", 403, "Blocked QA request", emptyMap(), java.io.ByteArrayInputStream(ByteArray(0)))
                        }
                    }
                    // Ordinary assets and API calls never need MediaStore permission
                    // checks or initialization of the native gallery.
                    if (!NativeStatusGallery.isGalleryPath(request.url.path)) return null
                    return nativeGallery.intercept(request, galleryPageTrusted, hasStatusGalleryAccess())
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    if (!request.isForMainFrame) return false
                    val uri = request.url
                    if (isTrustedPage(uri.toString())) return false

                    if (BuildConfig.DEBUG && (BuildConfig.AGE_REVIEW_LOCAL_QA || BuildConfig.MOBILE_SANDBOX_QA)) return true
                    if (uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.userInfo == null) {
                        openExternalWebsite(uri)
                    }
                    return true
                }

                override fun onPageCommitVisible(view: WebView, url: String?) {
                    super.onPageCommitVisible(view, url)
                    if (view === webView && recoveryPanel == null && isTrustedPage(url) &&
                        url == connectionLoadUrl) cancelConnectionDeadline()
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: android.webkit.WebResourceError) {
                    super.onReceivedError(view, request, error)
                    if (request.isForMainFrame && isTrustedPage(request.url.toString()) &&
                        request.url.toString() == connectionLoadUrl) {
                        showConnectionRecovery(view, "The website could not be reached.")
                    }
                }

                override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
                    super.onReceivedHttpError(view, request, errorResponse)
                    if (request.isForMainFrame && isTrustedPage(request.url.toString()) &&
                        (errorResponse.statusCode >= 500 || errorResponse.statusCode in setOf(408, 429)) &&
                        (request.url.toString() == connectionLoadUrl || request.url.toString() == view.url)) {
                        showConnectionRecovery(view, "The website is temporarily unavailable.")
                    }
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    if (destroying || view !== webView || recoveryPanel != null) return
                    super.onPageFinished(view, url)
                    galleryPageTrusted = isTrustedPage(url)
                    if (galleryPageTrusted) lastTrustedUrl = url!!
                    applySystemBottomInset()
                    publishNativeShareNonce(view, url)
                    publishNativeGalleryNonce(view, url)
                    publishNativeSettings(view, url)
                    if (isTrustedPage(url)) {
                        view.evaluateJavascript(
                            "window.__VANTA_NATIVE_LOCATION_NONCE__ = '$nativeLocationNonce';" +
                                "window.dispatchEvent(new Event('vanta-native-location-ready'));",
                            null
                        )
                    }
                    publishNativeFcmToken()
                    publishLiveAppLifecycle()
                }

                override fun onReceivedSslError(
                    view: WebView,
                    handler: SslErrorHandler,
                    error: SslError
                ) {
                    handler.cancel()
                    if (isTrustedPage(error.url) && error.url == connectionLoadUrl) {
                        showConnectionRecovery(view, "A secure connection could not be established.")
                    }
                }

                override fun onRenderProcessGone(
                    view: WebView,
                    detail: android.webkit.RenderProcessGoneDetail
                ): Boolean {
                    // A dead renderer must never be reused or queried for its URL.
                    if (destroying || view !== webView) {
                        (view.parent as? ViewGroup)?.removeView(view)
                        runCatching { view.destroy() }
                        return true
                    }
                    cancelConnectionDeadline()
                    recoveryPanel?.let { (it.parent as? ViewGroup)?.removeView(it) }
                    recoveryPanel = null
                    val parent = view.parent as? ViewGroup
                    val childIndex = parent?.indexOfChild(view) ?: -1
                    val layoutParams = view.layoutParams
                    galleryPageTrusted = false
                    cacheConfirmation?.cancel()
                    applyChatSystemBars(false, false)
                    applyReelsSystemBars(false)
                    applyGlobalSystemBars(false, false)
                    applyShopSystemBars(false)
                    galleryPageTrusted = false
                    pendingNativeLocationId = null
                    runCatching { pendingFileCallback?.onReceiveValue(null) }
                    pendingFileCallback = null
                    runCatching { pendingGeolocationCallback?.invoke(pendingGeolocationOrigin, false, false) }
                    pendingGeolocationCallback = null
                    pendingGeolocationOrigin = null
                    denyAllPendingWebPermissions()
                    parent?.removeView(view)
                    runCatching { view.destroy() }
                    if (parent == null || childIndex < 0 || isFinishing) {
                        finish()
                        return true
                    }

                    webView = createWebView()
                    parent.addView(webView, childIndex, layoutParams)
                    val now = android.os.SystemClock.elapsedRealtime()
                    val previous = lastRendererRecoveryMs
                    lastRendererRecoveryMs = now
                    // One automatic recovery per minute, then an explicit
                    // native retry. No endless reload loop on low-memory devices.
                    if (previous == null || now - previous >= 60_000L) {
                        webView.loadUrl(lastTrustedUrl)
                    } else {
                        val retryTarget = webView
                        retryTarget.visibility = View.INVISIBLE
                        val panel = LinearLayout(this@MainActivity).apply {
                            orientation = LinearLayout.VERTICAL
                            gravity = Gravity.CENTER
                            setPadding(dp(24), dp(24), dp(24), dp(24))
                            setBackgroundColor(Color.rgb(31, 38, 48))
                            addView(TextView(this@MainActivity).apply {
                                text = "VANTA needs to reload. An interrupted action may not have finished."
                                setTextColor(Color.WHITE)
                                gravity = Gravity.CENTER
                                textSize = 16f
                            })
                            addView(android.widget.Button(this@MainActivity).apply {
                                text = "Reload VANTA"
                                setOnClickListener {
                                    if (destroying || isFinishing || retryTarget !== webView) return@setOnClickListener
                                    recoveryPanel?.let { parent.removeView(it) }
                                    recoveryPanel = null
                                    retryTarget.visibility = View.VISIBLE
                                    retryTarget.loadUrl(lastTrustedUrl)
                                }
                            })
                        }
                        recoveryPanel = panel
                        parent.addView(panel, ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
                        ))
                    }
                    return true
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(
                    origin: String,
                    callback: android.webkit.GeolocationPermissions.Callback
                ) {
                    if (!isTrustedPage(origin)) {
                        callback.invoke(origin, false, false)
                        return
                    }
                    val fineGranted = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    val coarseGranted = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    if (fineGranted || coarseGranted) {
                        callback.invoke(origin, true, false)
                        return
                    }
                    pendingGeolocationCallback?.invoke(pendingGeolocationOrigin, false, false)
                    pendingGeolocationCallback = callback
                    pendingGeolocationOrigin = origin
                    requestPermissions(
                        arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
                        LOCATION_PERMISSION_REQUEST
                    )
                }

                override fun onPermissionRequest(request: android.webkit.PermissionRequest) {
                    // WebRTC capture is allowed only to the trusted VANTA origin.
                    if (!isTrustedPage(webView.url) || !isTrustedPage(request.origin.toString())) {
                        runOnUiThread { request.deny() }
                        return
                    }

                    val requested = request.resources.toSet()
                    val wantsVideo = requested.contains(android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    val wantsAudio = requested.contains(android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                    if (!wantsVideo && !wantsAudio) {
                        runOnUiThread { request.deny() }
                        return
                    }

                    runOnUiThread {
                        pendingWebPermissions.add(request)
                        processPendingWebPermissions()
                    }
                }

                override fun onPermissionRequestCanceled(request: android.webkit.PermissionRequest) {
                    runOnUiThread { pendingWebPermissions.remove(request) }
                }

                override fun onShowFileChooser(
                    view: WebView,
                    filePathCallback: android.webkit.ValueCallback<Array<Uri>>,
                    fileChooserParams: FileChooserParams
                ): Boolean {
                    if (destroying || view !== webView || pickerInFlight || !isTrustedPage(view.url)) {
                        filePathCallback.onReceiveValue(null)
                        return true
                    }

                    pendingFileCallback?.onReceiveValue(null)
                    pendingFileCallback = filePathCallback
                    acceptedFileTypes = fileChooserParams.acceptTypes
                        .flatMap { it.split(",") }
                        .map { it.trim() }
                        .filter { it.contains("/") }
                        .distinct()
                        .toTypedArray()

                    val statusMediaPicker = STATUS_MEDIA_PICKER in acceptedFileTypes
                    val reelVideoPicker = REEL_VIDEO_PICKER in acceptedFileTypes
                    acceptedFileTypes = acceptedFileTypes.filterNot { it == STATUS_MEDIA_PICKER || it == REEL_VIDEO_PICKER }.toTypedArray()
                    val accepted = acceptedFileTypes
                    val mediaOnly = accepted.isNotEmpty() && accepted.all { it.startsWith("image/") || it.startsWith("video/") }
                    when {
                        // The synthetic fixture validates exact PNG bytes. Use the system
                        // document picker (including Downloads), never camera capture or
                        // a media picker that could transform the synthetic image.
                        BuildConfig.DEBUG && BuildConfig.AGE_REVIEW_LOCAL_QA &&
                            Uri.parse(view.url).path == "/account/age-eligibility" && mediaOnly -> launchAgeQaImageFile()
                        Uri.parse(view.url).path == "/profile/editprofile" && mediaOnly -> launchProfileMediaFile(accepted)
                        statusMediaPicker -> launchPhotos(maxItems = 7)
                        reelVideoPicker -> openReelVideoChooser()
                        mediaOnly && fileChooserParams.isCaptureEnabled -> launchCamera()
                        mediaOnly -> launchPhotos()
                        else -> launchFiles()
                    }
                    return true
                }
            }
        }
    }

    private fun notificationPermissionState(): String {
        // Recording an attempt must not publish a denial while the OS dialog is open.
        if (notificationPermissionInFlight) return "default"
        val allowed = androidx.core.app.NotificationManagerCompat.from(this).areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < 33 || hasPermission(Manifest.permission.POST_NOTIFICATIONS))
        if (allowed) return "granted"
        if (Build.VERSION.SDK_INT >= 33 &&
            !hasPermission(Manifest.permission.POST_NOTIFICATIONS) &&
            !nativeSettings.getBoolean(NOTIFICATION_PERMISSION_ASKED, false) &&
            !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) return "default"
        return "denied"
    }

    private fun publishNativeFcmToken(tokenOverride: String? = null) {
        if (BuildConfig.DEBUG && (BuildConfig.AGE_REVIEW_LOCAL_QA || BuildConfig.MOBILE_SANDBOX_QA)) return
        if (isDestroyed || isFinishing || !::webView.isInitialized || webView.url.isNullOrBlank() || !isTrustedPage(webView.url)) return
        val token = tokenOverride ?: getSharedPreferences(VantaFirebaseMessagingService.PREFS, MODE_PRIVATE)
            .getString(VantaFirebaseMessagingService.KEY_FCM_TOKEN, null)
        val target = webView
        target.post {
            if (isDestroyed || isFinishing || target !== webView || !galleryPageTrusted || !isTrustedPage(target.url)) return@post
            val payload = JSONObject().apply {
                put("token", token ?: JSONObject.NULL)
                put("permission", notificationPermissionState())
                put("permissionPrompt", true)
                put("nativeCalls", true)
                put("ownerAwarePush", true)
                // Older APKs do not advertise this stronger receive-path guarantee.
                put("ownerSafeDelivery", !FirebaseMessaging.getInstance().isNotificationDelegationEnabled())
                val prefs = getSharedPreferences(VantaFirebaseMessagingService.PREFS, MODE_PRIVATE)
                put("managedOwnerMode", prefs.getBoolean(VantaFirebaseMessagingService.KEY_OWNER_MODE, false))
            }
            target.evaluateJavascript("window.__VANTA_NATIVE_PUSH_STATE__ = " + payload.toString() +
                ";window.__VANTA_NATIVE_FCM_TOKEN__ = window.__VANTA_NATIVE_PUSH_STATE__.token;" +
                "window.dispatchEvent(new CustomEvent('vanta-native-fcm-token',{detail:window.__VANTA_NATIVE_PUSH_STATE__}));", null)
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        when (requestCode) {
            NOTIFICATION_PERMISSION_REQUEST -> {
                notificationPermissionInFlight = false
                publishNativeFcmToken()
            }
            LOCATION_PERMISSION_REQUEST -> {
                val granted = grantResults.indices.any { index ->
                    grantResults[index] == PackageManager.PERMISSION_GRANTED &&
                        (permissions[index] == Manifest.permission.ACCESS_FINE_LOCATION ||
                            permissions[index] == Manifest.permission.ACCESS_COARSE_LOCATION)
                }
                pendingGeolocationCallback?.invoke(pendingGeolocationOrigin, granted, false)
                pendingGeolocationCallback = null
                pendingGeolocationOrigin = null
                if (pendingNativeLocationId != null) {
                    if (granted) requestNativeLocationFix() else finishNativeLocation(null, "permission-denied")
                }
            }
            REEL_CAMERA_PERMISSION_REQUEST -> {
                if (pendingFileCallback != null && isTrustedPage(webView.url)) launchReelVideoChooser()
                else completeFileSelection(null)
            }
            STATUS_GALLERY_PERMISSION_REQUEST -> {
                notifyNativeGalleryChanged()
            }
            WEB_MEDIA_PERMISSION_REQUEST -> {
                val asked = webPermissionsAsked
                webPermissionsAsked = emptySet()
                // Resolve every queued request whose needed permissions were part
                // of the prompt just answered; later arrivals needing a permission
                // that was not asked yet stay queued and trigger a new prompt.
                val iterator = pendingWebPermissions.iterator()
                while (iterator.hasNext()) {
                    val request = iterator.next()
                    val needed = androidPermissionsFor(request)
                    if (needed.all { it in asked || hasPermission(it) }) {
                        iterator.remove()
                        resolveWebPermission(request)
                    }
                }
                processPendingWebPermissions()
            }
        }
    }

    /**
     * Deliberately restricted to a trusted first-party top-level page. Native
     * location is obtained only after the chat user taps Share Location.
     * The nonce is published to that trusted top page, never to third-party
     * iframes that also see the exposed JavaScript interface.
     */
    private inner class VantaNativeLocationBridge {
        @JavascriptInterface
        fun requestCurrentLocation(nonce: String?, requestId: String?) {
            if (nonce != nativeLocationNonce || requestId.isNullOrBlank() ||
                requestId.length > 80 || !requestId.matches(Regex("[a-zA-Z0-9_-]+"))) return
            runOnUiThread {
                if (!::webView.isInitialized || !isTrustedPage(webView.url)) return@runOnUiThread
                pendingNativeLocationId = requestId
                val hasAccess = hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION) ||
                    hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                if (hasAccess) requestNativeLocationFix()
                else requestPermissions(
                    arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION),
                    LOCATION_PERMISSION_REQUEST
                )
            }
        }
    }

    private fun requestNativeLocationFix() {
        val requestId = pendingNativeLocationId ?: return
        val fine = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)
        if (!fine && !hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION)) {
            finishNativeLocation(null, "permission-denied")
            return
        }
        // Fused location can use Wi-Fi and cell towers when GPS has no fix
        // indoors. A recent cached fix is permitted only up to 60 seconds old.
        // Never request a location until the user taps Share Location.
        try {
            val request = CurrentLocationRequest.Builder()
                .setPriority(if (fine) Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY)
                .setMaxUpdateAgeMillis(60_000L)
                .setDurationMillis(10_000L)
                .build()
            LocationServices.getFusedLocationProviderClient(this)
                .getCurrentLocation(request, CancellationTokenSource().token)
                .addOnSuccessListener { location ->
                    if (pendingNativeLocationId != requestId) return@addOnSuccessListener
                    if (location != null) finishNativeLocation(location, null)
                    else requestAndroidLocationFix(requestId)
                }
                .addOnFailureListener {
                    if (pendingNativeLocationId == requestId) requestAndroidLocationFix(requestId)
                }
        } catch (_: Exception) {
            requestAndroidLocationFix(requestId)
        }
    }

    private fun requestAndroidLocationFix(requestId: String) {
        if (pendingNativeLocationId != requestId) return
        val locationManager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val providers = mutableListOf(LocationManager.NETWORK_PROVIDER)
        if (hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)) {
            providers.add(LocationManager.GPS_PROVIDER)
        }
        val provider = providers.firstOrNull { locationManager.isProviderEnabled(it) }
        if (provider == null) {
            finishNativeLocation(null, "location-disabled")
            return
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                locationManager.getCurrentLocation(provider, null, mainExecutor) { location ->
                    if (pendingNativeLocationId != requestId) return@getCurrentLocation
                    // Approximate/network location usually responds first. If
                    // there is no network fix, use GPS only when precise
                    // permission was granted and GPS is enabled.
                    if (location == null && provider != LocationManager.GPS_PROVIDER &&
                        hasPermission(Manifest.permission.ACCESS_FINE_LOCATION) &&
                        locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                        try {
                            locationManager.getCurrentLocation(LocationManager.GPS_PROVIDER, null, mainExecutor) { gps ->
                                if (pendingNativeLocationId == requestId) {
                                    finishNativeLocation(gps, if (gps == null) "location-unavailable" else null)
                                }
                            }
                        } catch (_: Exception) {
                            finishNativeLocation(null, "location-unavailable")
                        }
                    } else {
                        finishNativeLocation(location, if (location == null) "location-unavailable" else null)
                    }
                }
            } else {
                @Suppress("DEPRECATION")
                locationManager.requestSingleUpdate(provider, object : android.location.LocationListener {
                    override fun onLocationChanged(location: Location) {
                        if (pendingNativeLocationId == requestId) finishNativeLocation(location, null)
                    }
                }, null)
            }
        } catch (_: SecurityException) {
            finishNativeLocation(null, "permission-denied")
        } catch (_: Exception) {
            finishNativeLocation(null, "location-unavailable")
        }
    }

    private fun finishNativeLocation(location: Location?, error: String?) {
        val requestId = pendingNativeLocationId ?: return
        pendingNativeLocationId = null
        if (!::webView.isInitialized || !isTrustedPage(webView.url)) return
        val payload = JSONObject().put("requestId", requestId)
        if (location != null) {
            payload.put("lat", location.latitude).put("lng", location.longitude).put("accuracy", location.accuracy)
        } else {
            payload.put("error", error ?: "location-unavailable")
        }
        webView.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('vanta-native-location-result', {detail: $payload}));", null
        )
    }

    private fun hasPermission(permission: String) =
        checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun androidPermissionsFor(request: android.webkit.PermissionRequest): Set<String> {
        val out = mutableSetOf<String>()
        if (request.resources.contains(android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE)) out.add(Manifest.permission.CAMERA)
        if (request.resources.contains(android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE)) out.add(Manifest.permission.RECORD_AUDIO)
        return out
    }

    /** Grants only the capture resources whose Android runtime permission is granted; trusted origin only. */
    private fun resolveWebPermission(request: android.webkit.PermissionRequest) {
        if (!isTrustedPage(webView.url) || !isTrustedPage(request.origin.toString())) {
            request.deny()
            return
        }
        val allowed = mutableListOf<String>()
        if (request.resources.contains(android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE) && hasPermission(Manifest.permission.CAMERA)) {
            allowed.add(android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE)
        }
        if (request.resources.contains(android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE) && hasPermission(Manifest.permission.RECORD_AUDIO)) {
            allowed.add(android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE)
        }
        // A WebRTC capture request is valid only when all requested audio/video
        // resources have Android permission; avoid partial grants.
        if (allowed.isNotEmpty() && allowed.size == androidPermissionsFor(request).size) {
            request.grant(allowed.toTypedArray())
        } else {
            request.deny()
        }
    }

    private fun processPendingWebPermissions() {
        // Requests that already have everything they need resolve immediately.
        val iterator = pendingWebPermissions.iterator()
        while (iterator.hasNext()) {
            val request = iterator.next()
            if (androidPermissionsFor(request).all(::hasPermission)) {
                iterator.remove()
                resolveWebPermission(request)
            }
        }
        // Only one Android prompt at a time; the result handler re-runs this.
        if (webPermissionsAsked.isNotEmpty() || pendingWebPermissions.isEmpty()) return
        val missing = pendingWebPermissions
            .flatMap { androidPermissionsFor(it) }
            .filterNot(::hasPermission)
            .toSet()
        if (missing.isEmpty()) return
        webPermissionsAsked = missing
        requestPermissions(missing.toTypedArray(), WEB_MEDIA_PERMISSION_REQUEST)
    }

    private fun denyAllPendingWebPermissions() {
        pendingWebPermissions.toList().forEach { runCatching { it.deny() } }
        pendingWebPermissions.clear()
        webPermissionsAsked = emptySet()
    }

    private fun applySystemBottomInset() {
        if (!::webView.isInitialized) return
        webView.evaluateJavascript(
            // The WebView is already measured above the native navigation
            // bar, so adding the inset again in CSS would create a double gap.
            "document.documentElement.classList.add('vanta-native-android'); document.documentElement.style.setProperty('--vanta-native-safe-bottom', '0px'); document.documentElement.style.setProperty('--vanta-native-reel-action-offset', '64px')",
            null
        )
    }

    private fun publishNativeShareNonce(view: WebView, url: String?) {
        if (!isTrustedPage(url)) return
        view.evaluateJavascript("window.__VANTA_NATIVE_SHARE_NONCE = '$nativeShareNonce';", null)
    }

    private fun hasStatusGalleryAccess(): Boolean {
        return when {
            Build.VERSION.SDK_INT >= 34 ->
                hasPermission(Manifest.permission.READ_MEDIA_IMAGES) ||
                    hasPermission(Manifest.permission.READ_MEDIA_VIDEO) ||
                    hasPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
            Build.VERSION.SDK_INT >= 33 ->
                hasPermission(Manifest.permission.READ_MEDIA_IMAGES) ||
                    hasPermission(Manifest.permission.READ_MEDIA_VIDEO)
            else -> hasPermission(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
    }

    private fun requestStatusGalleryAccess() {
        if (!isTrustedPage(webView.url)) return
        if (hasStatusGalleryAccess()) {
            notifyNativeGalleryChanged()
            return
        }
        val required = when {
            Build.VERSION.SDK_INT >= 34 -> arrayOf(
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
            )
            Build.VERSION.SDK_INT >= 33 -> arrayOf(
                Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO
            )
            else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        requestPermissions(required, STATUS_GALLERY_PERMISSION_REQUEST)
    }

    private fun notifyNativeGalleryChanged() {
        if (!::webView.isInitialized || !isTrustedPage(webView.url)) return
        webView.evaluateJavascript(
            "window.dispatchEvent(new Event('vanta-native-gallery-changed'));", null
        )
    }

    private fun publishNativeGalleryNonce(view: WebView, url: String?) {
        if (!isTrustedPage(url)) return
        view.evaluateJavascript(
            "window.__VANTA_NATIVE_GALLERY_NONCE__ = '" + nativeGallery.nonce + "';" +
                "window.dispatchEvent(new Event('vanta-native-gallery-ready'));",
            null
        )
    }

    /**
     * Calls from iframes must not gain photo access. The nonce is delivered
     * exclusively to the trusted top-level VANTA page, not returned by the bridge.
     */
    inner class VantaNativeGalleryBridge {
        @JavascriptInterface
        fun listRecent(nonce: String?): String {
            if (nonce != nativeGallery.nonce || !galleryPageTrusted) {
                return """{"status":"unavailable","items":[]}"""
            }
            return nativeGallery.listRecent(hasStatusGalleryAccess())
        }

        @JavascriptInterface
        fun requestAccess(nonce: String?) {
            if (nonce != nativeGallery.nonce || !galleryPageTrusted) return
            runOnUiThread {
                if (isTrustedPage(webView.url)) requestStatusGalleryAccess()
            }
        }
    }

    inner class VantaNativeShareBridge {
        @JavascriptInterface
        fun shareText(text: String?, nonce: String?, requestId: String?) {
            if (nonce != nativeShareNonce || text.isNullOrBlank() || text.length > 4096) return
            if (requestId.isNullOrBlank() || !requestId.matches(Regex("[A-Za-z0-9_-]{1,80}"))) return

            runOnUiThread {
                val opened = try {
                    if (!isTrustedPage(webView.url)) throw SecurityException("Untrusted VANTA page")
                    val sendIntent = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_TEXT, text.trim())
                    }
                    startActivity(Intent.createChooser(sendIntent, "Share with"))
                    true
                } catch (_: Exception) {
                    false
                }
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('vanta-native-share-result', { detail: { requestId: '$requestId', ok: $opened } }));",
                    null
                )
            }
        }
    }

    private val videoSaves = HashMap<String, java.io.OutputStream>()

    inner class VantaNativeVideoSaveBridge {
        /** Receives base64 chunks of an already-watermarked export and writes it to Movies/VANTA. */
        @JavascriptInterface
        fun saveVideoChunk(nonce: String?, id: String?, b64: String?, index: Int, total: Int, fileName: String?, mime: String?): Boolean {
            if (nonce != nativeShareNonce || b64 == null || total !in 1..2000 || index !in 0 until total) return false
            if (id.isNullOrBlank() || !id.matches(Regex("[A-Za-z0-9_-]{1,80}"))) return false
            val safeName = (fileName ?: "vanta.mp4").replace(Regex("[^A-Za-z0-9._-]"), "_").take(80)
            val type = if (mime == "video/webm") "video/webm" else "video/mp4"
            return try {
                var out = videoSaves[id]
                if (index == 0) {
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
                    val values = android.content.ContentValues().apply {
                        put(android.provider.MediaStore.Video.Media.DISPLAY_NAME, safeName)
                        put(android.provider.MediaStore.Video.Media.MIME_TYPE, type)
                        put(android.provider.MediaStore.Video.Media.RELATIVE_PATH, "Movies/VANTA")
                    }
                    val uri = contentResolver.insert(android.provider.MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) ?: return false
                    out = contentResolver.openOutputStream(uri) ?: return false
                    videoSaves[id] = out
                }
                out ?: return false
                out.write(android.util.Base64.decode(b64, android.util.Base64.DEFAULT))
                if (index == total - 1) { out.close(); videoSaves.remove(id) }
                true
            } catch (_: Exception) {
                runCatching { videoSaves.remove(id)?.close() }
                false
            }
        }
    }

    private fun isTrustedPage(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val uri = Uri.parse(url)
        if (BuildConfig.DEBUG && BuildConfig.AGE_REVIEW_LOCAL_QA && !BuildConfig.AGE_REVIEW_HOSTED_QA) return uri.scheme == "http" && uri.host == "127.0.0.1" && uri.port == 3000 && uri.userInfo == null
        return uri.scheme == "https" && uri.host in VANTA_HOSTS && uri.userInfo == null && (uri.port == -1 || uri.port == 443)
    }

    // The browser owns its own rendering process. External content is never
    // loaded into the WebView that has authenticated VANTA JS bridges.
    private fun openExternalWebsite(uri: Uri) {
        if (BuildConfig.DEBUG && BuildConfig.MOBILE_SANDBOX_QA) return
        val mode = nativeSettings.getString("external_links", "browser")
        // OAuth provider authorization must retain its existing browser flow.
        val oauthHost = uri.host in setOf("accounts.google.com", "oauth.telegram.org")
        val opened = if (mode == "custom_tab" && !oauthHost) runCatching {
            CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this, uri)
        }.isSuccess else false
        if (!opened) runCatching {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        }
    }

    private fun isChatPage(url: String?): Boolean =
        isTrustedPage(url) && Uri.parse(url).path == "/chat"

    private fun isReelsPage(url: String?): Boolean {
        if (!isTrustedPage(url)) return false
        val path = Uri.parse(url).path ?: return false
        return path == "/reels" || path.startsWith("/reels/")
    }

    private fun publishGlobalInsets(top: Int, bottom: Int) {
        if (!::webView.isInitialized || !galleryPageTrusted || !isTrustedPage(webView.url)) return
        val density = resources.displayMetrics.density
        val topCss = kotlin.math.ceil(top / density).toInt()
        val bottomCss = kotlin.math.ceil(bottom / density).toInt()
        webView.evaluateJavascript(
            "document.documentElement.classList.add('vanta-native-global-edge');" +
                "document.documentElement.style.setProperty('--vanta-edge-safe-top','${topCss}px');" +
                "document.documentElement.style.setProperty('--vanta-edge-safe-bottom','${bottomCss}px');" +
                "document.documentElement.style.setProperty('--vanta-native-safe-bottom','${bottomCss}px');" +
                "document.documentElement.style.setProperty('--vanta-native-reel-action-offset','${64 + bottomCss}px');",
            null
        )
    }

    // Reels' dark media scrim wins; Chat's active surface comes next;
    // otherwise use the global theme. Recompute on every mode transition so
    // leaving a screen never restores an obsolete icon appearance.
    @Suppress("DEPRECATION")
    private fun refreshSystemBarAppearance() {
        val edge = globalEdgeToEdge || chatEdgeToEdge || reelsEdgeToEdge
        val light = when {
            reelsEdgeToEdge -> false
            chatEdgeToEdge -> chatBarsLight
            globalEdgeToEdge -> globalBarsLight
            else -> false
        }
        val color = if (edge) Color.TRANSPARENT else Color.rgb(31, 38, 48)
        window.statusBarColor = color
        window.navigationBarColor = color
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val mask = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (light) mask else 0, mask)
        } else {
            val mask = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
            val appearance = if (light) {
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or
                    (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else 0)
            } else 0
            window.decorView.systemUiVisibility = (window.decorView.systemUiVisibility and mask.inv()) or appearance
        }
    }

    private fun applyGlobalSystemBars(active: Boolean, light: Boolean) {
        if (!active && !globalEdgeToEdge) return
        globalEdgeToEdge = active
        globalBarsLight = light
        refreshSystemBarAppearance()
        if (!active && ::webView.isInitialized && galleryPageTrusted && isTrustedPage(webView.url)) {
            webView.evaluateJavascript(
                "document.documentElement.classList.remove('vanta-native-global-edge');" +
                    "if (!document.documentElement.classList.contains('vanta-native-reels-edge')) {" +
                    "document.documentElement.style.removeProperty('--vanta-edge-safe-top');" +
                    "document.documentElement.style.removeProperty('--vanta-edge-safe-bottom');" +
                    "document.documentElement.style.setProperty('--vanta-native-safe-bottom','0px');" +
                    "document.documentElement.style.setProperty('--vanta-native-reel-action-offset','64px');}",
                null
            )
        }
        if (::webView.isInitialized) (webView.parent as? View)?.requestApplyInsets()
    }

    private fun publishReelsInsets(top: Int, bottom: Int) {
        if (!::webView.isInitialized || !galleryPageTrusted || !isReelsPage(webView.url)) return
        val density = resources.displayMetrics.density
        val topCss = kotlin.math.ceil(top / density).toInt()
        val bottomCss = kotlin.math.ceil(bottom / density).toInt()
        webView.evaluateJavascript(
            "document.documentElement.classList.add('vanta-native-reels-edge');" +
                "document.documentElement.style.setProperty('--vanta-edge-safe-top','${topCss}px');" +
                "document.documentElement.style.setProperty('--vanta-edge-safe-bottom','${bottomCss}px');" +
                "document.documentElement.style.setProperty('--vanta-native-safe-bottom','${bottomCss}px');" +
                "document.documentElement.style.setProperty('--vanta-native-reel-action-offset','${64 + bottomCss}px');",
            null
        )
    }

    @Suppress("DEPRECATION")
    private fun applyReelsSystemBars(active: Boolean) {
        if (active == reelsEdgeToEdge) return
        reelsEdgeToEdge = active
        refreshSystemBarAppearance()
        if (!active && ::webView.isInitialized && galleryPageTrusted && isTrustedPage(webView.url)) {
            webView.evaluateJavascript(
                "document.documentElement.classList.remove('vanta-native-reels-edge');" +
                    "if (!document.documentElement.classList.contains('vanta-native-global-edge')) {" +
                    "document.documentElement.style.removeProperty('--vanta-edge-safe-top');" +
                    "document.documentElement.style.removeProperty('--vanta-edge-safe-bottom');" +
                    "document.documentElement.style.setProperty('--vanta-native-safe-bottom','0px');" +
                    "document.documentElement.style.setProperty('--vanta-native-reel-action-offset','64px');}",
                null
            )
        }
        if (::webView.isInitialized) (webView.parent as? View)?.requestApplyInsets()
    }

    private fun publishChatInsets(top: Int, bottom: Int) {
        if (!::webView.isInitialized || !galleryPageTrusted || !isChatPage(webView.url)) return
        val density = resources.displayMetrics.density
        val topCss = (top / density).toInt()
        val bottomCss = (bottom / density).toInt()
        webView.evaluateJavascript(
            "document.documentElement.classList.add('vanta-native-chat-edge');" +
                "document.documentElement.style.setProperty('--vanta-chat-safe-top','${topCss}px');" +
                "document.documentElement.style.setProperty('--vanta-chat-safe-bottom','${bottomCss}px');",
            null
        )
    }

    @Suppress("DEPRECATION")
    private fun applyChatSystemBars(active: Boolean, light: Boolean) {
        if (!active && !chatEdgeToEdge) return
        chatEdgeToEdge = active
        chatBarsLight = light
        refreshSystemBarAppearance()
        if (!active) {
            if (::webView.isInitialized && galleryPageTrusted && isTrustedPage(webView.url)) {
                webView.evaluateJavascript("document.documentElement.classList.remove('vanta-native-chat-edge');" +
                    "document.documentElement.style.removeProperty('--vanta-chat-safe-top');" +
                    "document.documentElement.style.removeProperty('--vanta-chat-safe-bottom');", null)
            }
        }
        if (::webView.isInitialized) (webView.parent as? View)?.requestApplyInsets()
    }

    /** The Shop covers the usable WebView, while Android owns the system bars.
     * Restrict the bridge to two fixed colors; never change system inset sizes. */
    private fun applyShopSystemBars(active: Boolean) {
        if (globalEdgeToEdge || reelsEdgeToEdge || chatEdgeToEdge) return
        val color = if (active) Color.rgb(25, 29, 33) else Color.rgb(31, 38, 48)
        window.decorView.setBackgroundColor(color)
        if (::webView.isInitialized) (webView.parent as? View)?.setBackgroundColor(color)
        @Suppress("DEPRECATION")
        window.statusBarColor = color
        @Suppress("DEPRECATION")
        window.navigationBarColor = color
    }

    private fun publishNativeSettings(view: WebView, url: String?) {
        if (!isTrustedPage(url)) return
        val manager = AppWidgetManager.getInstance(this)
        val pinSupported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.isRequestPinAppWidgetSupported
        val payload = JSONObject().apply {
            put("nonce", nativeSettingsNonce)
            put("linkMode", nativeSettings.getString("external_links", "browser"))
            put("pinSupported", pinSupported)
            put("version", BuildConfig.VERSION_NAME)
            put("versionCode", BuildConfig.VERSION_CODE)
        }
        view.evaluateJavascript("window.__VANTA_NATIVE_SETTINGS__ = " + payload.toString() +
            ";window.dispatchEvent(new Event('vanta-native-settings-ready'));", null)
    }

    inner class VantaNativeSettingsBridge {
        // Reserved for the account transition coordinator. No account IDs are
        // trusted for server authentication; this is only a local display fence.
        @JavascriptInterface
        fun setPushOwnerFence(nonce: String?, owner: String?, requestId: String?) {
            if (BuildConfig.DEBUG && BuildConfig.MOBILE_SANDBOX_QA) return
            if (nonce != nativeSettingsNonce || !galleryPageTrusted ||
                requestId.isNullOrBlank() || !requestId.matches(Regex("[A-Za-z0-9_-]{1,80}")) ||
                (owner != null && !owner.matches(Regex("[A-Za-z0-9_-]{1,128}")))) return
            runOnUiThread {
                if (destroying || isFinishing || !galleryPageTrusted || !::webView.isInitialized || !isTrustedPage(webView.url)) return@runOnUiThread
                val prefs = getSharedPreferences(VantaFirebaseMessagingService.PREFS, MODE_PRIVATE)
                val saved = synchronized(VantaFirebaseMessagingService.OWNER_DISPLAY_LOCK) {
                    if (FirebaseMessaging.getInstance().isNotificationDelegationEnabled()) return@synchronized false
                    val wasOwnerMode = prefs.getBoolean(VantaFirebaseMessagingService.KEY_OWNER_MODE, false)
                    val previous = prefs.getString(VantaFirebaseMessagingService.KEY_ACTIVE_OWNER, null)
                    val committed = prefs.edit().putBoolean(VantaFirebaseMessagingService.KEY_OWNER_MODE, true)
                        .putString(VantaFirebaseMessagingService.KEY_ACTIVE_OWNER, owner).commit()
                    if (committed && (!wasOwnerMode || previous != owner || owner == null)) {
                        getSystemService(android.app.NotificationManager::class.java).cancelAll()
                    }
                    committed
                }
                webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('vanta-native-push-owner-result',{detail:{requestId:'$requestId',ok:$saved}}));", null)
            }
        }

        // A token must never be reassigned across accounts. Delete the old FCM
        // registration after the coordinator has confirmed server unregistration.
        // A failed rotation leaves the local display fence closed.
        @JavascriptInterface
        fun rotateFencedPushToken(nonce: String?, requestId: String?) {
            if (BuildConfig.DEBUG && BuildConfig.MOBILE_SANDBOX_QA) return
            if (nonce != nativeSettingsNonce || !galleryPageTrusted ||
                requestId.isNullOrBlank() || !requestId.matches(Regex("[A-Za-z0-9_-]{1,80}"))) return
            runOnUiThread {
                if (destroying || isFinishing || !::webView.isInitialized || !galleryPageTrusted || !isTrustedPage(webView.url)) return@runOnUiThread
                val prefs = getSharedPreferences(VantaFirebaseMessagingService.PREFS, MODE_PRIVATE)
                if (!prefs.getBoolean(VantaFirebaseMessagingService.KEY_OWNER_MODE, false) ||
                    prefs.getString(VantaFirebaseMessagingService.KEY_ACTIVE_OWNER, null) != null) return@runOnUiThread
                val oldToken = prefs.getString(VantaFirebaseMessagingService.KEY_FCM_TOKEN, null)
                val target = webView
                val report: (Boolean) -> Unit = { ok ->
                    if (!destroying && !isFinishing && target === webView && galleryPageTrusted && isTrustedPage(target.url)) {
                        target.evaluateJavascript("window.dispatchEvent(new CustomEvent('vanta-native-push-rotation-result',{detail:{requestId:'$requestId',ok:$ok}}));", null)
                    }
                }
                FirebaseMessaging.getInstance().deleteToken().addOnCompleteListener { deleted ->
                    if (!deleted.isSuccessful) { report(false); return@addOnCompleteListener }
                    prefs.edit().remove(VantaFirebaseMessagingService.KEY_FCM_TOKEN).commit()
                    FirebaseMessaging.getInstance().token.addOnCompleteListener { fresh ->
                        val newToken = if (fresh.isSuccessful) fresh.result else null
                        if (newToken.isNullOrBlank() || newToken == oldToken ||
                            !prefs.edit().putString(VantaFirebaseMessagingService.KEY_FCM_TOKEN, newToken).commit()) {
                            report(false)
                        } else {
                            publishNativeFcmToken(newToken)
                            // publishNativeFcmToken queues the token event on the same WebView.
                            target.post { report(true) }
                        }
                    }
                }
            }
        }
        // Read-only connection hint; no network identifiers or location are returned.
        @JavascriptInterface
        fun isWifiConnected(nonce: String?): Boolean {
            if (nonce != nativeSettingsNonce || !galleryPageTrusted) return false
            return runCatching {
                val manager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                val capabilities = manager.getNetworkCapabilities(manager.activeNetwork)
                capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true &&
                    !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
            }.getOrDefault(false)
        }

        @JavascriptInterface
        fun requestDeviceStorage(nonce: String?, requestId: String?) {
            if (nonce != nativeSettingsNonce || !galleryPageTrusted || requestId.isNullOrBlank() ||
                !requestId.matches(Regex("[A-Za-z0-9_-]{1,80}"))) return
            runOnUiThread {
                if (destroying || isFinishing || !galleryPageTrusted || !::webView.isInitialized || !isTrustedPage(webView.url)) return@runOnUiThread
                if (Uri.parse(webView.url).path != "/settings/device") return@runOnUiThread
                val detail = JSONObject().apply {
                    put("requestId", requestId)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) runCatching {
                        val storage = getSystemService(Context.STORAGE_SERVICE) as StorageManager
                        val manager = getSystemService(Context.STORAGE_STATS_SERVICE) as StorageStatsManager
                        val uuid = storage.getUuidForPath(filesDir)
                        put("appCacheBytes", manager.queryStatsForUid(uuid, android.os.Process.myUid()).cacheBytes)
                    }
                    runCatching {
                        val stats = StatFs(filesDir.absolutePath)
                        put("total", stats.totalBytes)
                        put("available", stats.availableBytes)
                    }
                }
                webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('vanta-device-storage',{detail:" + detail.toString() + "}));", null)
            }
        }

        // WebView's documented resource-cache API does not clear cookies,
        // localStorage, IndexedDB, files, accounts, or the native app's data.
        @JavascriptInterface
        fun clearHttpCache(nonce: String?, requestId: String?) =
            clearHttpCacheWithScope(nonce, requestId, false, globalBarsLight)

        @JavascriptInterface
        fun clearHttpCacheWithScope(nonce: String?, requestId: String?, all: Boolean, light: Boolean) {
            if (nonce != nativeSettingsNonce || !galleryPageTrusted || requestId.isNullOrBlank() ||
                !requestId.matches(Regex("[A-Za-z0-9_-]{1,80}"))) return
            runOnUiThread {
                if (destroying || isFinishing || !galleryPageTrusted || !::webView.isInitialized || !isTrustedPage(webView.url)) return@runOnUiThread
                if (Uri.parse(webView.url).path != "/settings/device") return@runOnUiThread
                val original = webView
                fun stillTrusted() = !destroying && !isFinishing && original === webView &&
                    galleryPageTrusted && isTrustedPage(original.url) && Uri.parse(original.url).path == "/settings/device"
                fun reply(ok: Boolean) {
                    if (!stillTrusted()) return
                    val detail = JSONObject().put("requestId", requestId).put("ok", ok)
                    original.evaluateJavascript("window.dispatchEvent(new CustomEvent('vanta-http-cache-result',{detail:" + detail.toString() + "}));", null)
                }
                // Keep consent in native code; JavaScript can request a prompt, never clear
                // the native cache itself or supply the title, body or confirmation action.
                if (cacheConfirmation != null) {
                    reply(false)
                    return@runOnUiThread
                }
                showCacheConfirmation(all, light) { confirmed ->
                    if (confirmed && stillTrusted()) reply(runCatching { original.clearCache(true) }.isSuccess)
                    else reply(false)
                }
            }
        }

        @JavascriptInterface
        fun setGlobalSystemBars(nonce: String?, active: Boolean, light: Boolean) {
            if (nonce != nativeSettingsNonce || !galleryPageTrusted) return
            runOnUiThread {
                if (destroying || isFinishing || !galleryPageTrusted ||
                    !::webView.isInitialized || !isTrustedPage(webView.url)) return@runOnUiThread
                applyGlobalSystemBars(active, light)
            }
        }

        @JavascriptInterface
        fun setReelsSystemBars(nonce: String?, active: Boolean) {
            if (nonce != nativeSettingsNonce || !galleryPageTrusted) return
            runOnUiThread {
                if (destroying || isFinishing || !galleryPageTrusted ||
                    !::webView.isInitialized || !isTrustedPage(webView.url)) return@runOnUiThread
                if (active && !isReelsPage(webView.url)) return@runOnUiThread
                applyReelsSystemBars(active)
            }
        }

        @JavascriptInterface
        fun setChatSystemBars(nonce: String?, active: Boolean, light: Boolean) {
            if (nonce != nativeSettingsNonce || !galleryPageTrusted) return
            runOnUiThread {
                if (destroying || isFinishing || !galleryPageTrusted ||
                    !::webView.isInitialized || !isTrustedPage(webView.url)) return@runOnUiThread
                if (active && !isChatPage(webView.url)) return@runOnUiThread
                applyChatSystemBars(active, light)
            }
        }

        @JavascriptInterface
        fun setShopSystemBars(nonce: String?, active: Boolean) {
            if (nonce != nativeSettingsNonce || !galleryPageTrusted) return
            runOnUiThread {
                if (destroying || isFinishing || !galleryPageTrusted ||
                    !::webView.isInitialized || !isTrustedPage(webView.url)) return@runOnUiThread
                applyShopSystemBars(active)
            }
        }

        // Only VANTA's trusted first-party feed or notification settings can
        // initiate this runtime permission request, using the current bridge nonce.
        @JavascriptInterface
        fun requestNotificationPermission(nonce: String?): Boolean {
            if (BuildConfig.DEBUG && BuildConfig.MOBILE_SANDBOX_QA) return false
            if (nonce != nativeSettingsNonce || !galleryPageTrusted) return false
            runOnUiThread {
                if (destroying || isFinishing || !galleryPageTrusted || !::webView.isInitialized ||
                    !isTrustedPage(webView.url)) return@runOnUiThread
                val path = Uri.parse(webView.url).path
                if (path !in setOf("/home", "/reels", "/settings/notifications")) return@runOnUiThread
                if (notificationPermissionInFlight) return@runOnUiThread
                if (Build.VERSION.SDK_INT >= 33 && notificationPermissionState() == "default") {
                    // Record the explicit attempt so a dismissal/denial never
                    // loops the runtime prompt on a future cold start.
                    if (!nativeSettings.edit().putBoolean(NOTIFICATION_PERMISSION_ASKED, true).commit()) return@runOnUiThread
                    notificationPermissionInFlight = true
                    runCatching {
                        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICATION_PERMISSION_REQUEST)
                    }.onFailure {
                        notificationPermissionInFlight = false
                        nativeSettings.edit().remove(NOTIFICATION_PERMISSION_ASKED).apply()
                        publishNativeFcmToken()
                    }
                } else {
                    publishNativeFcmToken()
                }
            }
            return true
        }

        @JavascriptInterface
        fun openNotificationSettings(nonce: String?) {
            if (nonce != nativeSettingsNonce || !galleryPageTrusted) return
            runOnUiThread {
                if (destroying || isFinishing || !galleryPageTrusted || !::webView.isInitialized || !isTrustedPage(webView.url)) return@runOnUiThread
                val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName)
                } else {
                    Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + packageName))
                }
                runCatching { startActivity(intent) }
            }
        }

        @JavascriptInterface
        fun setExternalLinkMode(nonce: String?, mode: String?, requestId: String?) {
            if (nonce != nativeSettingsNonce || !galleryPageTrusted || mode !in setOf("browser", "custom_tab") ||
                requestId.isNullOrBlank() || !requestId.matches(Regex("[A-Za-z0-9_-]{1,80}"))) return
            runOnUiThread {
                if (!isTrustedPage(webView.url)) return@runOnUiThread
                val saved = nativeSettings.edit().putString("external_links", mode).commit()
                publishNativeSettings(webView, webView.url)
                webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('vanta-native-settings-result',{detail:{requestId:'$requestId',ok:$saved}}));", null)
            }
        }

        @JavascriptInterface
        fun requestChatWidget(nonce: String?, requestId: String?) {
            if (nonce != nativeSettingsNonce || !galleryPageTrusted ||
                requestId.isNullOrBlank() || !requestId.matches(Regex("[A-Za-z0-9_-]{1,80}"))) return
            runOnUiThread {
                if (!isTrustedPage(webView.url)) return@runOnUiThread
                val requested = runCatching {
                    val manager = AppWidgetManager.getInstance(this@MainActivity)
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.isRequestPinAppWidgetSupported &&
                        manager.requestPinAppWidget(ComponentName(this@MainActivity, ChatWidgetProvider::class.java), null, null)
                }.getOrDefault(false)
                webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('vanta-native-settings-result',{detail:{requestId:'$requestId',ok:$requested}}));", null)
            }
        }
    }

    private fun showNativeAttachmentPicker() {
        val dialog = Dialog(this)
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(20), dp(20), dp(22))
            background = roundedBackground(Color.rgb(17, 17, 19), 26)
        }

        val heading = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val titleBlock = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        titleBlock.addView(TextView(this).apply {
            text = "Share a file"
            setTextColor(Color.WHITE)
            textSize = 18f
            typeface = Typeface.DEFAULT_BOLD
        })
        titleBlock.addView(TextView(this).apply {
            text = "Choose how you want to attach it"
            setTextColor(Color.rgb(155, 155, 160))
            textSize = 12f
            setPadding(0, dp(4), 0, 0)
        })
        heading.addView(titleBlock, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        heading.addView(TextView(this).apply {
            text = "×"
            textSize = 27f
            setTextColor(Color.rgb(175, 175, 180))
            gravity = Gravity.CENTER
            setPadding(dp(10), 0, dp(4), dp(4))
            setOnClickListener { dialog.dismiss(); completeFileSelection(null) }
        })
        panel.addView(heading)

        val grid = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(dp(8), dp(18), dp(8), dp(4))
        }
        grid.addView(
            pickerTile("📷", "Camera", "Take a photo", Color.rgb(201, 162, 39)) {
                dialog.dismiss()
                launchCamera()
            },
            tileLayoutParams()
        )
        grid.addView(
            pickerTile("▧", "Photos", "Images & videos", Color.rgb(65, 177, 128)) {
                dialog.dismiss()
                launchPhotos()
            },
            tileLayoutParams()
        )
        grid.addView(
            pickerTile("📁", "Files", "Documents", Color.rgb(205, 205, 210)) {
                dialog.dismiss()
                launchFiles()
            },
            tileLayoutParams()
        )
        panel.addView(grid)
        dialog.setContentView(panel)
        dialog.setCancelable(true)
        dialog.setOnCancelListener { completeFileSelection(null) }
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setGravity(Gravity.BOTTOM)
            addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            setDimAmount(0.58f)
            attributes = attributes.apply {
                width = ViewGroup.LayoutParams.MATCH_PARENT
                height = ViewGroup.LayoutParams.WRAP_CONTENT
                gravity = Gravity.BOTTOM
                windowAnimations = android.R.style.Animation_InputMethod
            }
        }
        dialog.show()
        dialog.window?.setLayout(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        )
        dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)
    }

    private fun pickerTile(
        symbol: String,
        label: String,
        detail: String,
        accent: Int,
        onClick: () -> Unit
    ): View {
        // Telegram-style attachment option: bare circular icon with a label
        // underneath, no card behind it.
        val tile = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(6), dp(4), dp(6), dp(6))
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
        val circle = FrameLayout(this).apply {
            val size = dp(56)
            layoutParams = LinearLayout.LayoutParams(size, size)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.argb(38, Color.red(accent), Color.green(accent), Color.blue(accent)))
            }
            addView(TextView(this@MainActivity).apply {
                text = symbol
                textSize = 24f
                gravity = Gravity.CENTER
                setTextColor(accent)
            }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        tile.addView(circle)
        tile.addView(TextView(this).apply {
            text = label
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(0, dp(7), 0, 0)
        })
        return tile
    }

    private fun tileLayoutParams() = LinearLayout.LayoutParams(
        0,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        1f
    ).apply {
        marginStart = dp(4)
        marginEnd = dp(4)
    }

    /** A native, VANTA-styled confirmation using the same semantic surface colors
     * as the web app. Destructive actions use red in every accent theme. */
    private fun showCacheConfirmation(all: Boolean, light: Boolean, onResult: (Boolean) -> Unit) {
        val dialog = Dialog(this)
        dialog.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE)
        cacheConfirmation = dialog
        val surface = Color.parseColor(if (light) "#F4F4F6" else "#27303B")
        val secondary = Color.parseColor(if (light) "#ECECEF" else "#2B3541")
        val textColor = Color.parseColor(if (light) "#1D1E22" else "#F5F5F7")
        val muted = Color.parseColor(if (light) "#606167" else "#C1C5CB")
        val danger = Color.parseColor("#DC2626")
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(20), dp(20), dp(20))
            background = roundedBackground(surface, 20).apply {
                setStroke(dp(1), Color.parseColor(if (light) "#D4D4D9" else "#46505D"))
            }
        }
        panel.addView(TextView(this).apply {
            text = if (all) "Clear all cached storage?" else "Clear VANTA network cache?"
            textSize = 18f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(textColor)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) isAccessibilityHeading = true
        })
        panel.addView(TextView(this).apply {
            text = if (all) "This clears VANTA’s cached web resources and Android network cache. Resources may be downloaded again. Your account, messages, drafts and downloads are kept."
                else "Cached web resources may be downloaded again. Your account, messages, drafts and downloads are kept."
            textSize = 14f
            setTextColor(muted)
            setPadding(0, dp(12), 0, dp(20))
            setLineSpacing(dp(2).toFloat(), 1f)
        })
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        fun action(label: String, color: Int, foreground: Int, confirmed: Boolean): Button = Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 14f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(foreground)
            minHeight = dp(48)
            minimumHeight = dp(48)
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = android.graphics.drawable.RippleDrawable(
                android.content.res.ColorStateList.valueOf(Color.argb(32, 128, 128, 128)),
                roundedBackground(color, 14), null
            )
            setOnClickListener {
                dialog.dismiss()
                onResult(confirmed)
            }
        }
        actions.addView(action("Cancel", secondary, textColor, false), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) })
        actions.addView(action("Clear cache", danger, Color.WHITE, true), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        panel.addView(actions)
        val scroll = android.widget.ScrollView(this).apply { addView(panel); isFillViewport = true }
        dialog.setContentView(scroll)
        dialog.setCancelable(true)
        dialog.setCanceledOnTouchOutside(true)
        dialog.setOnCancelListener { onResult(false) }
        dialog.setOnDismissListener { if (cacheConfirmation === dialog) cacheConfirmation = null }
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            setDimAmount(0.65f)
            setGravity(Gravity.CENTER)
        }
        dialog.show()
        dialog.window?.setLayout(minOf(dp(380), resources.displayMetrics.widthPixels - dp(32)), ViewGroup.LayoutParams.WRAP_CONTENT)
    }

    private fun roundedBackground(color: Int, radiusDp: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radiusDp).toFloat()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    // Single video selection, with Android's system camera action offered
    // alongside gallery/file providers. No broad gallery permission is needed.
    private fun openReelVideoChooser() {
        if (!hasPermission(Manifest.permission.CAMERA)) {
            requestPermissions(arrayOf(Manifest.permission.CAMERA), REEL_CAMERA_PERMISSION_REQUEST)
        } else {
            launchReelVideoChooser()
        }
    }

    private fun launchReelVideoChooser() {
        if (pendingFileCallback == null) return
        val gallery = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "video/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false)
        }
        val chooser = Intent.createChooser(gallery, "Choose or record a video")
        // Permission denial must never block choosing an existing video.
        // ACTION_VIDEO_CAPTURE returns the captured video URI, not a photo.
        if (hasPermission(Manifest.permission.CAMERA)) {
            val camera = Intent(MediaStore.ACTION_VIDEO_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_DURATION_LIMIT, 600)
                putExtra(MediaStore.EXTRA_VIDEO_QUALITY, 1)
            }
            chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(camera))
        }
        launchIntent(chooser, FILE_CHOOSER_REQUEST)
    }

    private fun launchCamera() {
        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
        if (intent.resolveActivity(packageManager) == null) {
            completeFileSelection(null)
            return
        }

        pendingCameraUri = null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, "vanta_capture_${System.currentTimeMillis()}.jpg")
                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                put(
                    MediaStore.Images.Media.RELATIVE_PATH,
                    Environment.DIRECTORY_PICTURES + "/VANTA"
                )
            }
            pendingCameraUri = contentResolver.insert(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                values
            )
            pendingCameraUri?.let { uri ->
                intent.putExtra(MediaStore.EXTRA_OUTPUT, uri)
                intent.clipData = ClipData.newRawUri("VANTA camera output", uri)
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                // Camera apps often run in a separate package and require an
                // explicit URI grant to write the full-resolution capture.
                intent.resolveActivity(packageManager)?.let { resolved ->
                    grantUriPermission(
                        resolved.packageName,
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    )
                }
            }
        } else {
            // On older Android versions, request a full capture result rather
            // than allowing a picker-style fallback to satisfy the intent.
            intent.putExtra("return-data", true)
        }
        launchIntent(intent, CAMERA_REQUEST)
    }

    private fun launchPhotos(maxItems: Int = 10) {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                type = "*/*"
                putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, maxItems)
            }
        } else {
            Intent(Intent.ACTION_GET_CONTENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
                putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/*", "video/*"))
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
        }
        launchIntent(intent, FILE_CHOOSER_REQUEST)
    }

    // Keep the profile's explicit photo/GIF/video choice instead of opening
    // the generic multi-select gallery. OpenDocument returns the original URI.
    private fun launchProfileMediaFile(types: Array<String>) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (types.size == 1) types[0] else if (types.all { it.startsWith("image/") }) "image/*" else if (types.all { it.startsWith("video/") }) "video/*" else "*/*"
            if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, types)
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        launchIntent(intent, FILE_CHOOSER_REQUEST)
    }

    private fun launchAgeQaImageFile() {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/png"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        launchIntent(intent, FILE_CHOOSER_REQUEST)
    }

    private fun launchFiles() {
        val documentTypes = acceptedFileTypes.filterNot {
            it.startsWith("image/") || it.startsWith("video/")
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (documentTypes.size == 1) documentTypes[0] else "*/*"
            if (documentTypes.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, documentTypes.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        launchIntent(intent, FILE_CHOOSER_REQUEST)
    }

    private fun launchIntent(intent: Intent, requestCode: Int) {
        try {
            pickerInFlight = true
            startActivityForResult(intent, requestCode)
        } catch (_: ActivityNotFoundException) {
            pickerInFlight = false
            pendingCameraUri?.let { runCatching { contentResolver.delete(it, null, null) } }
            pendingCameraUri = null
            completeFileSelection(null)
        } catch (_: SecurityException) {
            pickerInFlight = false
            pendingCameraUri?.let { runCatching { contentResolver.delete(it, null, null) } }
            pendingCameraUri = null
            completeFileSelection(null)
        }
    }

    private fun completeFileSelection(uris: Array<Uri>?) {
        val callback = pendingFileCallback
        pendingFileCallback = null
        callback?.onReceiveValue(uris)
    }

    @Deprecated("Deprecated by Android; retained for broad device compatibility.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == CAMERA_REQUEST || requestCode == FILE_CHOOSER_REQUEST) pickerInFlight = false

        if (requestCode == CAMERA_REQUEST) {
            val cameraUri = pendingCameraUri
            pendingCameraUri = null
            if (resultCode == RESULT_OK) {
                val selected = cameraUri ?: data?.data
                if (selected != null) completeFileSelection(arrayOf(selected))
                else completeFileSelection(null)
            } else {
                cameraUri?.let { runCatching { contentResolver.delete(it, null, null) } }
                completeFileSelection(null)
            }
            return
        }

        if (requestCode != FILE_CHOOSER_REQUEST) return
        if (resultCode != RESULT_OK || data == null) {
            completeFileSelection(null)
            return
        }

        val selected = mutableListOf<Uri>()
        val clipData = data.clipData
        if (clipData != null) {
            for (index in 0 until clipData.itemCount) {
                clipData.getItemAt(index).uri?.let(selected::add)
            }
        } else {
            data.data?.let(selected::add)
        }
        completeFileSelection(selected.distinct().takeIf { it.isNotEmpty() }?.toTypedArray())
    }

    override fun onSaveInstanceState(outState: Bundle) {
        pendingCameraUri?.let { outState.putString(CAMERA_URI_STATE, it.toString()) }
        if (!destroying && recoveryPanel == null && ::webView.isInitialized) {
            outState.putString(WEBVIEW_ORIGIN_STATE, VANTA_ORIGIN)
            webView.saveState(outState)
        }
        super.onSaveInstanceState(outState)
    }

    @Deprecated("Deprecated by Android; retained for compatibility.")
    override fun onBackPressed() {
        if (recoveryPanel != null || !::webView.isInitialized || !isTrustedPage(webView.url)) {
            super.onBackPressed()
            return
        }
        // Next.js overlays generally do not create a WebView history entry.
        // Ask the active page to close its topmost sheet/dialog first so Android
        // Back never silently navigates the page behind the visible overlay.
        if (nativeBackInFlight) return
        nativeBackInFlight = true
        val request = ++nativeBackRequest
        val target = webView
        val initialUrl = target.url
        // A stalled renderer must not permanently disable Back. Invalidate
        // its callback rather than navigating behind an unresponsive overlay.
        target.postDelayed({
            if (nativeBackRequest == request && nativeBackInFlight) {
                nativeBackInFlight = false
                nativeBackRequest++
            }
        }, 1500L)
        target.evaluateJavascript(
            "(function(){var event=new Event('vanta-native-back',{cancelable:true});" +
                "window.dispatchEvent(event);return event.defaultPrevented;})()"
        ) { handled ->
            if (nativeBackRequest != request) return@evaluateJavascript
            nativeBackInFlight = false
            if (destroying || isFinishing || target !== webView || target.url != initialUrl || !isTrustedPage(target.url) || handled != "false") return@evaluateJavascript
            if (target.canGoBack()) target.goBack()
            else super.onBackPressed()
        }
    }

    override fun onDestroy() {
        destroying = true
        cacheConfirmation?.dismiss()
        cacheConfirmation = null
        cancelConnectionDeadline()
        recoveryPanel?.let { (it.parent as? ViewGroup)?.removeView(it) }
        recoveryPanel = null
        galleryPageTrusted = false
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = null
        pendingGeolocationCallback?.invoke(pendingGeolocationOrigin, false, false)
        pendingGeolocationCallback = null
        pendingNativeLocationId = null
        denyAllPendingWebPermissions()
        if (isFinishing) {
            pendingCameraUri?.let { runCatching { contentResolver.delete(it, null, null) } }
            pendingCameraUri = null
        }
        if (::webView.isInitialized) {
            webView.stopLoading()
            webView.webChromeClient = null
            webView.webViewClient = WebViewClient()
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.destroy()
        }
        super.onDestroy()
    }
}
