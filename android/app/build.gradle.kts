import java.net.URI
import java.util.zip.ZipFile

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.google.gms.google-services")
}

val releaseKeystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
val releaseKeystorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
val releaseKeyAlias = System.getenv("ANDROID_KEY_ALIAS")
val releaseKeyPassword = System.getenv("ANDROID_KEY_PASSWORD")

// The signed GitHub release workflow supplies a monotonically increasing run
// number. Local/CI debug builds retain the baseline instead of accidentally
// distributing production APKs with indistinguishable fixed versionCode=1.
val releaseVersionCode = providers.gradleProperty("vantaReleaseVersionCode")
    .orNull?.toIntOrNull()?.takeIf { it > 0 } ?: 1

// A debug APK may target this project's Vercel preview so unmerged UI fixes
// can be tested in the actual WebView. Release builds always use production.
// Set with -PvantaDebugOrigin=https://<preview>-vanta-73db.vercel.app
// or VANTA_DEBUG_ORIGIN. Do not trust arbitrary preview owners: the WebView
// exposes first-party Android bridges to its configured origin.
val ageReviewLocalQa = providers.gradleProperty("vantaAgeReviewLocalQa").orNull == "true"
val ageReviewHostedQa = providers.gradleProperty("vantaAgeReviewHostedQa").orNull == "true"
require(!(ageReviewLocalQa && ageReviewHostedQa)) { "Choose exactly one QA mode" }
require(!(ageReviewLocalQa || ageReviewHostedQa) || gradle.startParameter.taskNames.all { !it.contains("release", ignoreCase = true) }) { "Local age QA cannot build a release" }
// Temporary tester-owned sandbox; exact host only, never a wildcard and never in release.
val mobileSandboxQaOrigin = "https://sb-1d44ikl58dl7.vercel.run"
val vantaDebugOrigin = providers.gradleProperty("vantaDebugOrigin")
    .orElse(providers.environmentVariable("VANTA_DEBUG_ORIGIN"))
    .orNull
    ?.trim()
    ?.trimEnd('/')
    ?.takeIf { it.isNotEmpty() }

vantaDebugOrigin?.let { origin ->
    val url = URI(origin)
    require(
        url.scheme == "https" &&
        (url.host?.endsWith("-vanta-73db.vercel.app") == true || origin == mobileSandboxQaOrigin) &&
        url.port == -1 &&
        url.rawPath.isNullOrEmpty() &&
        url.rawQuery == null &&
        url.rawFragment == null &&
        url.userInfo == null
    ) {
        "Android debug preview origin must be an HTTPS VANTA Vercel preview host (no path or query)"
    }
}

val vantaBrandingArchive = rootProject.file("../frontend/public/branding/vanta-original-logo-assets.zip")
val installVantaLauncherIcons by tasks.registering {
    inputs.file(vantaBrandingArchive)
    outputs.dir(layout.projectDirectory.dir("src/main/res/mipmap-mdpi"))
    outputs.dir(layout.projectDirectory.dir("src/main/res/mipmap-hdpi"))
    outputs.dir(layout.projectDirectory.dir("src/main/res/mipmap-xhdpi"))
    outputs.dir(layout.projectDirectory.dir("src/main/res/mipmap-xxhdpi"))
    outputs.dir(layout.projectDirectory.dir("src/main/res/mipmap-xxxhdpi"))

    doLast {
        check(vantaBrandingArchive.isFile) {
            "Original VANTA logo archive not found at ${vantaBrandingArchive.absolutePath}"
        }
        val iconEntries = mapOf(
            "android-mdpi-48.png" to "mipmap-mdpi/ic_launcher.png",
            "android-hdpi-72.png" to "mipmap-hdpi/ic_launcher.png",
            "android-xhdpi-96.png" to "mipmap-xhdpi/ic_launcher.png",
            "android-xxhdpi-144.png" to "mipmap-xxhdpi/ic_launcher.png",
            "android-xxxhdpi-192.png" to "mipmap-xxxhdpi/ic_launcher.png"
        )
        ZipFile(vantaBrandingArchive).use { archive ->
            iconEntries.forEach { (entryName, outputPath) ->
                val entry = archive.getEntry(entryName)
                    ?: error("Required VANTA Android icon is missing from ZIP: $entryName")
                val output = file("src/main/res/$outputPath")
                output.parentFile.mkdirs()
                archive.getInputStream(entry).use { input ->
                    output.outputStream().use { target -> input.copyTo(target) }
                }
            }
        }
    }
}

tasks.named("preBuild").configure {
    dependsOn(installVantaLauncherIcons)
}

android {
    namespace = "com.vanta.app"
    compileSdk = 36

    buildFeatures { buildConfig = true }

    defaultConfig {
        applicationId = "com.vanta.app"
        minSdk = 24
        targetSdk = 36
        versionCode = releaseVersionCode
        versionName = "0.1.$releaseVersionCode"
        manifestPlaceholders["vantaCleartext"] = "false"
        manifestPlaceholders["vantaFcmAutoInit"] = "true"
        manifestPlaceholders["vantaAppLabel"] = "VANTA"
        buildConfigField("boolean", "MOBILE_SANDBOX_QA", "false")
        buildConfigField("boolean", "AGE_REVIEW_LOCAL_QA", "false")
        buildConfigField("boolean", "AGE_REVIEW_HOSTED_QA", "false")
        buildConfigField("String", "VANTA_ORIGIN", "\"https://vanta-nu.vercel.app\"")
    }

    signingConfigs {
        create("release") {
            if (!releaseKeystorePath.isNullOrBlank()) storeFile = file(releaseKeystorePath)
            storePassword = releaseKeystorePassword
            keyAlias = releaseKeyAlias
            keyPassword = releaseKeyPassword
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
            if (ageReviewLocalQa || ageReviewHostedQa) {
                require(vantaDebugOrigin == null) { "Local QA and preview origin are mutually exclusive" }
                applicationIdSuffix = ".ageqa"
                versionNameSuffix = "-ageqa"
                manifestPlaceholders["vantaCleartext"] = ageReviewLocalQa.toString()
                manifestPlaceholders["vantaFcmAutoInit"] = "false"
                manifestPlaceholders["vantaAppLabel"] = "VANTA Age QA"
                buildConfigField("boolean", "AGE_REVIEW_LOCAL_QA", "true")
                buildConfigField("boolean", "AGE_REVIEW_HOSTED_QA", ageReviewHostedQa.toString())
                buildConfigField("String", "VANTA_ORIGIN", if (ageReviewHostedQa) "\"https://age-qa-https-qa.up.railway.app\"" else "\"http://127.0.0.1:3000\"")
            } else if (vantaDebugOrigin != null) {
                if (vantaDebugOrigin == mobileSandboxQaOrigin) {
                    manifestPlaceholders["vantaFcmAutoInit"] = "false"
                    manifestPlaceholders["vantaAppLabel"] = "VANTA Mobile QA"
                    buildConfigField("boolean", "MOBILE_SANDBOX_QA", "true")
                }
                buildConfigField("String", "VANTA_ORIGIN", "\"$vantaDebugOrigin\"")
            }
        }
        release {
            // Inherit the Vercel production URL from defaultConfig. Only debug builds override it.
            signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    implementation("androidx.browser:browser:1.8.0")
    // CallStyle requires AndroidX Core 1.10+; do not rely on the browser transitive dependency.
    implementation("androidx.core:core:1.15.0")
    implementation(platform("com.google.firebase:firebase-bom:34.5.0"))
    implementation("com.google.firebase:firebase-messaging")
    // Prefer Google fused location; retain Android LocationManager fallback.
    implementation("com.google.android.gms:play-services-location:21.3.0")
}
