plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Real push messages need Firebase: build with -Pfcm=true (and app/google-services.json).
val fcm = providers.gradleProperty("fcm").orNull == "true"
if (fcm) apply(plugin = "com.google.gms.google-services")

// Proxy-mode API tests decrypt the app's HTTPS with this machine's moblight CA
// (`moblight ca`), which the debug build trusts as @raw/moblight_ca. Without one
// yet, a placeholder keeps the build working; proxy-mode tests then report that
// the app rejected moblight's certificate.
val moblightCa = File(System.getenv("MOBLIGHT_HOME") ?: "${System.getProperty("user.home")}/.moblight", "moblight_ca.pem")
val moblightCaRes = layout.buildDirectory.dir("generated/moblight-ca/res").get().asFile
val copyMoblightCa by tasks.registering(Copy::class) {
    from(if (moblightCa.exists()) moblightCa else file("moblight-ca-placeholder.pem"))
    into(File(moblightCaRes, "raw"))
    rename { "moblight_ca.pem" }
}
tasks.named("preBuild") { dependsOn(copyMoblightCa) }

android {
    namespace = "com.nova.testapp"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.nova.testapp"
        minSdk = 28
        targetSdk = 34
        // Older and newer builds for update tests: -PversionCode=2 -PversionName=2.0
        versionCode = providers.gradleProperty("versionCode").orNull?.toInt() ?: 1
        versionName = providers.gradleProperty("versionName").orNull ?: "1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    // A test-only key, committed so every machine and CI signs testapp alike
    // (builds signed with different keys cannot update each other).
    signingConfigs {
        getByName("debug") {
            storeFile = rootProject.file("keystore/moblight-test.jks")
            storePassword = "moblight"
            keyAlias = "moblight-test"
            keyPassword = "moblight"
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
    composeOptions {
        kotlinCompilerExtensionVersion = "1.5.8"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    sourceSets["main"].java.srcDir(if (fcm) "src/fcm/kotlin" else "src/nofcm/kotlin")
    sourceSets["debug"].res.srcDir(moblightCaRes)
}

dependencies {
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.activity:activity-compose:1.8.0")
    implementation("androidx.navigation:navigation-compose:2.7.7")
    implementation(platform("androidx.compose:compose-bom:2024.06.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.7.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.7.3")
    implementation("com.squareup.retrofit2:retrofit:2.11.0")
    implementation("com.squareup.retrofit2:converter-gson:2.11.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    if (fcm) {
        implementation(platform("com.google.firebase:firebase-bom:33.1.2"))
        implementation("com.google.firebase:firebase-messaging")
    }
    debugImplementation("androidx.compose.ui:ui-tooling")
}
