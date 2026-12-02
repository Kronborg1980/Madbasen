plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val vCode = (project.findProperty("versionCode") as String?)?.toIntOrNull() ?: 1
val ksFile = System.getenv("MB_KEYSTORE")
val ksPw = System.getenv("MB_KEYSTORE_PW")

android {
    namespace = "dk.kronborg.madbasen"
    compileSdk = 36
    defaultConfig {
        applicationId = "dk.kronborg.madbasen"
        minSdk = 28
        targetSdk = 34          // keeps classic status-bar layout for the web view
        versionCode = vCode
        versionName = "1.0.$vCode"
    }
    signingConfigs {
        create("release") {
            if (ksFile != null && ksPw != null) {
                storeFile = file(ksFile); storeType = "pkcs12"
                storePassword = ksPw; keyAlias = "madbasen"; keyPassword = ksPw
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (ksFile != null) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("androidx.health.connect:connect-client:1.1.0")
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
}
